import {createHash} from 'node:crypto'
import {isDeepStrictEqual} from 'node:util'
import {assertArtifactAvailable} from './artifact-availability.ts'
import type {Pool,PoolClient} from 'pg'
import {WorkError,artifactContent,isRoleMemory,roleMemorySource,roleMemoryVisibility,roleMemoryIdentityKey,roleMemoryTitleKey,roleMemorySourceKey,roleMemoryProposerKey,roleSupportsScope,savedArtifactSource,taskDefinition,type DigitalRole,type RoleMemory,type RoleMemoryProposer,type RoleMemorySource,type RoleMemoryVisibility,type RoleMemoryView} from '@teloa/contract'
import {readStoredRole} from './roles.ts'
import {readStoredRoleMemoryView,roleMemoryViewEntries} from './role-memory-views.ts'
import {initializeTeamPurgeDatabaseAdmission,artifactPurgeDeleteAdmission} from './team-purge-database-admission.ts'
import {assertTeamHistoryChange} from './team-work-lifecycle.ts'
import {initializeRoleExperience} from './role-experience.ts'
import {initializeRoleMemorySources,saveRoleMemorySources,captureRoleMemorySources,readRoleMemorySources,resolveRoleMemorySources,roleMemoryUsable,readRoleMemoryProducer,authorizeRoleMemoryProposal,type RoleMemoryProducer} from './role-memory-sources.ts'
import {initializePreferenceMetadata,preferenceProposal,validatePreference,assertPreferenceRelationCurrent,preferenceBasisAvailable,readPreference,writePreference,readPreferenceContext,effectivePreferenceMemories,type PreferenceContext} from './role-memory-preferences.ts'

export type RoleMemoryActor={ownerId:string;kind:'human'}|{ownerId:string;kind:'agent';roleId:string}
export type RunRoleMemory={id:string;version:number;title:string;contentHash:string;markdown:string;source:RoleMemorySource;visibility:RoleMemoryVisibility;preference?:PreferenceContext}
export type RoleMemoryRunTarget={scope:string;memoryViewId?:string|null;groupId?:string|null;taskId?:string;sessionId?:string;knowledgeIds?:readonly string[]|null}
/** 每次运行读取的上下文窗口上限；Auto Dream 保存的历史条数不受此值限制。 */
export const roleMemoryRunLimit=30

const uuid=(value:unknown):value is string=>typeof value==='string'&&/^[a-f0-9]{8}-[a-f0-9]{4}-[1-5][a-f0-9]{3}-[89ab][a-f0-9]{3}-[a-f0-9]{12}$/i.test(value)
const positive=(value:unknown):value is number=>Number.isSafeInteger(value)&&Number(value)>0
const stamp=(value:unknown):string=>{if(!(value instanceof Date)||!Number.isFinite(value.getTime()))throw corrupt();return value.toISOString()}
const hash=(value:string)=>createHash('sha256').update(value).digest('hex')
const bad=()=>new WorkError('teloa/invalid-input','员工记忆请求格式不正确或包含未知字段。')
const corrupt=()=>new WorkError('teloa/storage-corrupt','员工记忆记录损坏，已停止读取。')
const exact=(value:unknown,keys:readonly string[]):Record<string,unknown>=>{if(!value||typeof value!=='object'||Array.isArray(value)||Object.keys(value).some(key=>!keys.includes(key)))throw bad();return value as Record<string,unknown>}
const actor=(value:RoleMemoryActor)=>{
 if(!value||typeof value.ownerId!=='string'||!value.ownerId.trim()||value.ownerId.length>128||!['human','agent'].includes(value.kind)||value.kind==='agent'&&!uuid(value.roleId))throw new WorkError('teloa/forbidden','需要可核验的本人或员工身份。')
 return value
}
const markdown=(value:unknown)=>{
 if(typeof value!=='string')throw bad()
 const normalized=value.replace(/^\ufeff/,'').replace(/\r\n?/g,'\n'),bytes=Buffer.from(normalized,'utf8')
 if(!normalized.trim()||bytes.length>128*1024||bytes.toString('utf8')!==normalized)throw bad()
 return {markdown:normalized,bytes:bytes.length,contentHash:hash(normalized)}
}

type SourceSnapshot={source:RoleMemorySource;title:string;scopeIds:string[];producer?:RoleMemoryProducer}
const sourceSnapshot=(value:unknown):SourceSnapshot=>{
 try{
  const row=exact(value,['source','title','scopeIds','producer']),source=roleMemorySource(row.source)
  if(typeof row.title!=='string'||!row.title.trim()||row.title.length>200||!Array.isArray(row.scopeIds)||row.scopeIds.length>30||row.scopeIds.some(item=>typeof item!=='string'||!/^[a-zA-Z0-9_-]{1,128}$/.test(item))||new Set(row.scopeIds).size!==row.scopeIds.length)throw Error()
  return {source,title:row.title,scopeIds:[...row.scopeIds].sort(),...(row.producer===undefined?{}:{producer:readRoleMemoryProducer(row.producer)})}
 }catch(error){if(error instanceof WorkError&&error.code==='teloa/storage-corrupt')throw error;throw corrupt()}
}

function proposer(value:unknown,roleId:string):RoleMemoryProposer{
 try{
  const row=exact(value,['kind','roleId','roleVersion'])
  if(row.kind==='self'&&Object.keys(row).length===1)return {kind:'self'}
  if(row.kind==='role'&&uuid(row.roleId)&&roleMemoryIdentityKey(row.roleId)===roleMemoryIdentityKey(roleId)&&positive(row.roleVersion))return {kind:'role',roleId:row.roleId,roleVersion:row.roleVersion}
  throw Error()
 }catch{throw corrupt()}
}

export function readRunRoleMemories(value:unknown):RunRoleMemory[]{
 try{
  if(!Array.isArray(value)||value.length>30)throw Error()
  const rows=value.map(item=>{
   const row=exact(item,['id','version','title','contentHash','markdown','source','visibility','preference']),source=roleMemorySource(row.source),visibility=roleMemoryVisibility(row.visibility)
   if(!uuid(row.id)||!positive(row.version)||typeof row.title!=='string'||!row.title.trim()||row.title.length>120||typeof row.contentHash!=='string'||!/^[a-f0-9]{64}$/.test(row.contentHash)||typeof row.markdown!=='string'||hash(row.markdown)!==row.contentHash)throw Error()
   const preference=row.preference===undefined?undefined:readPreferenceContext(row.preference)
   if(preference&&(visibility.kind!=='private'||roleMemorySourceKey(preference.source)!==roleMemorySourceKey(source)))throw Error()
   return {id:row.id,version:row.version,title:row.title,contentHash:row.contentHash,markdown:row.markdown,source,visibility,...(preference?{preference}:{})}
  })
  if(new Set(rows.map(row=>row.id)).size!==rows.length)return (()=>{throw Error()})()
  return rows
 }catch{throw new WorkError('teloa/storage-corrupt','执行员工记忆快照损坏或正文摘要不一致。')}
}

export async function initializeRoleMemory(pool:Pool):Promise<void>{await initializeTeamPurgeDatabaseAdmission(pool);await pool.query(`
 create unique index if not exists teloa_roles_owner_identity on teloa_roles(id,owner_id);
 create table if not exists teloa_role_memories(
  id uuid not null,owner_id text not null,role_id uuid not null,role_version integer not null check(role_version>0),request_id uuid not null,request_spec jsonb not null check(jsonb_typeof(request_spec)='object'),
  title text not null,current_version integer not null check(current_version>0),state text not null check(state in ('candidate','confirmed','withdrawn')),state_version integer not null check(state_version>0),
  source_snapshot jsonb not null check(jsonb_typeof(source_snapshot)='object'),visibility jsonb not null check(jsonb_typeof(visibility)='object'),proposed_by jsonb not null check(jsonb_typeof(proposed_by)='object'),
  candidate_at timestamptz not null,confirmed_at timestamptz,withdrawn_at timestamptz,
  primary key(owner_id,id),unique(owner_id,request_id),foreign key(role_id,owner_id) references teloa_roles(id,owner_id),
  constraint teloa_role_memories_lifecycle check((state='candidate' and state_version=current_version and confirmed_at is null and withdrawn_at is null) or (state='confirmed' and state_version=current_version+1 and confirmed_at is not null and withdrawn_at is null) or (state='withdrawn' and withdrawn_at is not null and state_version=current_version+case when confirmed_at is null then 1 else 2 end))
 );
 do $migration$ declare old_check record; legacy text; begin
  lock table teloa_role_memories in share row exclusive mode;
  legacy:=upper(regexp_replace($old$CHECK ((state='candidate'::text and state_version=1 and confirmed_at is null and withdrawn_at is null) or (state='confirmed'::text and state_version=2 and confirmed_at is not null and withdrawn_at is null) or (state='withdrawn'::text and withdrawn_at is not null and state_version=case when confirmed_at is null then 2 else 3 end))$old$,'[[:space:]()]','','g'));
  for old_check in select conname,pg_get_constraintdef(oid) as definition from pg_constraint where conrelid='teloa_role_memories'::regclass and contype='c' loop
   if upper(regexp_replace(old_check.definition,'[[:space:]()]','','g'))=legacy then execute format('alter table teloa_role_memories drop constraint %I',old_check.conname); end if;
  end loop;
  if not exists(select 1 from pg_constraint where conrelid='teloa_role_memories'::regclass and conname='teloa_role_memories_lifecycle') then
   alter table teloa_role_memories add constraint teloa_role_memories_lifecycle check((state='candidate' and state_version=current_version and confirmed_at is null and withdrawn_at is null) or (state='confirmed' and state_version=current_version+1 and confirmed_at is not null and withdrawn_at is null) or (state='withdrawn' and withdrawn_at is not null and state_version=current_version+case when confirmed_at is null then 1 else 2 end));
  end if;
 end $migration$;
 create table if not exists teloa_role_memory_versions(
  owner_id text not null,memory_id uuid not null,number integer not null check(number>0),content_hash text not null check(content_hash ~ '^[a-f0-9]{64}$'),bytes integer not null check(bytes>0 and bytes<=131072),markdown text not null,created_at timestamptz not null,
  primary key(owner_id,memory_id,number),foreign key(owner_id,memory_id) references teloa_role_memories(owner_id,id)
 );
 create table if not exists teloa_role_memory_changes(
  owner_id text not null,request_id uuid not null,request_spec jsonb not null check(jsonb_typeof(request_spec)='object'),memory_id uuid not null,result_state_version integer not null check(result_state_version>1),result jsonb check(result is null or jsonb_typeof(result)='object'),created_at timestamptz not null,
  primary key(owner_id,request_id),foreign key(owner_id,memory_id) references teloa_role_memories(owner_id,id)
 );
 alter table teloa_role_memory_changes add column if not exists result jsonb;
 alter table teloa_role_memory_changes alter column result drop not null;
 create table if not exists teloa_role_memory_creations(
  owner_id text not null,request_id uuid not null,request_spec jsonb not null check(jsonb_typeof(request_spec)='object'),memory_id uuid not null,result jsonb not null check(jsonb_typeof(result)='object'),created_at timestamptz not null,
  primary key(owner_id,request_id),foreign key(owner_id,memory_id) references teloa_role_memories(owner_id,id)
 );
 create table if not exists teloa_role_memory_edits(
  owner_id text not null,request_id uuid not null,request_spec jsonb not null check(jsonb_typeof(request_spec)='object'),memory_id uuid not null,result_version integer not null check(result_version>1),result jsonb not null check(jsonb_typeof(result)='object'),created_at timestamptz not null,
  primary key(owner_id,request_id),unique(owner_id,memory_id,result_version),foreign key(owner_id,memory_id,result_version) references teloa_role_memory_versions(owner_id,memory_id,number)
 );
 insert into teloa_role_memory_creations(owner_id,request_id,request_spec,memory_id,result,created_at)
 select m.owner_id,m.request_id,m.request_spec,m.id,jsonb_build_object(
  'id',m.id,'ownerId',m.owner_id,'roleId',m.role_id,'roleVersion',m.role_version,'title',m.title,
  'state','candidate','stateVersion',1,'source',m.source_snapshot->'source','sourceTitle',m.source_snapshot->>'title','sourceAvailable',true,
  'visibility',m.visibility,'proposedBy',m.proposed_by,
  'content',jsonb_build_object('version',v.number,'contentHash',v.content_hash,'bytes',v.bytes,'markdown',v.markdown,'createdAt',to_char(v.created_at at time zone 'UTC','YYYY-MM-DD"T"HH24:MI:SS.MS"Z"')),
  'candidateAt',to_char(m.candidate_at at time zone 'UTC','YYYY-MM-DD"T"HH24:MI:SS.MS"Z"'),'confirmedAt',null,'withdrawnAt',null
 ),m.candidate_at
 from teloa_role_memories m join teloa_role_memory_versions v on v.owner_id=m.owner_id and v.memory_id=m.id and v.number=1
 on conflict(owner_id,request_id) do nothing;
 create or replace function teloa_reject_role_memory_version_mutation() returns trigger language plpgsql as $$ begin
 ${artifactPurgeDeleteAdmission(['owner_id','memory_id','number'])}
 raise exception 'role memory versions are immutable'; end $$;
 drop trigger if exists teloa_role_memory_versions_immutable on teloa_role_memory_versions;
 create trigger teloa_role_memory_versions_immutable before update or delete on teloa_role_memory_versions for each row execute function teloa_reject_role_memory_version_mutation();
 create or replace function teloa_reject_role_memory_change_mutation() returns trigger language plpgsql as $$ begin
 ${artifactPurgeDeleteAdmission(['owner_id','request_id'])}
 raise exception 'role memory changes are immutable'; end $$;
 drop trigger if exists teloa_role_memory_changes_immutable on teloa_role_memory_changes;
 create trigger teloa_role_memory_changes_immutable before update or delete on teloa_role_memory_changes for each row execute function teloa_reject_role_memory_change_mutation();
 create or replace function teloa_reject_role_memory_creation_mutation() returns trigger language plpgsql as $$ begin
 ${artifactPurgeDeleteAdmission(['owner_id','request_id'])}
 raise exception 'role memory creations are immutable'; end $$;
 drop trigger if exists teloa_role_memory_creations_immutable on teloa_role_memory_creations;
 create trigger teloa_role_memory_creations_immutable before update or delete on teloa_role_memory_creations for each row execute function teloa_reject_role_memory_creation_mutation();
 drop trigger if exists teloa_role_memory_edits_immutable on teloa_role_memory_edits;
 create trigger teloa_role_memory_edits_immutable before update or delete on teloa_role_memory_edits for each row execute function teloa_reject_role_memory_change_mutation();
 alter table teloa_task_runs add column if not exists role_memory jsonb not null default '[]'::jsonb;
`);await initializePreferenceMetadata(pool);await initializeRoleExperience(pool);await initializeRoleMemorySources(pool)}

/** 同一可信来源与岗位版本内的标题槽；不推断跨来源的自然语言语义。 */
const memorySlotKey=(memory:Pick<RoleMemory,'ownerId'|'roleId'|'roleVersion'|'title'|'source'>):string=>JSON.stringify([memory.ownerId,roleMemoryIdentityKey(memory.roleId),memory.roleVersion,roleMemorySourceKey(memory.source),roleMemoryTitleKey(memory.title)])
/** 来源与岗位版本用于追溯；同一岗位仍有效的主题不因来源或岗位改版而隔离。 */
const memoryTopicKey=(memory:Pick<RoleMemory,'ownerId'|'roleId'|'title'>):string=>JSON.stringify([memory.ownerId,roleMemoryIdentityKey(memory.roleId),roleMemoryTitleKey(memory.title)])
const memoryAudiencesOverlap=(a:RoleMemoryVisibility,b:RoleMemoryVisibility):boolean=>a.kind==='private'?b.kind==='private':b.kind==='role'&&a.scopeIds.some(scope=>b.scopeIds.includes(scope))
const slotConflict=(memory:RoleMemory,other:RoleMemory)=>new WorkError('teloa/conflict','该员工同适用主题的记忆重复或冲突，请在员工记忆中编辑或撤回后重试。',{reason:'role-memory-slot-conflict',kind:memory.content.contentHash===other.content.contentHash?'duplicate':'content',roleId:memory.roleId})
const assertDistinctMemoryTopics=(memories:readonly RoleMemory[])=>{
 const topics=new Map<string,RoleMemory[]>()
 for(const memory of memories){const key=memoryTopicKey(memory),previous=topics.get(key)??[],other=previous.find(item=>memoryAudiencesOverlap(item.visibility,memory.visibility));if(other)throw slotConflict(memory,other);previous.push(memory);topics.set(key,previous)}
}

export class RoleMemoryService{
 readonly pool:Pool;readonly identity:{id:()=>string;now:()=>string}
 constructor(pool:Pool,identity:{id:()=>string;now:()=>string}){this.pool=pool;this.identity=identity}
 private async role(db:Pick<Pool,'query'>,ownerId:string,roleId:string,lock=false):Promise<DigitalRole>{
  const row=(await db.query('select * from teloa_roles where owner_id=$1 and id=$2'+(lock?' for share':''),[ownerId,roleId])).rows[0]
  if(!row)throw new WorkError('teloa/forbidden','员工不存在或不属于当前本人。')
  const role=readStoredRole(row)
  if(lock)await assertTeamHistoryChange(db,ownerId,role.scopes)
  return role
 }
 /** 写口固定岗位 → 准入锁 → 记忆的顺序；候选、自动保存和本人编辑共享同一把岗位锁。 */
 private async lockAdmission(db:Pick<Pool,'query'>,ownerId:string,roleId:string):Promise<void>{
  await db.query('select pg_advisory_xact_lock(hashtextextended($1,0))',[JSON.stringify(['role-memory-admission',ownerId,roleMemoryIdentityKey(roleId)])])
 }
 private async slotEntries(db:Pick<Pool,'query'>,memory:Pick<RoleMemory,'ownerId'|'roleId'|'roleVersion'|'title'|'source'>,states:readonly string[]):Promise<RoleMemory[]>{
  const rows=(await db.query("select * from teloa_role_memories where owner_id=$1 and role_id=$2 and role_version=$3 and source_snapshot->'source'->>'kind'=$4 and lower(source_snapshot->'source'->>'id')=$5 and source_snapshot->'source'->'version'=$6::jsonb and state=any($7::text[]) order by candidate_at,id",[memory.ownerId,memory.roleId,memory.roleVersion,memory.source.kind,roleMemoryIdentityKey(memory.source.id),JSON.stringify(memory.source.version),states])).rows,result:RoleMemory[]=[]
  for(const row of rows){const candidate=await this.read(db,memory.ownerId,row);if(candidate.sourceAvailable&&memorySlotKey(candidate)===memorySlotKey(memory))result.push(candidate)}
  return result
 }
 private async assertAdmission(db:Pick<Pool,'query'>,memory:RoleMemory):Promise<void>{
  if(!memory.sourceAvailable)return
  const rows=(await db.query("select * from teloa_role_memories where owner_id=$1 and role_id=$2 and state='confirmed' order by candidate_at,id",[memory.ownerId,memory.roleId])).rows
  const proposed=await readPreference(db,memory.ownerId,memory.id,memory.content.version,memory.content.contentHash)
  if(proposed){
   if(!await preferenceBasisAvailable(db,memory.ownerId,memory.roleId,proposed))throw new WorkError('teloa/source-unavailable','偏好依据已修改或撤回，不能继续确认。')
   if(!(await this.role(db,memory.ownerId,memory.roleId)).scopes.includes(proposed.scope))throw new WorkError('teloa/forbidden','偏好的业务范围不在当前分身授权内。')
   if(memory.state==='candidate')await assertPreferenceRelationCurrent(db,memory.ownerId,memory.roleId,proposed)
  }
  const available:RoleMemory[]=[]
  for(const row of rows){const other=await this.read(db,memory.ownerId,row);if(other.sourceAvailable)available.push(other)}
  const effective=await effectivePreferenceMemories(db,memory.ownerId,memory.roleId,available)
  for(const other of effective){
   if(roleMemoryIdentityKey(other.id)===roleMemoryIdentityKey(memory.id))continue
   if(proposed?.against?.memoryId===other.id&&proposed.against.version===other.content.version&&proposed.against.contentHash===other.content.contentHash)continue
   if(proposed){const metadata=await readPreference(db,memory.ownerId,other.id,other.content.version,other.content.contentHash);if(metadata&&(metadata.scope!==proposed.scope||metadata.taskId!==undefined&&proposed.taskId!==undefined&&metadata.taskId!==proposed.taskId))continue}
   if(other.sourceAvailable&&memoryTopicKey(other)===memoryTopicKey(memory)&&memoryAudiencesOverlap(other.visibility,memory.visibility))throw slotConflict(memory,other)
  }
 }
 private async resolveSource(db:Pick<Pool,'query'>,ownerId:string,source:RoleMemorySource,roleId:string):Promise<SourceSnapshot>{
  if(source.kind==='self-feedback')return {source,title:'本人反馈',scopeIds:[]}
  if(source.kind==='daily-digest'||source.kind==='habit-digest'){
   const row=(await db.query('select role_id,kind,day,title,scope_ids,state from teloa_role_daily_logs where owner_id=$1 and id=$2 for share',[ownerId,source.id])).rows[0]
   if(!row)throw new WorkError('teloa/forbidden','每日日志来源不存在或不属于当前本人。')
   // 日志所属岗位必须与记忆所属岗位一致：跨岗位引用同一份日志等于把别人的范围搬进来。
   if(row.role_id!==roleId)throw new WorkError('teloa/forbidden','每日日志来源不属于该员工。')
   if(source.version!==1||row.kind!==source.kind||row.state!=='kept')throw new WorkError('teloa/version-conflict','每日日志来源已丢弃或类别不一致。')
   if(typeof row.title!=='string'||!Array.isArray(row.scope_ids))throw corrupt()
   return {source,title:row.title,scopeIds:[...row.scope_ids as string[]].sort()}
  }
  if(source.kind==='task'){
   const row=(await db.query('select * from teloa_tasks where owner_id=$1 and id=$2 for share',[ownerId,source.id])).rows[0]
   if(!row)throw new WorkError('teloa/forbidden','任务来源不存在或不属于当前本人。')
   const definition=taskDefinition(row.definition)
   if(row.version!==source.version||row.state==='cancelled')throw new WorkError('teloa/version-conflict','任务来源版本已变化或已撤回。')
   return {source,title:definition.title,scopeIds:[definition.scope]}
  }
  if(source.kind==='run'){
   const row=(await db.query('select task_version,state,input_text from teloa_task_runs where owner_id=$1 and id=$2 for share',[ownerId,source.id])).rows[0]
   if(!row)throw new WorkError('teloa/forbidden','运行来源不存在或不属于当前本人。')
   if(source.version!==1||['withdrawn','configuration_failed'].includes(String(row.state)))throw new WorkError('teloa/version-conflict','运行来源已撤回或版本不一致。')
   try{const snapshot=JSON.parse(row.input_text),task=exact(snapshot.task,['id','version','title','goal','scope']);if(!uuid(task.id)||task.version!==row.task_version||typeof task.title!=='string'||typeof task.scope!=='string'||!/^[a-zA-Z0-9_-]{1,128}$/.test(task.scope))throw Error();return {source,title:'运行：'+task.title,scopeIds:[task.scope]}}catch{throw corrupt()}
  }
  if(source.kind==='artifact'){
   await assertArtifactAvailable(db,ownerId,source.id,source.version)
   const row=(await db.query('select source,content from teloa_artifact_versions where owner_id=$1 and artifact_id=$2 and number=$3',[ownerId,source.id,source.version])).rows[0]
   if(!row)throw corrupt()
   try{const fixed=savedArtifactSource(row.source),content=artifactContent(row.content);return {source,title:content.title,scopeIds:[fixed.scope]}}catch{throw corrupt()}
  }
  const row=(await db.query(`select i.title,i.scope_ids,i.current_version,i.status,v.source_id as version_source_id
   from teloa_knowledge_items i left join teloa_knowledge_versions v on v.owner_id=i.owner_id and v.knowledge_id=i.id and v.number=$3
   where i.owner_id=$1 and i.id=$2`,[ownerId,source.id,source.version])).rows[0]
  if(!row)throw new WorkError('teloa/forbidden','知识来源不存在或不属于当前本人。')
  if(row.status!=='active'||!uuid(row.version_source_id))throw new WorkError('teloa/version-conflict','知识来源版本不存在或已撤回。')
  if(typeof row.title!=='string'||!Array.isArray(row.scope_ids)||row.scope_ids.some((item:unknown)=>typeof item!=='string'||!/^[a-zA-Z0-9_-]{1,128}$/.test(item)))throw corrupt()
  return {source,title:row.title,scopeIds:[...row.scope_ids].sort()}
 }
 private async available(db:Pick<Pool,'query'>,ownerId:string,snapshot:SourceSnapshot,roleId:string):Promise<boolean>{
  if(snapshot.source.kind==='self-feedback')return snapshot.title==='本人反馈'
  // 固定知识版本由不可变来源快照及当前消费授权检查；普通更名、更新不等同于撤回。
  if(snapshot.source.kind==='knowledge')return true
  if(snapshot.source.kind==='task'){
   const row=(await db.query('select definition,version,state from teloa_tasks where owner_id=$1 and id=$2 for share',[ownerId,snapshot.source.id])).rows[0]
   if(!row||!positive(row.version)||row.version<snapshot.source.version||row.state==='cancelled')return false
   // 候选已冻结当时的任务与实际输入；状态推进及普通改名不替换原依据，也不解除来源范围。
   return snapshot.scopeIds.length===1&&snapshot.scopeIds[0]===taskDefinition(row.definition).scope
  }
  try{const current=await this.resolveSource(db,ownerId,snapshot.source,roleId);return current.title===snapshot.title&&JSON.stringify(current.scopeIds)===JSON.stringify(snapshot.scopeIds)}
  catch(error){if(error instanceof WorkError&&['teloa/forbidden','teloa/version-conflict','teloa/not-found','teloa/source-unavailable'].includes(error.code))return false;throw error}
 }
 private async lineageAvailable(db:Pick<Pool,'query'>,owner:string,id:string):Promise<boolean>{
  try{await resolveRoleMemorySources(db,owner,await readRoleMemorySources(db,owner,id));return true}
  catch(error){if(error instanceof WorkError&&['teloa/forbidden','teloa/source-unavailable'].includes(error.code))return false;throw error}
 }
 private async read(db:Pick<Pool,'query'>,ownerId:string,row:Record<string,unknown>,sourceAvailable?:boolean):Promise<RoleMemory>{
  try{
   const snapshot=sourceSnapshot(row.source_snapshot),visibility=roleMemoryVisibility(row.visibility),proposedBy=proposer(row.proposed_by,row.role_id as string)
   if(!uuid(row.id)||row.owner_id!==ownerId||!uuid(row.role_id)||!positive(row.role_version)||typeof row.title!=='string'||!row.title.trim()||row.title.length>120||!positive(row.current_version)||!['candidate','confirmed','withdrawn'].includes(String(row.state))||!positive(row.state_version))throw Error()
   const version=(await db.query('select * from teloa_role_memory_versions where owner_id=$1 and memory_id=$2 and number=$3',[ownerId,row.id,row.current_version])).rows[0]
   if(!version||typeof version.markdown!=='string'||hash(version.markdown)!==version.content_hash||Buffer.byteLength(version.markdown)!==version.bytes)throw Error()
   const candidateAt=stamp(row.candidate_at),confirmedAt=row.confirmed_at===null?null:stamp(row.confirmed_at),withdrawnAt=row.withdrawn_at===null?null:stamp(row.withdrawn_at)
   const request=exact(row.request_spec,['roleId','expectedRoleVersion','title','contentHash','source','visibility','proposedBy','preference','producer'])
   if(!isDeepStrictEqual(request.producer===undefined?undefined:readRoleMemoryProducer(request.producer),snapshot.producer))throw corrupt()
   const original=row.current_version===1?version:(await db.query('select * from teloa_role_memory_versions where owner_id=$1 and memory_id=$2 and number=1',[ownerId,row.id])).rows[0]
   if(!original||!uuid(request.roleId)||roleMemoryIdentityKey(request.roleId)!==roleMemoryIdentityKey(row.role_id as string)||request.expectedRoleVersion!==row.role_version||request.contentHash!==original.content_hash||hash(original.markdown)!==original.content_hash||JSON.stringify(roleMemorySource(request.source))!==JSON.stringify(snapshot.source)||JSON.stringify(roleMemoryVisibility(request.visibility))!==JSON.stringify(visibility)||JSON.stringify(proposer(request.proposedBy,row.role_id as string))!==JSON.stringify(proposedBy))throw Error()
   if(request.preference!==undefined){const proposed=preferenceProposal(request.preference)!,metadata=await readPreference(db,ownerId,row.id as string,1,original.content_hash);if(!metadata||metadata.kind!==proposed.kind||metadata.scope!==proposed.scope||!isDeepStrictEqual(metadata.against,proposed.against))throw Error()}
   if(row.current_version===1){if(request.title!==row.title)throw Error()}
   else{
    const edit=(await db.query('select result from teloa_role_memory_edits where owner_id=$1 and memory_id=$2 and result_version=$3',[ownerId,row.id,row.current_version])).rows[0]?.result
    if(!isRoleMemory(edit)||edit.ownerId!==ownerId||edit.id!==row.id||edit.roleId!==row.role_id||edit.roleVersion!==row.role_version||edit.title!==row.title||edit.content.version!==row.current_version||edit.content.contentHash!==version.content_hash||edit.content.markdown!==version.markdown||edit.content.createdAt!==stamp(version.created_at)||JSON.stringify(roleMemorySource(edit.source))!==JSON.stringify(snapshot.source)||JSON.stringify(roleMemoryVisibility(edit.visibility))!==JSON.stringify(visibility)||JSON.stringify(proposer(edit.proposedBy,row.role_id as string))!==JSON.stringify(proposedBy))throw Error()
   }
   const value:RoleMemory={id:row.id,ownerId:row.owner_id,roleId:row.role_id,roleVersion:row.role_version,title:row.title,state:row.state as RoleMemory['state'],stateVersion:row.state_version,source:snapshot.source,sourceTitle:snapshot.title,sourceAvailable:sourceAvailable??await this.available(db,ownerId,snapshot,row.role_id as string),visibility,proposedBy,content:{version:version.number,contentHash:version.content_hash,bytes:version.bytes,markdown:version.markdown,createdAt:stamp(version.created_at),...(row.current_version===1?{}:{editedBy:'self' as const})},candidateAt,confirmedAt,withdrawnAt}
   if(sourceAvailable===undefined&&value.sourceAvailable)value.sourceAvailable=await this.lineageAvailable(db,ownerId,value.id)
   if(sourceAvailable===undefined&&value.sourceAvailable){const metadata=await readPreference(db,ownerId,value.id,value.content.version,value.content.contentHash);if(metadata)value.sourceAvailable=await preferenceBasisAvailable(db,ownerId,value.roleId,metadata)}
   if(!isRoleMemory(value))throw Error()
   return value
  }catch(error){if(error instanceof WorkError&&error.code!=='teloa/invalid-input')throw error;throw corrupt()}
 }
 /** 额外来源准入在写事务及旧回执恢复前执行；调用方复用该连接，锁保持到本次提交。 */
 async create(principal:RoleMemoryActor,input:unknown,admission?:(db:PoolClient)=>Promise<void>):Promise<RoleMemory>{return this.createInContext(principal,input,admission)}
 /** 仅宿主工具写口传入实际 Run，不接受模型或浏览器在候选参数中声明生成身份。 */
 async createForRun(principal:RoleMemoryActor,input:unknown,producer:RoleMemoryProducer):Promise<RoleMemory>{
  if(actor(principal).kind!=='agent')throw new WorkError('teloa/forbidden','运行候选需要真实员工身份。')
  return this.createInContext(principal,input,undefined,readRoleMemoryProducer(producer))
 }
 private async createInContext(principal:RoleMemoryActor,input:unknown,admission?: (db:PoolClient)=>Promise<void>,producer?:RoleMemoryProducer):Promise<RoleMemory>{
  const who=actor(principal),row=exact(input,['requestId','roleId','expectedRoleVersion','title','markdown','source','visibility','preference'])
  if(!uuid(row.requestId)||!uuid(row.roleId)||!positive(row.expectedRoleVersion)||typeof row.title!=='string'||!row.title.trim()||row.title.length>120)throw bad()
  const proposal=preferenceProposal(row.preference),title=row.title.trim(),content=markdown(row.markdown),source=roleMemorySource(row.source),visibility=roleMemoryVisibility(row.visibility),db=await this.pool.connect()
  try{
   await db.query('begin');await db.query('select pg_advisory_xact_lock(hashtextextended($1,0))',[JSON.stringify(['role-memory-create',who.ownerId,roleMemoryIdentityKey(row.requestId)])])
   await admission?.(db)
   const proposedBy:RoleMemoryProposer=who.kind==='human'?{kind:'self'}:{kind:'role',roleId:row.roleId as string,roleVersion:row.expectedRoleVersion as number}
   const spec={roleId:row.roleId,expectedRoleVersion:row.expectedRoleVersion,title,contentHash:content.contentHash,source,visibility,proposedBy,...(proposal?{preference:proposal}:{}),...(producer?{producer}:{})}
   const receipt=(await db.query('select *,request_spec=$3::jsonb as same from teloa_role_memory_creations where owner_id=$1 and request_id=$2',[who.ownerId,row.requestId,JSON.stringify(spec)])).rows[0]
   if(receipt){if(!receipt.same)throw new WorkError('teloa/conflict','同一请求不能创建不同的记忆候选。');if(!isRoleMemory(receipt.result)||receipt.result.ownerId!==who.ownerId||receipt.result.id!==receipt.memory_id||receipt.result.state!=='candidate'||receipt.result.stateVersion!==1)throw corrupt();await db.query('commit');return receipt.result}
   const legacy=(await db.query('select *,request_spec=$3::jsonb as same from teloa_role_memories where owner_id=$1 and request_id=$2',[who.ownerId,row.requestId,JSON.stringify(spec)])).rows[0]
   if(legacy){
    if(!legacy.same)throw new WorkError('teloa/conflict','同一请求不能创建不同的记忆候选。')
    const current=await this.read(db,who.ownerId,legacy,true),result:RoleMemory={...current,state:'candidate',stateVersion:1,sourceAvailable:true,confirmedAt:null,withdrawnAt:null}
    if(!isRoleMemory(result))throw corrupt()
    await db.query('insert into teloa_role_memory_creations(owner_id,request_id,request_spec,memory_id,result,created_at) values($1,$2,$3,$4,$5,$6)',[who.ownerId,row.requestId,JSON.stringify(spec),result.id,JSON.stringify(result),result.candidateAt])
    await db.query('commit');return result
   }
   const role=await this.role(db,who.ownerId,row.roleId as string,true)
   await this.lockAdmission(db,who.ownerId,role.id)
   if(role.version!==row.expectedRoleVersion)throw new WorkError('teloa/version-conflict','员工版本已变化，请刷新后记录候选。')
   if(role.state==='retired')throw new WorkError('teloa/conflict','已退役员工不能新增记忆候选。')
   if(role.kind==='employee'&&visibility.kind!=='role'||role.kind==='twin'&&visibility.kind!=='private')throw bad()
   if(who.kind==='agent'&&roleMemoryIdentityKey(who.roleId)!==roleMemoryIdentityKey(role.id))throw new WorkError('teloa/forbidden','只能为当前运行岗位提出候选。')
   if(producer){
    if(role.state!=='active')throw new WorkError('teloa/forbidden','当前员工已停用，不能继续提出运行经验。')
    const run=(await db.query('select task_id,task_version,session_id,role_id,role_version,state,input_text from teloa_task_runs where owner_id=$1 and id=$2 for share',[who.ownerId,producer.runId])).rows[0]
    if(!run||run.session_id!==producer.sessionId||run.role_id!==role.id||run.role_version!==role.version||!['accepted','active'].includes(run.state))throw new WorkError('teloa/forbidden','经验生成运行与当前员工、会话或状态不一致。')
    let task:Record<string,unknown>;try{task=JSON.parse(run.input_text).task;if(task.id!==run.task_id||task.version!==run.task_version||typeof task.scope!=='string')throw Error()}catch{throw corrupt()}
    if(visibility.kind==='role'&&(visibility.scopeIds.length!==1||visibility.scopeIds[0]!==task.scope))throw new WorkError('teloa/forbidden','候选范围必须与实际生成运行一致。')
   }
   if(who.kind==='agent'&&role.kind==='twin'){
    if(source.kind!=='run')throw new WorkError('teloa/forbidden','分身候选必须引用自身的真实运行。')
    const run=(await db.query('select role_id,role_version,state from teloa_task_runs where owner_id=$1 and id=$2 for share',[who.ownerId,source.id])).rows[0]
    if(!run||run.role_id!==role.id||run.role_version!==role.version||!['accepted','active'].includes(run.state)||source.version!==1)throw new WorkError('teloa/forbidden','分身经验来源与当前运行岗位不一致。')
   }
   if(who.kind==='agent'&&source.kind==='self-feedback')throw new WorkError('teloa/forbidden','员工候选必须引用可核验的任务、运行、成果或知识来源。')
   let resolved:SourceSnapshot={...await this.resolveSource(db,who.ownerId,source,role.id),...(producer?{producer}:{})}
   const preference=proposal?await validatePreference(db,who,role,source,proposal,content.markdown):undefined
   if(source.kind==='self-feedback')resolved={...resolved,scopeIds:visibility.scopeIds}
   if(visibility.kind==='role'&&(!visibility.scopeIds.every(scope=>role.scopes.includes(scope))||!visibility.scopeIds.every(scope=>resolved.scopeIds.includes(scope))))throw new WorkError('teloa/forbidden','记忆范围必须同时属于当前员工与来源可见范围。')
   const candidateAt=this.identity.now(),provenance=await captureRoleMemorySources(db,who.ownerId,source,resolved.scopeIds,new Date(candidateAt),producer,{title:resolved.title})
   if((source.kind==='knowledge'||source.kind==='artifact')&&producer)await authorizeRoleMemoryProposal(this.pool,db,who.ownerId,row.requestId,role.id,producer.sessionId,provenance)
   // 相容提出者与范围才复用原 candidate 快照，不能借去重改写原提出者或扩大可见范围。
   const slot={ownerId:who.ownerId,roleId:role.id,roleVersion:role.version,title,source}
   for(const existing of await this.slotEntries(db,slot,['candidate','confirmed'])){
    if(existing.content.version!==1||existing.content.contentHash!==content.contentHash||JSON.stringify(existing.visibility)!==JSON.stringify(visibility)||roleMemoryProposerKey(existing.proposedBy)!==roleMemoryProposerKey(proposedBy))continue
    const priorProducer=(await db.query("select source_snapshot->'producer' as producer from teloa_role_memories where owner_id=$1 and id=$2",[who.ownerId,existing.id])).rows[0]?.producer
    if(!isDeepStrictEqual(priorProducer??undefined,producer)||provenance&&!isDeepStrictEqual(await readRoleMemorySources(db,who.ownerId,existing.id),provenance))continue
    if(!isDeepStrictEqual(await readPreference(db,who.ownerId,existing.id,1,existing.content.contentHash),preference))continue
    const original=(await db.query('select result from teloa_role_memory_creations where owner_id=$1 and memory_id=$2 order by created_at limit 1',[who.ownerId,existing.id])).rows[0]?.result
    if(!isRoleMemory(original)||original.ownerId!==who.ownerId||original.roleId!==role.id||original.roleVersion!==role.version||original.state!=='candidate'||original.stateVersion!==1||original.id!==existing.id||original.content.version!==1||original.content.contentHash!==content.contentHash||memorySlotKey(original)!==memorySlotKey(slot)||roleMemoryProposerKey(original.proposedBy)!==roleMemoryProposerKey(proposedBy)||JSON.stringify(original.visibility)!==JSON.stringify(visibility))throw corrupt()
    await db.query('insert into teloa_role_memory_creations(owner_id,request_id,request_spec,memory_id,result,created_at) values($1,$2,$3,$4,$5,$6)',[who.ownerId,row.requestId,JSON.stringify(spec),existing.id,JSON.stringify(original),this.identity.now()])
    await db.query('commit');return original
   }
   // C1：一份习惯观察最多手工提升 3 条候选，与状态无关（候选/确认/撤回都算数），超出整次拒绝。
   if(source.kind==='habit-digest'){
    const promoted=Number((await db.query("select count(*) from teloa_role_memories where owner_id=$1 and source_snapshot->'source'->>'id'=$2",[who.ownerId,source.id])).rows[0]?.count)
    if(!Number.isSafeInteger(promoted))throw corrupt()
    if(promoted>=3)throw new WorkError('teloa/conflict','一份观察最多记下 3 条。')
   }
   const id=this.identity.id(),now=candidateAt??this.identity.now();if(!uuid(id)||!Number.isFinite(Date.parse(now)))throw corrupt()
   await db.query("insert into teloa_role_memories(id,owner_id,role_id,role_version,request_id,request_spec,title,current_version,state,state_version,source_snapshot,visibility,proposed_by,candidate_at,confirmed_at,withdrawn_at) values($1,$2,$3,$4,$5,$6,$7,1,'candidate',1,$8,$9,$10,$11,null,null)",[id,who.ownerId,role.id,role.version,row.requestId,JSON.stringify(spec),title,JSON.stringify(resolved),JSON.stringify(visibility),JSON.stringify(proposedBy),now])
   await db.query('insert into teloa_role_memory_versions(owner_id,memory_id,number,content_hash,bytes,markdown,created_at) values($1,$2,1,$3,$4,$5,$6)',[who.ownerId,id,content.contentHash,content.bytes,content.markdown,now])
   await saveRoleMemorySources(db,who.ownerId,id,source,resolved.scopeIds,new Date(now),{...(producer?{producer}:{}),...(provenance?{provenance}:{})})
   await resolveRoleMemorySources(db,who.ownerId,await readRoleMemorySources(db,who.ownerId,id))
   if(preference)await writePreference(db,who.ownerId,id,1,content.contentHash,preference)
   const saved=(await db.query('select * from teloa_role_memories where owner_id=$1 and id=$2',[who.ownerId,id])).rows[0],result=await this.read(db,who.ownerId,saved,true)
   await db.query('insert into teloa_role_memory_creations(owner_id,request_id,request_spec,memory_id,result,created_at) values($1,$2,$3,$4,$5,$6)',[who.ownerId,row.requestId,JSON.stringify(spec),id,JSON.stringify(result),now])
   await db.query('commit');return result
  }catch(error){await db.query('rollback');throw error}finally{db.release()}
 }
 /** Auto Dream 专用写口，不暴露为浏览器或通用模型工具；创建回执不变，重试只补保存，绝不恢复已撤回项。 */
 async remember(principal:RoleMemoryActor,input:unknown,admission?:(db:PoolClient)=>Promise<void>):Promise<RoleMemory>{
  const who=actor(principal),row=exact(input,['requestId','roleId','expectedRoleVersion','title','markdown','source','visibility','preference'])
  const source=roleMemorySource(row.source)
  if(source.kind!=='daily-digest'&&source.kind!=='habit-digest')throw bad()
  if(preferenceProposal(row.preference))throw new WorkError('teloa/forbidden','语义偏好候选须由本人明确确认，不能通过观察自动生效。')
  const created=await this.create(who,input,admission),db=await this.pool.connect()
  try{
   await db.query('begin')
   const role=await this.role(db,who.ownerId,created.roleId,true)
   await admission?.(db)
   await this.lockAdmission(db,who.ownerId,role.id)
   const stored=(await db.query('select * from teloa_role_memories where owner_id=$1 and id=$2 for update',[who.ownerId,created.id])).rows[0]
   const current=await this.read(db,who.ownerId,stored)
   if(current.state!=='candidate'){if(current.state==='confirmed')await this.assertAdmission(db,current);await db.query('commit');return current}
   if(role.version!==current.roleVersion||role.state==='retired'||!current.sourceAvailable)throw new WorkError('teloa/version-conflict','记忆来源或员工已变化，未自动保存。')
   await this.assertAdmission(db,current)
   const now=this.identity.now()
   const saved=(await db.query("update teloa_role_memories set state='confirmed',state_version=state_version+1,confirmed_at=$3 where owner_id=$1 and id=$2 returning *",[who.ownerId,current.id,now])).rows[0]
   const result=await this.read(db,who.ownerId,saved)
   await db.query('insert into teloa_role_memory_changes(owner_id,request_id,request_spec,memory_id,result_state_version,result,created_at) values($1,$2,$3,$4,$5,$6,$7)',[who.ownerId,this.identity.id(),JSON.stringify({action:'auto-save',memoryId:current.id,expectedStateVersion:current.stateVersion}),current.id,result.stateVersion,JSON.stringify(result),now])
   await db.query('commit');return result
  }catch(error){await db.query('rollback');throw error}finally{db.release()}
 }
 async list(principal:RoleMemoryActor,input:unknown):Promise<RoleMemory[]>{
  const who=actor(principal),row=exact(input,['roleId']);if(!uuid(row.roleId)||who.kind!=='human')throw new WorkError('teloa/forbidden','员工记忆目录只对本人开放。')
  await this.role(this.pool,who.ownerId,row.roleId as string)
  const rows=(await this.pool.query('select * from teloa_role_memories where owner_id=$1 and role_id=$2 order by candidate_at,id',[who.ownerId,row.roleId])).rows,result:RoleMemory[]=[]
  for(const stored of rows)result.push(await this.read(this.pool,who.ownerId,stored));return result
 }
 /** 本人修订只追加固定正文与回执，不改原来源、提出者、范围或确认状态。 */
 async edit(principal:RoleMemoryActor,input:unknown):Promise<RoleMemory>{
  const who=actor(principal);if(who.kind!=='human')throw new WorkError('teloa/forbidden','只有本人可以编辑员工记忆。')
  const row=exact(input,['requestId','roleId','memoryId','expectedContentVersion','expectedContentHash','expectedStateVersion','title','markdown','preference'])
  if(!uuid(row.requestId)||!uuid(row.roleId)||!uuid(row.memoryId)||!positive(row.expectedContentVersion)||!positive(row.expectedStateVersion)||typeof row.expectedContentHash!=='string'||!/^[a-f0-9]{64}$/.test(row.expectedContentHash)||typeof row.title!=='string'||!row.title.trim()||row.title.length>120||typeof row.markdown!=='string')throw bad()
  const oldVersion=(await this.pool.query('select content_hash from teloa_role_memory_versions where owner_id=$1 and memory_id=$2 and number=$3',[who.ownerId,row.memoryId,row.expectedContentVersion])).rows[0]
  const previousPreference=oldVersion?await readPreference(this.pool,who.ownerId,row.memoryId,row.expectedContentVersion,oldVersion.content_hash):undefined,proposal=preferenceProposal(row.preference)
  const content=markdown(row.markdown),title=row.title.trim(),spec={action:'edit',roleId:row.roleId,memoryId:row.memoryId,expectedContentVersion:row.expectedContentVersion,expectedContentHash:row.expectedContentHash,expectedStateVersion:row.expectedStateVersion,title,contentHash:content.contentHash,...(proposal?{preference:proposal}:{})},db=await this.pool.connect()
  try{
   await db.query('begin');await db.query('select pg_advisory_xact_lock(hashtextextended($1,0))',[JSON.stringify(['role-memory-change',who.ownerId,roleMemoryIdentityKey(row.requestId)])])
   const previous=(await db.query('select *,request_spec=$3::jsonb as same from teloa_role_memory_edits where owner_id=$1 and request_id=$2',[who.ownerId,row.requestId,JSON.stringify(spec)])).rows[0]
   if(previous){if(!previous.same)throw new WorkError('teloa/conflict','同一请求不能执行不同的记忆编辑。');const result=previous.result;if(!isRoleMemory(result)||result.ownerId!==who.ownerId||roleMemoryIdentityKey(result.roleId)!==roleMemoryIdentityKey(row.roleId)||roleMemoryIdentityKey(result.id)!==roleMemoryIdentityKey(row.memoryId)||result.content.version!==previous.result_version||result.content.contentHash!==content.contentHash)throw corrupt();await db.query('commit');return result}
   if((await db.query('select 1 from teloa_role_memory_changes where owner_id=$1 and request_id=$2',[who.ownerId,row.requestId])).rows.length)throw new WorkError('teloa/conflict','同一请求已经用于其他记忆决定。')
   // 与共享视图保持岗位 → 记忆锁序；不在持有记忆锁后等待岗位锁。
   const role=await this.role(db,who.ownerId,row.roleId,true)
   await this.lockAdmission(db,who.ownerId,role.id)
   const stored=(await db.query('select * from teloa_role_memories where owner_id=$1 and id=$2 for update',[who.ownerId,row.memoryId])).rows[0]
   if(!stored||stored.role_id!==role.id)throw new WorkError('teloa/forbidden','员工记忆不存在或不属于当前本人和员工。')
   const current=await this.read(db,who.ownerId,stored)
   if(current.content.version!==row.expectedContentVersion||current.content.contentHash!==row.expectedContentHash||current.stateVersion!==row.expectedStateVersion)throw new WorkError('teloa/version-conflict','记忆正文或状态已变化，请核对当前版本；原编辑草稿已保留。')
   if(current.state==='withdrawn'||role.state==='retired')throw new WorkError('teloa/conflict','已撤回记忆或已退役员工不能编辑。')
   const now=this.identity.now(),version=current.content.version+1,result:RoleMemory={...current,title,stateVersion:current.stateVersion+1,content:{version,...content,createdAt:now,editedBy:'self'}}
   if(!isRoleMemory(result))throw corrupt()
   const preference=proposal?await validatePreference(db,who,role,current.source,proposal,content.markdown):previousPreference?{...previousPreference,basis:{kind:'owner-confirmation' as const,quote:content.markdown.slice(0,8000),quoteHash:hash(content.markdown.slice(0,8000))},ownerEdit:{requestId:row.requestId}}:undefined
   if(preference&&!role.scopes.includes(preference.scope))throw new WorkError('teloa/forbidden','偏好的业务范围不在当前分身授权内。')
   await db.query('insert into teloa_role_memory_versions(owner_id,memory_id,number,content_hash,bytes,markdown,created_at) values($1,$2,$3,$4,$5,$6,$7)',[who.ownerId,current.id,version,content.contentHash,content.bytes,content.markdown,now])
   if(preference)await writePreference(db,who.ownerId,current.id,version,content.contentHash,preference)
   result.sourceAvailable=await this.available(db,who.ownerId,sourceSnapshot(stored.source_snapshot),role.id)&&await this.lineageAvailable(db,who.ownerId,current.id)&&(!preference||await preferenceBasisAvailable(db,who.ownerId,role.id,preference))
   if(current.state==='confirmed')await this.assertAdmission(db,result)
   await db.query('insert into teloa_role_memory_edits(owner_id,request_id,request_spec,memory_id,result_version,result,created_at) values($1,$2,$3,$4,$5,$6,$7)',[who.ownerId,row.requestId,JSON.stringify(spec),current.id,version,JSON.stringify(result),now])
   await db.query('update teloa_role_memories set current_version=$3,title=$4,state_version=state_version+1 where owner_id=$1 and id=$2',[who.ownerId,current.id,version,title])
   await db.query('commit');return result
  }catch(error){await db.query('rollback');throw error}finally{db.release()}
 }
 /** 原创建回执与每次编辑回执是当时的固定快照，不以当前状态改写历史。 */
 async readVersion(principal:RoleMemoryActor,input:unknown):Promise<RoleMemory>{
  const who=actor(principal);if(who.kind!=='human')throw new WorkError('teloa/forbidden','员工记忆历史只对本人开放。')
  const row=exact(input,['roleId','memoryId','version']);if(!uuid(row.roleId)||!uuid(row.memoryId)||!positive(row.version))throw bad()
  await this.role(this.pool,who.ownerId,row.roleId)
  const memory=(await this.pool.query('select role_id from teloa_role_memories where owner_id=$1 and id=$2',[who.ownerId,row.memoryId])).rows[0]
  if(!memory||roleMemoryIdentityKey(memory.role_id)!==roleMemoryIdentityKey(row.roleId))throw new WorkError('teloa/forbidden','员工记忆不属于当前本人和员工。')
  const result=(await this.pool.query(row.version===1?'select result from teloa_role_memory_creations where owner_id=$1 and memory_id=$2':'select result from teloa_role_memory_edits where owner_id=$1 and memory_id=$2 and result_version=$3',row.version===1?[who.ownerId,row.memoryId]:[who.ownerId,row.memoryId,row.version])).rows[0]?.result
  if(!result)throw new WorkError('teloa/not-found','未找到该记忆的固定版本。')
  if(!isRoleMemory(result)||result.ownerId!==who.ownerId||roleMemoryIdentityKey(result.roleId)!==roleMemoryIdentityKey(row.roleId)||roleMemoryIdentityKey(result.id)!==roleMemoryIdentityKey(row.memoryId)||result.content.version!==row.version||hash(result.content.markdown)!==result.content.contentHash)throw corrupt()
  return result
 }
 private async change(principal:RoleMemoryActor,input:unknown,action:'confirm'|'withdraw'):Promise<RoleMemory>{
  const who=actor(principal);if(who.kind!=='human')throw new WorkError('teloa/forbidden','只有本人可以确认或撤回员工记忆。')
  const row=exact(input,['requestId','memoryId','expectedStateVersion']);if(!uuid(row.requestId)||!uuid(row.memoryId)||!positive(row.expectedStateVersion))throw bad()
  const spec={action,memoryId:row.memoryId,expectedStateVersion:row.expectedStateVersion},db=await this.pool.connect()
  try{
   await db.query('begin');await db.query('select pg_advisory_xact_lock(hashtextextended($1,0))',[JSON.stringify(['role-memory-change',who.ownerId,roleMemoryIdentityKey(row.requestId)])])
   const previous=(await db.query('select *,request_spec=$3::jsonb as same from teloa_role_memory_changes where owner_id=$1 and request_id=$2',[who.ownerId,row.requestId,JSON.stringify(spec)])).rows[0]
   if(previous){if(!previous.same)throw new WorkError('teloa/conflict','同一请求不能执行不同的记忆决定。');if(previous.result===null)throw new WorkError('teloa/conflict','该旧请求缺少当时的完整回执，无法安全重放；请刷新员工记忆目录核对当前状态。');if(!isRoleMemory(previous.result)||previous.result.ownerId!==who.ownerId||previous.result.id!==previous.memory_id||previous.result.stateVersion!==previous.result_state_version)throw corrupt();await db.query('commit');return previous.result}
   if((await db.query('select 1 from teloa_role_memory_edits where owner_id=$1 and request_id=$2',[who.ownerId,row.requestId])).rows.length)throw new WorkError('teloa/conflict','同一请求已经用于记忆编辑。')
   const hint=(await db.query('select role_id from teloa_role_memories where owner_id=$1 and id=$2',[who.ownerId,row.memoryId])).rows[0]
   if(!hint)throw new WorkError('teloa/forbidden','员工记忆不存在或不属于当前本人。')
   await this.role(db,who.ownerId,hint.role_id,true);await this.lockAdmission(db,who.ownerId,hint.role_id)
   const stored=(await db.query('select * from teloa_role_memories where owner_id=$1 and id=$2 for update',[who.ownerId,row.memoryId])).rows[0]
   if(!stored)throw new WorkError('teloa/forbidden','员工记忆不存在或不属于当前本人。')
   const current=await this.read(db,who.ownerId,stored)
   if(current.stateVersion!==row.expectedStateVersion)throw new WorkError('teloa/version-conflict','员工记忆状态已变化，请刷新后核对。')
   if(action==='confirm'){
    if(current.state!=='candidate')throw new WorkError('teloa/conflict','只有候选记忆可以确认。')
    if(!current.sourceAvailable)throw new WorkError('teloa/version-conflict','记忆来源已变化或不可见，不能确认。')
    await this.assertAdmission(db,current)
    if(current.visibility.kind==='role'){
     for(const scope of current.visibility.scopeIds){
      const count=Number((await db.query("select count(*) from teloa_role_memories where owner_id=$1 and role_id=$2 and state='confirmed' and source_snapshot->'source'->>'kind' not in ('daily-digest','habit-digest') and visibility->>'kind'='role' and visibility->'scopeIds' ? $3",[who.ownerId,current.roleId,scope])).rows[0]?.count)
      if(!Number.isSafeInteger(count))throw corrupt()
      if(count>=roleMemoryRunLimit)throw new WorkError('teloa/conflict',`员工在“${scope}”范围最多确认 ${roleMemoryRunLimit} 条记忆；请先撤回不再适用的记忆。`)
     }
    }else{
     // 上限约束本次确认后有效的普通私有记忆；被明确替代的历史与日报观察不占位置。
     const rows=(await db.query("select * from teloa_role_memories where owner_id=$1 and role_id=$2 and state='confirmed' and source_snapshot->'source'->>'kind' not in ('daily-digest','habit-digest') and visibility->>'kind'='private'",[who.ownerId,current.roleId])).rows,ordinary:RoleMemory[]=[]
     for(const row of rows){const memory=await this.read(db,who.ownerId,row);if(memory.sourceAvailable)ordinary.push(memory)}
     if(!['daily-digest','habit-digest'].includes(current.source.kind))ordinary.push(current)
     const pending=await readPreference(db,who.ownerId,current.id,current.content.version,current.content.contentHash)
     const count=(await effectivePreferenceMemories(db,who.ownerId,current.roleId,ordinary,undefined,pending)).length
     if(count>roleMemoryRunLimit)throw new WorkError('teloa/conflict',`分身私有记忆最多确认 ${roleMemoryRunLimit} 条；请先撤回不再适用的记忆。`)
    }
   }else if(current.state==='withdrawn')throw new WorkError('teloa/conflict','员工记忆已经撤回。')
   const now=this.identity.now(),next=current.stateVersion+1
   const saved=(await db.query(`update teloa_role_memories set state=$3,state_version=$4,confirmed_at=case when $3='confirmed' then $5 else confirmed_at end,withdrawn_at=case when $3='withdrawn' then $5 else null end where owner_id=$1 and id=$2 returning *`,[who.ownerId,current.id,action==='confirm'?'confirmed':'withdrawn',next,now])).rows[0]
   const result=await this.read(db,who.ownerId,saved)
   await db.query('insert into teloa_role_memory_changes(owner_id,request_id,request_spec,memory_id,result_state_version,result,created_at) values($1,$2,$3,$4,$5,$6,$7)',[who.ownerId,row.requestId,JSON.stringify(spec),current.id,next,JSON.stringify(result),now])
   await db.query('commit');return result
  }catch(error){await db.query('rollback');throw error}finally{db.release()}
 }
 confirm(principal:RoleMemoryActor,input:unknown){return this.change(principal,input,'confirm')}
 withdraw(principal:RoleMemoryActor,input:unknown){return this.change(principal,input,'withdraw')}
 // 项目引用不改变此处范围判定；见 2026-09-25 计划 Task 3。
 async confirmedForRun(db:Pick<Pool,'query'>,ownerId:string,target:string|RoleMemoryRunTarget,role:DigitalRole,limit=roleMemoryRunLimit,selectedIds?:readonly string[]):Promise<RunRoleMemory[]>{
  actor({ownerId,kind:'human'})
  if(selectedIds!==undefined&&(!Array.isArray(selectedIds)||selectedIds.length>roleMemoryRunLimit||selectedIds.some(id=>!uuid(id))||new Set(selectedIds.map(roleMemoryIdentityKey)).size!==selectedIds.length))throw new WorkError('teloa/invalid-input','固定经验身份无效。')
  const selection=typeof target==='string'?{scope:target}:target,scope=selection?.scope
  if(role.ownerId!==ownerId||typeof scope!=='string'||!/^[a-zA-Z0-9_-]{1,128}$/.test(scope)||!roleSupportsScope(role.scopes,scope))throw new WorkError('teloa/forbidden','运行岗位与记忆读取范围不一致。')
  if(role.kind==='twin'){
   // 历史调用没有群与共享视图选择，不能据此授予读取私有记忆的许可。
   if(typeof target==='string'||Object.keys(selection).some(key=>!['scope','groupId','memoryViewId','taskId','sessionId','knowledgeIds'].includes(key))||!Object.hasOwn(selection,'groupId')||!Object.hasOwn(selection,'memoryViewId')||selection.groupId!==null&&!uuid(selection.groupId)||selection.memoryViewId!==null&&!uuid(selection.memoryViewId)||selection.taskId!==undefined&&!uuid(selection.taskId))throw new WorkError('teloa/forbidden','分身记忆读取需要明确的群与视图选择。')
   if(selection.groupId!==null&&selection.memoryViewId===null)return []
   if(selection.taskId!==undefined){
    const task=(await db.query("select assignee_role_id,definition->>'scope' as scope from teloa_tasks where owner_id=$1 and id=$2",[ownerId,selection.taskId])).rows[0]
    if(!task||task.assignee_role_id!==role.id||task.scope!==scope)throw new WorkError('teloa/forbidden','一次性偏好的任务范围不属于当前分身。')
   }
   if(selection.groupId!==null){
    if(selection.memoryViewId===null)return []
    const view=await readStoredRoleMemoryView(db,ownerId,selection.memoryViewId!)
    if(roleMemoryIdentityKey(view.roleId)!==roleMemoryIdentityKey(role.id)||view.roleVersion!==role.version||roleMemoryIdentityKey(view.groupId)!==roleMemoryIdentityKey(selection.groupId))throw new WorkError('teloa/forbidden','共享记忆视图与当前运行岗位或群不一致。')
    const group=(await db.query("select definition->>'scope' as scope from teloa_groups where owner_id=$1 and id=$2",[ownerId,selection.groupId])).rows[0]
    if(group?.scope!==scope)throw new WorkError('teloa/forbidden','共享记忆视图与当前运行范围不一致。')
    return this.confirmedViewEntries(db,ownerId,role,selectedIds===undefined?view.entries:view.entries.filter(entry=>selectedIds.some(id=>roleMemoryIdentityKey(id)===roleMemoryIdentityKey(entry.memoryId))),selection)
   }
   if(selection.memoryViewId!==null)throw new WorkError('teloa/forbidden','共享记忆视图只用于指定群。')
  }
  // 固定 Run 只复核原选项；后来新增的经验不会挤掉原快照，也不会被偷偷追加进旧输入。
  const rows=(await db.query("select * from teloa_role_memories where owner_id=$1 and role_id=$2 and state='confirmed' and visibility->>'kind'=$3 and ($3='private' or visibility->'scopeIds' ? $4) and ($5::uuid[] is null or id=any($5::uuid[])) order by confirmed_at desc,candidate_at desc,id",[ownerId,role.id,role.kind==='employee'?'role':'private',scope,selectedIds??null])).rows,result:RunRoleMemory[]=[]
  const available:RoleMemory[]=[]
  for(const stored of rows){const memory=await this.read(db,ownerId,stored);if(memory.sourceAvailable&&await roleMemoryUsable(this.pool,db,ownerId,{memoryId:memory.id,version:memory.content.version,contentHash:memory.content.contentHash},role.id,selection))available.push(memory)}
  const effective=role.kind==='twin'?await effectivePreferenceMemories(db,ownerId,role.id,available,{scope,...(selection.taskId?{taskId:selection.taskId}:{})}):available
  assertDistinctMemoryTopics(effective);result.push(...await Promise.all(effective.slice(0,limit).map(memory=>this.runMemory(db,memory))))
  for(let offset=0;offset<result.length;offset+=roleMemoryRunLimit)readRunRoleMemories(result.slice(offset,offset+roleMemoryRunLimit))
  return result
 }
 /** 经验引擎读取员工范围内的完整确认历史；不扩展分身与共享视图权限。 */
 async confirmedForExperience(db:Pick<Pool,'query'>,ownerId:string,scope:string,role:DigitalRole,sessionId?:string):Promise<RunRoleMemory[]>{
  if(role.kind!=='employee')throw new WorkError('teloa/forbidden','经验引擎当前仅接入员工记忆。')
  return this.confirmedForRun(db,ownerId,{scope,...(sessionId?{sessionId}:{})},role,513)
 }
 /** 普通派生成果保留经验来源的读取范围；调用身份由宿主取得，不能用报告目标替代。 */
 async assertDerivedSource(db:PoolClient,ownerId:string,input:{roleId?:string;scope:string;id:string;version:number;hash:string}):Promise<void>{
  const row=(await db.query('select * from teloa_role_memories where owner_id=$1 and id=$2 for share',[ownerId,input.id])).rows[0]
  if(!row)throw new WorkError('teloa/source-unavailable','成果引用的员工经验不可用。')
  const memory=await this.read(db,ownerId,row)
  if(memory.state!=='confirmed'||!memory.sourceAvailable||memory.content.version!==input.version||memory.content.contentHash!==input.hash)throw new WorkError('teloa/source-unavailable','成果引用的员工经验已失效。')
  if(input.roleId&&(input.roleId!==memory.roleId||memory.visibility.kind==='role'&&!memory.visibility.scopeIds.includes(input.scope)))throw new WorkError('teloa/forbidden','当前员工无权读取成果中的原员工经验。')
 }
 private async runMemory(db:Pick<Pool,'query'>,memory:RoleMemory):Promise<RunRoleMemory>{
  const preference=memory.visibility.kind==='private'?await readPreference(db,memory.ownerId,memory.id,memory.content.version,memory.content.contentHash)??(memory.source.kind==='habit-digest'?{schema:'teloa.habit-observation/v1' as const,kind:'observation' as const,source:memory.source}:undefined):undefined
  return {id:memory.id,version:memory.content.version,title:memory.title,contentHash:memory.content.contentHash,markdown:memory.content.markdown,source:memory.source,visibility:memory.visibility,...(preference?{preference}:{})}
 }
 /** 只读取本人指定的固定项，任何撤回、改版或来源变化都会使整个视图失效。 */
 async confirmedViewEntries(db:Pick<Pool,'query'>,ownerId:string,role:DigitalRole,entries:RoleMemoryView['entries'],target?:RoleMemoryRunTarget):Promise<RunRoleMemory[]>{
  entries=roleMemoryViewEntries(entries)
  if(role.ownerId!==ownerId||role.kind!=='twin'||!Array.isArray(entries)||entries.length===0||entries.length>roleMemoryRunLimit)throw new WorkError('teloa/forbidden','共享记忆视图需要本人分身的明确固定项。')
  const rows=(await db.query("select * from teloa_role_memories where owner_id=$1 and role_id=$2 and state='confirmed' and visibility->>'kind'='private' and id=any($3::uuid[]) for share",[ownerId,role.id,entries.map(entry=>entry.memoryId)])).rows
  if(rows.length!==entries.length)throw new WorkError('teloa/version-conflict','共享记忆已撤回或不属于当前分身。')
  const result:RunRoleMemory[]=[],memories:RoleMemory[]=[]
  for(const entry of entries){
   const row=rows.find(row=>roleMemoryIdentityKey(row.id)===roleMemoryIdentityKey(entry.memoryId))
   if(!row||row.current_version!==entry.memoryVersion)throw new WorkError('teloa/version-conflict','共享记忆固定版本已变化。')
   const memory=await this.read(db,ownerId,row)
   if(memory.content.contentHash!==entry.contentSha256||!memory.sourceAvailable||memory.visibility.kind!=='private')throw new WorkError('teloa/version-conflict','共享记忆摘要或来源已变化。')
   if(!await roleMemoryUsable(this.pool,db,ownerId,{memoryId:memory.id,version:memory.content.version,contentHash:memory.content.contentHash},role.id,target??{}))throw new WorkError('teloa/forbidden','共享记忆的原资料不在当前工作范围内。')
   const preference=await readPreference(db,ownerId,memory.id,memory.content.version,memory.content.contentHash)
   if(preference?.taskId!==undefined)throw new WorkError('teloa/forbidden','一次性偏好不能作为群共享的长期规则。')
   if(preference&&target&&preference.scope!==target.scope)continue
   memories.push(memory);result.push(await this.runMemory(db,memory))
  }
  if((await effectivePreferenceMemories(db,ownerId,role.id,memories)).length!==memories.length)throw new WorkError('teloa/version-conflict','共享记忆已有本人明确更正，请重新选择当前版本。')
  assertDistinctMemoryTopics(memories)
  return readRunRoleMemories(result)
 }
}
