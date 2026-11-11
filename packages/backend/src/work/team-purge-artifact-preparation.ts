import type {Pool} from 'pg'
import {WorkError,isRecord} from '@teloa/contract'
import type {TeamConfigurationActor} from './team-configuration-revisions.ts'
import type {WorkAccessLease} from './work-access.ts'
import {teamPurgeArtifactAdapters} from './team-purge-artifact-adapters.ts'
import {readTeamPurgeArtifactReferences,teamPurgeArtifactReferenceHashes,type TeamPurgeArtifactDependency} from './team-purge-artifact-references.ts'
import {readTeamPurgePreparationContext,assertTeamPurgePreparationArchive} from './team-purge-preparation-context.ts'
import {readTeamPurgeNativeManifest,teamPurgeManifestEvidenceHash as hash,type TeamPurgeDatabaseRow,type TeamPurgeManifestBody} from './team-purge-manifests.ts'

/** 只有成果记录这一部分。dependencies 必须由完整协调器决定处置并先执行，不能直接冒充完整数据库清单。 */
export type TeamPurgeArtifactRecords=Readonly<{
 area:'artifact-records';artifactIds:readonly string[];evidenceHash:string;blockedBy:TeamPurgeManifestBody['database']['blockedBy']
 rows:readonly TeamPurgeDatabaseRow[];dependencies:readonly TeamPurgeArtifactDependency[]
}>
const corrupt=()=>new WorkError('teloa/storage-corrupt','成果记录的版本或归属不完整。')
function freeze<T>(value:T):T{if(value&&typeof value==='object'){for(const child of Object.values(value))freeze(child);Object.freeze(value)}return value}

/** 从实际历史版本确定团队成果集合，不接受客户端传入成果 ID、表名或主键。 */
export async function prepareTeamPurgeArtifactRecords(pool:Pool,actor:TeamConfigurationActor,value:unknown,lease:WorkAccessLease,signal:AbortSignal):Promise<TeamPurgeArtifactRecords>{
 if(!isRecord(value)||Object.keys(value).sort().join(',')!=='archiveRequestId,native,scope')throw new WorkError('teloa/invalid-input','成果清单准备范围不完整。')
 const context=readTeamPurgePreparationContext(actor,{scope:value.scope,archiveRequestId:value.archiveRequestId}),native=readTeamPurgeNativeManifest(value.native)
 const check=()=>{
  signal.throwIfAborted();if(!lease||typeof lease.assertCurrent!=='function')throw new WorkError('teloa/forbidden','准备成果记录需要当前本人许可。')
  const result:unknown=lease.assertCurrent();if(result!==undefined){void Promise.resolve(result).catch(()=>{});throw new WorkError('teloa/forbidden','准备成果记录需要同步许可。')}signal.throwIfAborted()
 }
 check();const db=await pool.connect()
 try{
  check();await db.query('begin isolation level repeatable read read only');await assertTeamPurgePreparationArchive(db,context);check()
  const observations:unknown[]=[]
  const finish=async(blockedBy:TeamPurgeArtifactRecords['blockedBy'],artifactIds:string[]=[],rows:TeamPurgeDatabaseRow[]=[],dependencies:readonly TeamPurgeArtifactDependency[]=[]):Promise<TeamPurgeArtifactRecords>=>{
   const body={area:'artifact-records' as const,artifactIds,blockedBy:[...blockedBy],rows,dependencies},result=freeze({...body,evidenceHash:hash({context,native,observations,...body})})
   check();await db.query('commit');check();return result
  }
  if(native.blockedBy.length)return await finish(['not-scanned'])
  const heads=(await db.query(`select a.id,a.current_version from teloa_artifacts a where a.owner_id=$1
   and (a.request_spec->'source'->>'scope'=$2 or exists(select 1 from teloa_artifact_versions v where v.owner_id=a.owner_id and v.artifact_id=a.id and v.source->>'scope'=$2))
   order by a.id limit 10001`,[context.ownerId,context.scope])).rows
  check();observations.push(heads);if(heads.length>10000)return await finish(['limit'])
  const artifactIds=heads.map(row=>row.id as string);if(!artifactIds.length)return await finish([])
  const references=await readTeamPurgeArtifactReferences(db,context.ownerId,artifactIds,check);observations.push(references)
  if(references.blockedBy.length)return await finish(references.blockedBy)
  const nativeIds=new Set(native.sessions.filter(row=>row.action==='purge').map(row=>row.sessionId)),versions=new Map<string,number[]>(),facts:{table:string;key:TeamPurgeDatabaseRow['key'];rowHash:string;artifactId:string}[]=[]
  for(const [table,keys]of teamPurgeArtifactAdapters){
   check();const artifact=table==='teloa_artifacts'?'id':'artifact_id'
   const rows=(await db.query(`select jsonb_build_object(${keys.map(key=>`'${key}',t.${key}`).join(',')}) key,t.${artifact} artifact_id,
    encode(sha256(convert_to(to_jsonb(t)::text,'UTF8')),'hex') row_hash,
    ${table==='teloa_artifact_versions'?"t.source->>'scope'":'null::text'} scope,
    ${table==='teloa_artifact_input_sources'||table==='teloa_artifact_input_versions'?'t.session_id':'null::text'} session_id
    from public.${table} t where t.owner_id=$1 and t.${artifact}=any($2::uuid[]) order by ${keys.map(key=>'t.'+key).join(',')} limit 10001`,[context.ownerId,artifactIds])).rows
   check();observations.push({table,rows});if(rows.length+facts.length+references.publications.length+references.dependencies.length>10000)return await finish(['limit'])
   for(const row of rows){
    if(table==='teloa_artifact_versions'){
     if(row.scope!==context.scope)return await finish(['unknown-reference'])
     const numbers=versions.get(row.artifact_id)??[];numbers.push(row.key.number);versions.set(row.artifact_id,numbers)
    }
    if(row.session_id!==null&&!nativeIds.has(row.session_id))return await finish(['unknown-reference'])
    facts.push({table,key:row.key,rowHash:row.row_hash,artifactId:row.artifact_id})
   }
  }
  for(const head of heads){const numbers=versions.get(head.id)??[];if(!Number.isSafeInteger(head.current_version)||head.current_version<1||numbers.length!==head.current_version||numbers.some((v,i)=>v!==i+1))throw corrupt()}
  const hashes=teamPurgeArtifactReferenceHashes(context.ownerId,context.scope,artifactIds,references)
  const rows:TeamPurgeDatabaseRow[]=facts.map(({artifactId,...row})=>({...row,action:'purge',referenceHash:hashes.get(artifactId)!}))
  for(const {artifactId,...row}of references.publications)rows.push({...row,action:'retain',referenceHash:hashes.get(artifactId)!})
  return await finish([],artifactIds,rows,references.dependencies)
 }catch(error){await db.query('rollback').catch(()=>{});throw error}finally{db.release()}
}
