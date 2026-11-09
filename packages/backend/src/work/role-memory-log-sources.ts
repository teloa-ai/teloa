import type {PoolClient} from 'pg'
import {WorkError,roleDailyLogEvidence,projectRuntimeUuid,type RoleMemorySource} from '@teloa/contract'
import {captureWorkSourceProvenance,readDerivedSourceProvenance,type ArtifactProvenance} from './artifact-provenance.ts'
import {readArtifactRunSources} from './artifact-run-sources.ts'
import {uniqueDerivedResources} from './derived-resource-sources.ts'
import type {MemoryInputHistory} from './role-memory-input-backfill.ts'

type Db=Pick<PoolClient,'query'>
const unavailable=()=>new WorkError('teloa/source-unavailable','员工经验引用的日志依据已失效。')
const corrupt=()=>new WorkError('teloa/storage-corrupt','员工经验的日志来源记录不完整。')
const logSource=(source:RoleMemorySource)=>source.kind==='daily-digest'||source.kind==='habit-digest'
function merge(values:ArtifactProvenance[]):ArtifactProvenance{
 const projects=new Map<string,ArtifactProvenance['projects'][number]>(),parents=new Map<string,ArtifactProvenance['parents'][number]>()
 for(const value of values){
  for(const parent of value.parents)parents.set(parent.artifactId+':'+parent.version,parent)
  for(const source of value.projects){
   const key=JSON.stringify([source.projectId,source.sessionId,source.generation]),prior=projects.get(key)
   if(!prior){projects.set(key,{...source});continue}
   projects.set(key,{...source,manifestIds:[...new Set([...prior.manifestIds,...source.manifestIds])],sources:[...new Map([...prior.sources,...source.sources].map(item=>[JSON.stringify(item),item])).values()],resources:[...new Map([...prior.resources,...source.resources].map(item=>[JSON.stringify(item),item])).values()]})
  }
 }
 return readDerivedSourceProvenance({projects:[...projects.values()],parents:[...parents.values()],resources:uniqueDerivedResources(values.flatMap(value=>value.resources??[]))})
}
/** 日志已经固定了证据集合；以日志形成时间回溯，不按后来确认或编辑记忆的时间扩大来源。 */
export async function saveRoleMemoryLogSources(db:Db,owner:string,memoryId:string,source:RoleMemorySource,candidateAt:Date,legacy=false):Promise<void>{
 if(!logSource(source))return
 if((await db.query('select 1 from teloa_role_memory_log_sources where owner_id=$1 and memory_id=$2',[owner,memoryId])).rowCount)return
 let provenance:ArtifactProvenance|null=null,runIds:string[]=[],messageIds:string[]=[],approvalIds:string[]=[]
 try{
  ;({provenance,runIds,messageIds,approvalIds}=await captureRoleMemoryLogSources(db,owner,source,candidateAt))
 }catch(error){
  // 旧日志已淘汰或证据缺失时保存不可用结论，不能给旧记忆登记成无来源；其他记忆仍可初始化。
  if(!legacy||!(error instanceof WorkError)||!['teloa/source-unavailable','teloa/storage-corrupt','teloa/invalid-input'].includes(error.code))throw error
 }
 await db.query('insert into teloa_role_memory_log_sources(owner_id,memory_id,provenance,run_ids,message_ids,approval_ids) values($1,$2,$3,$4,$5,$6)',[owner,memoryId,provenance===null?null:JSON.stringify(provenance),runIds,messageIds,approvalIds])
}
/** 补迁可重新读取原日志的不可变依据，但不覆盖先前保存的来源快照。 */
export async function captureRoleMemoryLogSources(db:Db,owner:string,source:RoleMemorySource,candidateAt:Date,history?:MemoryInputHistory){
  if(!logSource(source))throw corrupt()
  const tables=new Set((await db.query('select name from unnest($1::text[]) name where to_regclass(name) is not null',[[
   'teloa_role_daily_logs','teloa_task_runs','teloa_tasks','teloa_group_messages','teloa_security_approvals','teloa_security_actions',
  ]])).rows.map(row=>row.name))
  if(!tables.has('teloa_role_daily_logs'))throw unavailable()
  const log=(await db.query('select kind,run_id,evidence,created_at from teloa_role_daily_logs where owner_id=$1 and id=$2',[owner,source.id])).rows[0]
  if(!log||log.kind!==source.kind)throw unavailable()
  if(!(log.created_at instanceof Date)||!Number.isFinite(log.created_at.getTime())||log.created_at>candidateAt||!Array.isArray(log.evidence)||log.evidence.length>60)throw corrupt()
  const at=log.created_at,evidence=log.evidence.map(roleDailyLogEvidence),parents:ArtifactProvenance['parents']=[],runs=new Set<string>(),messages=new Set<string>(),approvals=new Set<string>(),taskIds=new Set<string>()
  if(log.run_id)runs.add(projectRuntimeUuid(log.run_id))
  for(const item of evidence){
   const id=projectRuntimeUuid(item.id)
   if(item.kind==='artifact'||item.kind==='revision')parents.push({artifactId:id,version:item.version})
   else if(item.kind==='run')runs.add(id)
   else if(item.kind==='group-message')messages.add(id)
   else approvals.add(id)
  }
  if(messages.size){
   if(!tables.has('teloa_group_messages'))throw unavailable()
   const rows=(await db.query('select id,root_id,run_id,reference_snapshot from teloa_group_messages where owner_id=$1 and id=any($2::uuid[]) and created_at<=$3',[owner,[...messages],at])).rows
   if(rows.length!==messages.size)throw unavailable()
   // 日结可能同时读了原话题正文；旧日志没有细分标记时保留整条话题来源，不能推断为已发布。
   const roots=[...new Set(rows.flatMap(row=>row.root_id?[row.root_id]:[]))].filter(id=>!messages.has(id))
   if(roots.length){const found=(await db.query('select id,root_id,run_id,reference_snapshot from teloa_group_messages where owner_id=$1 and id=any($2::uuid[]) and created_at<=$3',[owner,roots,at])).rows;if(found.length!==roots.length)throw unavailable();rows.push(...found)}
   for(const row of rows){
    messages.add(projectRuntimeUuid(row.id));if(row.run_id)runs.add(projectRuntimeUuid(row.run_id))
    if(!Array.isArray(row.reference_snapshot))throw corrupt()
    for(const ref of row.reference_snapshot)if(ref?.kind==='artifact')parents.push({artifactId:projectRuntimeUuid(ref.id),version:ref.version})
   }
  }
  if(approvals.size){
   if(!tables.has('teloa_security_approvals')||!tables.has('teloa_security_actions'))throw unavailable()
   const rows=(await db.query('select a.id,s.task_id from teloa_security_approvals a join teloa_security_actions s on s.owner_id=a.owner_id and s.id=a.action_id where a.owner_id=$1 and a.id=any($2::uuid[]) and a.created_at<=$3',[owner,[...approvals],at])).rows
   if(rows.length!==approvals.size)throw unavailable()
   for(const row of rows)if(row.task_id)taskIds.add(projectRuntimeUuid(row.task_id))
  }
  if(taskIds.size){
   if(!tables.has('teloa_task_runs'))throw unavailable()
   for(const row of (await db.query('select id from teloa_task_runs where owner_id=$1 and task_id=any($2::uuid[]) and created_at<=$3',[owner,[...taskIds],at])).rows)runs.add(projectRuntimeUuid(row.id))
  }
  const parts:ArtifactProvenance[]=[{projects:[],parents}]
  if(taskIds.size){
   if(!tables.has('teloa_tasks'))throw unavailable()
   const rows=(await db.query("select id,definition->>'scope' as scope from teloa_tasks where owner_id=$1 and id=any($2::uuid[])",[owner,[...taskIds]])).rows
   if(rows.length!==taskIds.size)throw unavailable()
   for(const task of rows)parts.push(await captureWorkSourceProvenance(db,owner,{kind:'task',id:task.id,scope:task.scope,title:'日志审批来源',version:'日志形成时'},[],at,history))
  }
  if(runs.size){
   if(!tables.has('teloa_task_runs')||!tables.has('teloa_tasks'))throw unavailable()
   const rows=(await db.query("select r.id,r.session_id,t.definition->>'scope' as scope from teloa_task_runs r join teloa_tasks t on t.owner_id=r.owner_id and t.id=r.task_id where r.owner_id=$1 and r.id=any($2::uuid[]) and r.created_at<=$3",[owner,[...runs],at])).rows
   if(rows.length!==runs.size)throw unavailable()
   const first=rows[0]!
   parts.push(await captureWorkSourceProvenance(db,owner,{kind:'session',id:first.session_id,scope:first.scope,title:'日志固定来源',version:'日志形成时'},rows.map(row=>row.session_id),at,history))
   for(const ref of await readArtifactRunSources(db,owner,[...runs],at)){if(ref.version===undefined)throw corrupt();parents.push({artifactId:ref.artifactId,version:ref.version})}
  }
  return {provenance:merge(parts),runIds:[...runs].sort(),messageIds:[...messages].sort(),approvalIds:[...approvals].sort()}
}

export async function readRoleMemoryLogSources(db:Db,owner:string,memoryId:string,base:ArtifactProvenance):Promise<ArtifactProvenance>{
 const row=(await db.query('select * from teloa_role_memory_log_sources where owner_id=$1 and memory_id=$2',[owner,memoryId])).rows[0]
 if(!row)throw corrupt()
 if(row.provenance===null)throw unavailable()
 for(const field of ['run_ids','message_ids','approval_ids'])if(!Array.isArray(row[field])||row[field].length>4096||row[field].some((id:unknown)=>{try{projectRuntimeUuid(id);return false}catch{return true}}))throw corrupt()
 if(row.run_ids.length){const available=(await db.query("select id from teloa_task_runs where owner_id=$1 and id=any($2::uuid[]) and state not in ('withdrawn','configuration_failed') for share",[owner,row.run_ids])).rows;if(available.length!==row.run_ids.length)throw unavailable()}
 for(const [table,ids]of [['teloa_group_messages',row.message_ids],['teloa_security_approvals',row.approval_ids]] as const)if(ids.length){const found=(await db.query('select id from '+table+' where owner_id=$1 and id=any($2::uuid[]) for share',[owner,ids])).rows;if(found.length!==ids.length)throw unavailable()}
 return merge([base,readDerivedSourceProvenance(row.provenance)])
}
