import type {PoolClient} from 'pg'
import {WorkError} from '@teloa/contract'
import {teamPurgeArtifactAdapters as adapters,teamPurgeArtifactRows} from './team-purge-artifact-adapters.ts'
import {verifyTeamPurgeArtifactReferences} from './team-purge-artifact-references.ts'
import {teamPurgeManifestEvidenceHash as hash,type TeamPurgeManifest} from './team-purge-manifests.ts'
import {readTeamPurgeStepReceipt,writeTeamPurgeStepReceipt} from './team-purge-step-receipts.ts'

const step='artifact-records/v1' as const
const conflict=()=>new WorkError('teloa/version-conflict','成果记录、来源或删除集合已变化，请沿原清除请求核对。')
const uuid=(v:unknown):v is string=>typeof v==='string'&&/^[a-f0-9]{8}-[a-f0-9]{4}-[1-8][a-f0-9]{3}-[89ab][a-f0-9]{3}-[a-f0-9]{12}$/.test(v)

/** 仅供内部步骤组合。调用方持有原命令、团队生命周期和配置锁，负责当前授权、全局引用许可及外层事务。 */
export async function lockTeamPurgeArtifactRecords(db:PoolClient,manifest:TeamPurgeManifest,check:()=>void){
 const {ownerId,scope,requestId}=manifest.body,manifestHash=manifest.manifestHash,rows=teamPurgeArtifactRows(manifest)
 const expected={ownerId,requestId,step,manifestHash,selectionHash:hash(rows),deletedCount:rows.length},prior=await readTeamPurgeStepReceipt(db,expected)
 check();if(prior)return {prior,expected}
 const roots=rows.filter(row=>row.table==='teloa_artifacts').map(row=>row.key.id)
 if(roots.some(id=>!uuid(id)))throw new WorkError('teloa/invalid-input','成果清除身份不正确。')
 const rootIds=roots as string[],nativeIds=new Set(manifest.body.native.sessions.filter(row=>row.action==='purge').map(row=>row.sessionId))
 const byTable=new Map(adapters.map(([table])=>[table,rows.filter(row=>row.table===table)]))
 if(rows.length){
  // 与普通行写入并存，但在检查引用到提交之间阻止新增／修改外键，避免迟到的级联规则绕过清单。
  await db.query(`lock table ${adapters.map(([table])=>'public.'+table).join(',')} in row exclusive mode`);check()
  // 先锁头和版本，再锁依附行，与正常成果修改／发布的方向一致；不能只删除某条来源证据而留下原成果。
  const locking=[adapters.at(-1)!,adapters.at(-2)!,...adapters.slice(0,-2)]
  let locked=0
  const headVersions=new Map<string,number>(),versionNumbers=new Map<string,number[]>()
  for(const [table,keys]of locking){
   check();const expected=byTable.get(table)!,artifactColumn=table==='teloa_artifacts'?'id':'artifact_id'
   const keySql=`jsonb_build_object(${keys.map(key=>`'${key}',t.${key}`).join(',')})`
   const actual=(await db.query(`select ${keySql} key,encode(sha256(convert_to(to_jsonb(t)::text,'UTF8')),'hex') row_hash,
    t.${artifactColumn} artifact_id,${table==='teloa_artifact_versions'?"t.source->>'scope'":'null::text'} scope,
    ${table==='teloa_artifacts'?'t.current_version':'null::integer'} current_version,
    ${table==='teloa_artifact_input_sources'||table==='teloa_artifact_input_versions'?'t.session_id':'null::text'} session_id
    from public.${table} t where t.owner_id=$1 and t.${artifactColumn}=any($2::uuid[]) order by ${keys.map(key=>'t.'+key).join(',')} limit 10001 for update of t`,[ownerId,rootIds])).rows
   check();locked+=actual.length
   if(locked>10000||actual.length!==expected.length)throw conflict()
   const fixed=new Map(expected.map(row=>[hash(row.key),row]))
   for(const row of actual){
    if(fixed.get(hash(row.key))?.rowHash!==row.row_hash||table==='teloa_artifact_versions'&&row.scope!==scope)throw conflict()
    if(table==='teloa_artifacts')headVersions.set(row.artifact_id,row.current_version)
    if(table==='teloa_artifact_versions'){const numbers=versionNumbers.get(row.artifact_id)??[];numbers.push(row.key.number);versionNumbers.set(row.artifact_id,numbers)}
    if(row.session_id!==null&&!nativeIds.has(row.session_id))throw new WorkError('teloa/conflict','成果仍被清除集合之外的会话使用，不能移除其来源限制。',{reason:'artifact-retained-session'})
   }
  }
  if(locked!==rows.length)throw conflict()
  for(const id of rootIds){const count=headVersions.get(id)!,versions=versionNumbers.get(id)??[];if(!Number.isSafeInteger(count)||count<1||versions.length!==count||Math.max(...versions)!==count)throw conflict()}
 }
 return {expected,remove:async(validate:()=>void,now:string,startedAt:string)=>{
  validate();await verifyTeamPurgeArtifactReferences(db,manifest,validate)
  await db.query("select set_config('teloa.team_purge_owner',$1,true),set_config('teloa.team_purge_request',$2,true),set_config('teloa.team_purge_manifest',$3,true),set_config('teloa.team_purge_step',$4,true)",[ownerId,requestId,manifestHash,step])
  for(const [table,keys]of adapters){
   const targets=byTable.get(table)!;if(!targets.length)continue
   validate()
   const result=await db.query(`delete from public.${table} t using jsonb_to_recordset($2::jsonb) input(key jsonb,hash text),
    lateral jsonb_populate_record(null::public.${table},input.key) fixed
    where t.owner_id=$1 and ${keys.map(key=>`t.${key}=fixed.${key}`).join(' and ')}
     and encode(sha256(convert_to(to_jsonb(t)::text,'UTF8')),'hex')=input.hash`,[ownerId,JSON.stringify(targets.map(row=>({key:row.key,hash:row.rowHash})))])
   validate();if(result.rowCount!==targets.length)throw conflict()
  }
  validate();const receipt=await writeTeamPurgeStepReceipt(db,expected,now,startedAt)
  validate();return receipt
 }}
}
