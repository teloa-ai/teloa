import type {Pool} from 'pg'
import {WorkError,isRecord} from '@teloa/contract'
import type {TeamConfigurationActor} from './team-configuration-revisions.ts'
import type {WorkAccessLease} from './work-access.ts'
import {readTeamPurgePreparationContext,assertTeamPurgePreparationArchive} from './team-purge-preparation-context.ts'
import {readStoredArtifactMessage} from './artifact-messages.ts'
import {readTeamPurgeNativeManifest,teamPurgeManifestEvidenceHash as hash,type TeamPurgeDatabaseRow,type TeamPurgeManifestBody} from './team-purge-manifests.ts'

/** 消息正文属于数据库来源；其图片附件仍须由全局附件准备器单独核对。 */
export type TeamPurgeArtifactMessages=Readonly<{area:'artifact-message';evidenceHash:string;blockedBy:TeamPurgeManifestBody['database']['blockedBy'];rows:readonly TeamPurgeDatabaseRow[]}>
const corrupt=()=>new WorkError('teloa/storage-corrupt','成果消息的内容、归属或引用证据不完整。')
const uuid=(v:unknown):v is string=>typeof v==='string'&&/^[a-f0-9]{8}-[a-f0-9]{4}-[1-8][a-f0-9]{3}-[89ab][a-f0-9]{3}-[a-f0-9]{12}$/.test(v)
const digest=(v:unknown):v is string=>typeof v==='string'&&/^[a-f0-9]{64}$/.test(v)
function freeze<T>(value:T):T{if(value&&typeof value==='object'){for(const child of Object.values(value))freeze(child);Object.freeze(value)}return value}

// 图片映射中的 messageSnapshotId 也单独计入，不能仅依赖索引或某一个正文数组。
const referencesSql=`with reference_facts as materialized (
 select 'message-index' kind,f.artifact_id,f.snapshot_id,encode(sha256(convert_to(to_jsonb(f)::text,'UTF8')),'hex') digest
 from teloa_artifact_messages f where f.owner_id=$1
 union all
 select 'artifact-content',v.artifact_id,ref.id,encode(sha256(convert_to(to_jsonb(v)::text,'UTF8')),'hex')
 from teloa_artifact_versions v cross join lateral (
  select jsonb_array_elements_text(v.content->'messageSnapshotIds') id union select i->>'messageSnapshotId' from jsonb_array_elements(v.content->'messageImages') i
 ) ref where v.owner_id=$1
 union all
 select 'publication-audit',p.artifact_id,ref.id,encode(sha256(convert_to(to_jsonb(p)::text,'UTF8')),'hex')
 from teloa_artifact_publications p cross join lateral (
  select jsonb_array_elements_text(p.original_snapshot->'content'->'messageSnapshotIds') id
  union select i->>'messageSnapshotId' from jsonb_array_elements(p.original_snapshot->'content'->'messageImages') i
  union select i->>'messageSnapshotId' from jsonb_array_elements(p.request_spec->'messageImages') i
 ) ref where p.owner_id=$1
), candidates as materialized (
 select snapshot_id from reference_facts where artifact_id=any($2::uuid[])
 union select snapshot_id from teloa_artifact_message_snapshots where owner_id=$1 and content->>'sessionId'=any($3::text[])
 order by snapshot_id limit 10001
), selected_references as materialized (
 select r.* from reference_facts r join candidates c using(snapshot_id) order by snapshot_id,kind,artifact_id,digest limit 100001
), grouped as (
 select snapshot_id,bool_or(not(artifact_id=any($2::uuid[]))) retained,bool_or(kind='message-index' and artifact_id=any($2::uuid[])) indexed,
 encode(sha256(convert_to(string_agg(kind||':'||artifact_id::text||':'||digest,'|' order by kind,artifact_id,digest),'UTF8')),'hex') reference_hash
 from selected_references group by snapshot_id
)
select c.snapshot_id,s.owner_id is not null present,coalesce(g.retained,false) retained,coalesce(g.indexed,false) indexed,g.reference_hash,
 case when s.owner_id is not null then encode(sha256(convert_to(to_jsonb(s)::text,'UTF8')),'hex') end row_hash,
 octet_length(s.content::text) content_size,(select count(*)>100000 from selected_references) reference_limit
 from candidates c left join teloa_artifact_message_snapshots s on s.owner_id=$1 and s.snapshot_id=c.snapshot_id left join grouped g on g.snapshot_id=c.snapshot_id
 order by c.snapshot_id`

/** 只读实际消息与引用，输出这一来源的固定处置；artifactIds 必须来自同次成果记录准备。 */
export async function prepareTeamPurgeArtifactMessages(pool:Pool,actor:TeamConfigurationActor,value:unknown,lease:WorkAccessLease,signal:AbortSignal):Promise<TeamPurgeArtifactMessages>{
 if(!isRecord(value)||Object.keys(value).sort().join(',')!=='archiveRequestId,artifactIds,native,scope'||!Array.isArray(value.artifactIds)||value.artifactIds.length>10000||[...value.artifactIds].some(id=>!uuid(id))||new Set(value.artifactIds).size!==value.artifactIds.length)throw new WorkError('teloa/invalid-input','成果消息清单的原成果集合不完整。')
 const context=readTeamPurgePreparationContext(actor,{scope:value.scope,archiveRequestId:value.archiveRequestId}),artifactIds=[...value.artifactIds as string[]].sort(),native=readTeamPurgeNativeManifest(value.native)
 const sessionIds=native.sessions.filter(row=>row.action==='purge').map(row=>row.sessionId),nativeIds=new Set(sessionIds)
 const check=()=>{
  signal.throwIfAborted();if(!lease||typeof lease.assertCurrent!=='function')throw new WorkError('teloa/forbidden','准备消息清单需要当前本人许可。')
  const result:unknown=lease.assertCurrent();if(result!==undefined){void Promise.resolve(result).catch(()=>{});throw new WorkError('teloa/forbidden','准备消息清单需要同步许可。')}signal.throwIfAborted()
 }
 check();const db=await pool.connect()
 try{
  check();await db.query('begin isolation level repeatable read read only');await assertTeamPurgePreparationArchive(db,context);check()
  let artifactEvidence:unknown[]=[],observations:unknown[]=[]
  const finish=async(blockedBy:TeamPurgeArtifactMessages['blockedBy'],rows:TeamPurgeDatabaseRow[]=[]):Promise<TeamPurgeArtifactMessages>=>{
   const result=freeze({area:'artifact-message' as const,evidenceHash:hash({context,artifactIds,native,artifactEvidence,observations,blockedBy,rows}),blockedBy:[...blockedBy],rows})
   check();await db.query('commit');check();return result
  }
  if(native.blockedBy.length)return await finish(['not-scanned'])
  if(!artifactIds.length&&!sessionIds.length)return await finish([])
  const versions=(await db.query(`select a.id,a.current_version,encode(sha256(convert_to(to_jsonb(a)::text,'UTF8')),'hex') head_hash,
   v.number,v.source->>'scope' scope,encode(sha256(convert_to(to_jsonb(v)::text,'UTF8')),'hex') version_hash
   from teloa_artifacts a left join teloa_artifact_versions v on v.owner_id=a.owner_id and v.artifact_id=a.id
   where a.owner_id=$1 and a.id=any($2::uuid[]) order by a.id,v.number limit 10001`,[context.ownerId,artifactIds])).rows
  check();artifactEvidence=versions;if(versions.length>10000)return await finish(['limit'])
  const seen=new Map<string,number>()
  for(const row of versions){
   if(row.scope!==null&&row.scope!==context.scope)throw new WorkError('teloa/forbidden','不能把其他团队的成果加入当前消息清除集合。')
   if(!uuid(row.id)||!Number.isSafeInteger(row.current_version)||row.current_version<1||row.scope!==context.scope||row.number!==(seen.get(row.id)??0)+1||!digest(row.head_hash)||!digest(row.version_hash))throw corrupt()
   seen.set(row.id,row.number)
  }
  if(artifactIds.some(id=>!seen.has(id)))throw new WorkError('teloa/version-conflict','原成果已不存在或不属于本人，不能沿旧集合准备消息。')
  if(versions.some(row=>seen.get(row.id)!==row.current_version))throw corrupt()
  const facts=(await db.query(referencesSql,[context.ownerId,artifactIds,sessionIds])).rows
  check();observations=facts
  if(facts.length>10000||facts.some(row=>row.reference_limit))return await finish(['limit'])
  if(facts.some(row=>!digest(row.snapshot_id)))throw corrupt()
  if(facts.some(row=>!row.present))return await finish(['missing-content'])
  // 既定消息上限（16000 字符、20 张图片及有限元数据）包含 JSON 转义后仍小于此界限。
  if(facts.some(row=>!digest(row.row_hash)||row.reference_hash!==null&&!digest(row.reference_hash)||!Number.isSafeInteger(row.content_size)||row.content_size<1||row.content_size>512*1024))throw corrupt()
  const rows:TeamPurgeDatabaseRow[]=[]
  for(let offset=0;offset<facts.length;){
   check();let bytes=0;const batch:typeof facts=[]
   while(offset<facts.length&&batch.length<64&&(batch.length===0||bytes+facts[offset]!.content_size<=4*1024*1024)){const row=facts[offset++]!;batch.push(row);bytes+=row.content_size}
   const contents=(await db.query('select snapshot_id,content from teloa_artifact_message_snapshots where owner_id=$1 and snapshot_id=any($2::text[]) order by snapshot_id',[context.ownerId,batch.map(row=>row.snapshot_id)])).rows
   check();if(contents.length!==batch.length)throw corrupt()
   for(let i=0;i<batch.length;i++){
    check();const fact=batch[i]!,content=contents[i]!;if(content.snapshot_id!==fact.snapshot_id)throw corrupt()
    const message=readStoredArtifactMessage(fact.snapshot_id,content.content),action=fact.retained?'retain' as const:'purge' as const
    if(action==='purge'&&!fact.indexed&&!nativeIds.has(message.sessionId))return await finish(['unknown-reference'])
    const referenceHash=hash({context,artifactIds,nativeEvidenceHash:native.evidenceHash,sessionIds,snapshotId:fact.snapshot_id,referenceHash:fact.reference_hash,action})
    rows.push({table:'teloa_artifact_message_snapshots',key:{owner_id:context.ownerId,snapshot_id:fact.snapshot_id},rowHash:fact.row_hash,action,referenceHash})
   }
  }
  return await finish([],rows)
 }catch(error){await db.query('rollback').catch(()=>{});throw error}finally{db.release()}
}
