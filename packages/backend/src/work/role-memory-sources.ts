import type {Pool,PoolClient} from 'pg'
import {artifactPurgeDeleteAdmission} from './team-purge-database-admission.ts'
import {WorkError,roleMemorySource,projectRuntimeUuid,projectRuntimeVersion,projectRuntimeSession,type ArtifactPublishedSource,type RoleMemorySource} from '@teloa/contract'
import {captureWorkSourceProvenance,readDerivedSourceProvenance,type ArtifactProvenance,type ArtifactProjectSource} from './artifact-provenance.ts'
import {assertArtifactAvailable} from './artifact-availability.ts'
import {RoleMemoryService} from './role-memory.ts'
import {readArtifactRunSources} from './artifact-run-sources.ts'
import {saveRoleMemoryLogSources,readRoleMemoryLogSources} from './role-memory-log-sources.ts'
import {uniqueDerivedResources,assertDerivedResourceSources,type DerivedResourceSource} from './derived-resource-sources.ts'
import {captureRoleMemoryKnowledgeSource,migrateRoleMemoryKnowledgeSources,readRoleMemoryKnowledgeSources} from './role-memory-knowledge-sources.ts'
import {initializeRoleMemoryInputBackfills,recordRoleMemoryInputCapture,migrateRoleMemoryInputBackfills,inheritRoleMemoryInputBackfill,roleMemoryInputGeneration,type MemoryInputHistory} from './role-memory-input-backfill.ts'

type Db=Pick<PoolClient,'query'>
export type RoleMemoryProducer={runId:string;sessionId:string}
export type RoleMemoryInputReference={memoryId:string;version:number;contentHash:string}
export type RoleMemoryInputActor={roleId:string;scope:string}
export type RoleMemorySourceAdmission={sessionId:string;taskId?:string;knowledgeIds?:readonly string[]|null;reference:RoleMemoryInputReference|{kind:'memory-proposal';requestId:string};roleId:string;projects:ArtifactProjectSource[];publications?:ArtifactPublishedSource[];resources?:DerivedResourceSource[]}
type Authority=(db:PoolClient,owner:string,input:RoleMemorySourceAdmission)=>Promise<void>
const authorities=new WeakMap<Pool,Map<string,Authority>>()
const corrupt=()=>new WorkError('teloa/storage-corrupt','员工记忆的固定来源记录不完整，不能继续使用。')
const empty=():ArtifactProvenance=>({projects:[],parents:[]})
export function readRoleMemoryProducer(value:unknown):RoleMemoryProducer{
 if(!value||typeof value!=='object'||Array.isArray(value)||Object.keys(value).some(key=>!['runId','sessionId'].includes(key)))throw corrupt()
 const row=value as Record<string,unknown>
 return {runId:projectRuntimeUuid(row.runId),sessionId:projectRuntimeSession(row.sessionId)}
}
export function registerRoleMemorySourceAuthority(pool:Pool,owner:string,authority:Authority){
 if(!authorities.has(pool))authorities.set(pool,new Map());authorities.get(pool)!.set(owner,authority)
 return()=>{if(authorities.get(pool)?.get(owner)===authority)authorities.get(pool)?.delete(owner)}
}
/** 候选形成时冻结来源，后续确认和普通编辑不改变它；来源记录不进入用户可修改字段。 */
export async function initializeRoleMemorySources(pool:Pool){
 await pool.query(`
  alter table teloa_role_memories add column if not exists source_recorded boolean not null default false;
  create table if not exists teloa_role_memory_source_snapshots(
   owner_id text not null,memory_id uuid not null,provenance jsonb,
   primary key(owner_id,memory_id),foreign key(owner_id,memory_id) references teloa_role_memories(owner_id,id)
  );
  alter table teloa_role_memory_source_snapshots alter column provenance drop not null;
  create table if not exists teloa_role_memory_input_sources(
   owner_id text not null,session_id text not null,memory_id uuid not null,memory_version integer not null,content_hash text not null,
   provenance jsonb not null,created_at timestamptz not null,primary key(owner_id,session_id,memory_id,memory_version),
   foreign key(owner_id,memory_id,memory_version) references teloa_role_memory_versions(owner_id,memory_id,number)
  );
  create table if not exists teloa_role_memory_log_sources(
   owner_id text not null,memory_id uuid not null,provenance jsonb,
   run_ids uuid[] not null,message_ids uuid[] not null,approval_ids uuid[] not null,
   primary key(owner_id,memory_id),foreign key(owner_id,memory_id) references teloa_role_memories(owner_id,id)
  );
  create or replace function teloa_reject_memory_source_mutation() returns trigger language plpgsql as $$ begin
   if TG_TABLE_NAME='teloa_role_memory_input_sources' then
    ${artifactPurgeDeleteAdmission(['owner_id','session_id','memory_id','memory_version'])}
   elsif TG_TABLE_NAME='teloa_role_memory_input_backfills' then
    ${artifactPurgeDeleteAdmission(['owner_id','memory_id','generation'])}
   else
    ${artifactPurgeDeleteAdmission(['owner_id','memory_id'])}
   end if;
   raise exception 'memory sources are immutable'; end $$;
  drop trigger if exists teloa_role_memory_sources_immutable on teloa_role_memory_source_snapshots;
  create trigger teloa_role_memory_sources_immutable before update or delete on teloa_role_memory_source_snapshots for each row execute function teloa_reject_memory_source_mutation();
  drop trigger if exists teloa_role_memory_inputs_immutable on teloa_role_memory_input_sources;
  create trigger teloa_role_memory_inputs_immutable before update or delete on teloa_role_memory_input_sources for each row execute function teloa_reject_memory_source_mutation();
  drop trigger if exists teloa_role_memory_log_sources_immutable on teloa_role_memory_log_sources;
  create trigger teloa_role_memory_log_sources_immutable before update or delete on teloa_role_memory_log_sources for each row execute function teloa_reject_memory_source_mutation();
  create or replace function teloa_preserve_memory_source_record() returns trigger language plpgsql as $$ begin
   if old.source_recorded and not new.source_recorded then raise exception 'memory sources cannot be erased'; end if;return new;
  end $$;
  drop trigger if exists teloa_role_memory_source_record on teloa_role_memories;
  create trigger teloa_role_memory_source_record before update of source_recorded on teloa_role_memories for each row execute function teloa_preserve_memory_source_record();
 `)
 await initializeRoleMemoryInputBackfills(pool)
 // 旧候选只回溯形成时已有的工作、资料和版本，不把后来的输入附加到旧记忆。
 const db=await pool.connect()
 try{
  await db.query('begin');await db.query("select pg_advisory_xact_lock(hashtextextended('teloa/role-memory-sources/v1',0))")
  await migrateRoleMemoryKnowledgeSources(db)
  await db.query('declare teloa_memory_sources no scroll cursor for select * from teloa_role_memories where not source_recorded order by candidate_at,id')
  for(;;){const rows=(await db.query('fetch forward 100 from teloa_memory_sources')).rows;if(!rows.length)break;for(const row of rows)await saveRoleMemorySources(db,row.owner_id,row.id,roleMemorySource(row.source_snapshot?.source),row.source_snapshot?.scopeIds,row.candidate_at,{legacy:true,title:row.source_snapshot?.title,...(row.source_snapshot?.producer?{producer:readRoleMemoryProducer(row.source_snapshot.producer)}:{})})}
  await db.query('close teloa_memory_sources')
  // 为先前仅登记 Task/Run 来源的版本补充日志依据，不修改已冻结的基础快照。
  await db.query("declare teloa_memory_log_sources no scroll cursor for select m.* from teloa_role_memories m where m.source_snapshot->'source'->>'kind' in ('daily-digest','habit-digest') and not exists(select 1 from teloa_role_memory_log_sources s where s.owner_id=m.owner_id and s.memory_id=m.id) order by m.candidate_at,m.id")
  for(;;){const rows=(await db.query('fetch forward 100 from teloa_memory_log_sources')).rows;if(!rows.length)break;for(const row of rows)await saveRoleMemoryLogSources(db,row.owner_id,row.id,roleMemorySource(row.source_snapshot?.source),row.candidate_at,true)}
  await db.query('close teloa_memory_log_sources');await migrateRoleMemoryInputBackfills(db);await db.query('commit')
 }catch(error){await db.query('rollback');throw error}finally{db.release()}
}
export async function captureRoleMemorySources(db:Db,owner:string,source:RoleMemorySource,scopes:string[],at:Date,producer?:RoleMemoryProducer,options:{legacy?:boolean;title?:string;history?:MemoryInputHistory}={}):Promise<ArtifactProvenance>{
 if(!(at instanceof Date)||!Number.isFinite(at.getTime())||!Array.isArray(scopes))throw corrupt()
 let provenance=empty()
 if(source.kind==='knowledge'){
  try{provenance.resources=[await captureRoleMemoryKnowledgeSource(db,owner,source,scopes,at,options.title)]}catch(error){if(!options.legacy||!(error instanceof WorkError&&error.code==='teloa/source-unavailable'))throw error}
 }
 if(source.kind==='artifact')provenance.parents.push({artifactId:source.id,version:source.version})
 else if(source.kind==='task'||source.kind==='run'){
  if(!scopes[0])throw corrupt()
  provenance=await captureWorkSourceProvenance(db,owner,{kind:source.kind,id:source.id,scope:scopes[0],title:'员工经验来源',version:source.kind==='task'?source.version+' · 工作':'运行'},[],at,options.history)
  // 记忆也可能直接总结当时已保存的工作成果；此后才保存的成果不成为旧记忆的新来源。
  const present=(await db.query("select to_regclass('teloa_artifact_versions') as present")).rows[0]?.present
  if(present){
   const outputs=(await db.query("select artifact_id,number from teloa_artifact_versions where owner_id=$1 and source->>'kind'=$2 and source->>'id'=$3 and created_at<=$4 order by created_at,artifact_id,number limit 4097",[owner,source.kind,source.id,at])).rows
   if(outputs.length>4096)throw corrupt()
   provenance.parents.push(...outputs.map(row=>({artifactId:row.artifact_id,version:row.number})))
   const runs=(await db.query(`select id from teloa_task_runs where owner_id=$1 and ${source.kind==='run'?'id=$2':'task_id=$2 and task_version<=$4'} and created_at<=$3`,source.kind==='run'?[owner,source.id,at]:[owner,source.id,at,source.version])).rows
   provenance.parents.push(...(await readArtifactRunSources(db,owner,runs.map(row=>row.id),at)).map(ref=>{if(ref.version===undefined)throw corrupt();return {artifactId:ref.artifactId,version:ref.version}}))
  }
 }
 // 模型填写的显式依据不能替代真正生成候选的运行；两者共同限制之后的消费。
 if(producer&&!(source.kind==='run'&&source.id===producer.runId)){
  const origin=await captureWorkSourceProvenance(db,owner,{kind:'run',id:producer.runId,scope:scopes[0]??'general',title:'经验生成运行',version:'运行'},[producer.sessionId],at,options.history)
  provenance.projects.push(...origin.projects);provenance.parents.push(...origin.parents)
  if(origin.resources?.length)provenance.resources=uniqueDerivedResources([...provenance.resources??[],...origin.resources])
  for(const ref of await readArtifactRunSources(db,owner,[producer.runId],at)){if(ref.version===undefined)throw corrupt();provenance.parents.push({artifactId:ref.artifactId,version:ref.version})}
 }
 return readDerivedSourceProvenance({projects:[...new Map(provenance.projects.map(ref=>[JSON.stringify(ref),ref])).values()],parents:[...new Map(provenance.parents.map(ref=>[ref.artifactId+':'+ref.version,ref])).values()],resources:provenance.resources??[]})
}
export async function saveRoleMemorySources(db:Db,owner:string,memoryId:string,source:RoleMemorySource,scopes:string[],at:Date,options:{legacy?:boolean;producer?:RoleMemoryProducer;provenance?:ArtifactProvenance;title?:string}={}){
 let provenance:ArtifactProvenance|null=null
 try{provenance=options.provenance??await captureRoleMemorySources(db,owner,source,scopes,at,options.producer,options)}catch(error){if(!options.legacy||!(error instanceof WorkError&&error.code==='teloa/source-unavailable'))throw error}
 await db.query('insert into teloa_role_memory_source_snapshots values($1,$2,$3)',[owner,memoryId,provenance===null?null:JSON.stringify(provenance)])
 await saveRoleMemoryLogSources(db,owner,memoryId,source,at,options.legacy)
 await db.query('update teloa_role_memories set source_recorded=true where owner_id=$1 and id=$2',[owner,memoryId])
 if(!options.legacy)await recordRoleMemoryInputCapture(db,owner,memoryId)
}
export async function readRoleMemorySources(db:Db,owner:string,memoryId:string):Promise<ArtifactProvenance>{
 const row=(await db.query(`select m.id memory_id,m.source_recorded,m.source_snapshot,m.role_id,m.role_version,m.proposed_by,m.candidate_at,s.memory_id as recorded_memory_id,s.provenance,s.provenance memory_provenance,b.origin input_origin,b.provenance input_provenance,prior.previous
  from teloa_role_memories m left join teloa_role_memory_source_snapshots s on s.owner_id=m.owner_id and s.memory_id=m.id
  left join teloa_role_memory_input_backfills b on b.owner_id=m.owner_id and b.memory_id=m.id and b.generation=${roleMemoryInputGeneration}
  left join lateral(select jsonb_agg(jsonb_build_object('origin',p.origin,'provenance',p.provenance) order by p.generation) previous from teloa_role_memory_input_backfills p where p.owner_id=m.owner_id and p.memory_id=m.id and p.generation<${roleMemoryInputGeneration}) prior on true where m.owner_id=$1 and m.id=$2`,[owner,memoryId])).rows[0]
 if(!row?.source_recorded||!row.recorded_memory_id)throw corrupt()
 if(row.provenance===null)throw new WorkError('teloa/source-unavailable','旧员工经验的固定依据无法核验。')
 if(row.source_snapshot?.producer!==undefined){
  const producer=readRoleMemoryProducer(row.source_snapshot.producer),run=(await db.query('select session_id,role_id,role_version,state from teloa_task_runs where owner_id=$1 and id=$2 for share',[owner,producer.runId])).rows[0]
  if(!run||run.session_id!==producer.sessionId||run.role_id!==row.role_id||run.role_version!==row.role_version||['withdrawn','configuration_failed'].includes(run.state))throw new WorkError('teloa/source-unavailable','经验的实际生成运行已不可用。')
 }
 const base=await inheritRoleMemoryInputBackfill(db,owner,row,readDerivedSourceProvenance(row.provenance)),source=roleMemorySource(row.source_snapshot?.source)
 if(source.kind==='knowledge')return readRoleMemoryKnowledgeSources(db,owner,memoryId,{...row.source_snapshot,source},base)
 return source.kind==='daily-digest'||source.kind==='habit-digest'?readRoleMemoryLogSources(db,owner,memoryId,base):base
}
export async function resolveRoleMemorySources(db:Db,owner:string,source:ArtifactProvenance){
 const projects=[...source.projects],resources=[...source.resources??[]],publications:ArtifactPublishedSource[]=[],cache:NonNullable<Parameters<typeof assertArtifactAvailable>[4]>={heads:new Map(),provenance:new Map()}
 for(const ref of source.parents){const allowed=await assertArtifactAvailable(db,owner,ref.artifactId,ref.version,cache);projects.push(...allowed.projects);publications.push(...allowed.publications??[]);resources.push(...allowed.resources??[])}
 await assertDerivedResourceSources(db,owner,resources)
 return {projects:[...new Map(projects.map(p=>[JSON.stringify(p),p])).values()],publications:[...new Map(publications.map(p=>[p.artifactId,p])).values()],resources:uniqueDerivedResources(resources)}
}
/** 在候选去重和写入之前核验本次生成运行，旧候选不能成为独立新请求的授权。 */
export async function authorizeRoleMemoryProposal(pool:Pool,db:PoolClient,owner:string,requestId:string,roleId:string,sessionId:string,source:ArtifactProvenance){
 projectRuntimeUuid(requestId);projectRuntimeUuid(roleId);projectRuntimeSession(sessionId)
 const allowed=await resolveRoleMemorySources(db,owner,source)
 if(!allowed.projects.length&&!allowed.publications.length&&!allowed.resources.length)return
 const authority=authorities.get(pool)?.get(owner)
 if(!authority)throw new WorkError('teloa/dependency-unavailable','员工经验的来源校验尚未就绪。')
 await authority(db,owner,{sessionId,roleId,reference:{kind:'memory-proposal',requestId},...allowed})
}
/** 选取可选记忆时排除当前工作无权使用的项；最终发送仍须在事务中重新准入。 */
export async function roleMemoryUsable(pool:Pool,db:Db,owner:string,reference:RoleMemoryInputReference,roleId:string,target:{sessionId?:string;taskId?:string;knowledgeIds?:readonly string[]|null}):Promise<boolean>{
 try{
  if(target.knowledgeIds!==undefined&&target.knowledgeIds!==null){if(!Array.isArray(target.knowledgeIds)||target.knowledgeIds.length>128)throw new WorkError('teloa/forbidden','员工经验的当前资料范围不正确。');for(const id of target.knowledgeIds)projectRuntimeUuid(id)}
  const allowed=await resolveRoleMemorySources(db,owner,await readRoleMemorySources(db,owner,reference.memoryId))
  if(!allowed.projects.length&&!allowed.publications.length&&!allowed.resources.length)return true
  if(!target.sessionId)return false
  projectRuntimeSession(target.sessionId);if(target.taskId)projectRuntimeUuid(target.taskId)
  const authority=authorities.get(pool)?.get(owner)
  if(!authority)throw new WorkError('teloa/dependency-unavailable','员工经验的项目来源校验尚未就绪。')
  await authority(db as PoolClient,owner,{sessionId:target.sessionId,...(target.taskId?{taskId:target.taskId}:{}),...(target.knowledgeIds!==undefined?{knowledgeIds:target.knowledgeIds}:{}),reference,roleId,...allowed});return true
 }catch(error){if(error instanceof WorkError&&['teloa/forbidden','teloa/source-unavailable'].includes(error.code))return false;throw error}
}
/** 可信实际读口及最终模型入口共用；会话绑定持久化，压缩历史不会丢失限制。 */
export async function bindRoleMemoryInputs(pool:Pool,db:PoolClient,owner:string,sessionId:string|undefined,references:readonly RoleMemoryInputReference[],now:()=>string,actor?:RoleMemoryInputActor):Promise<number>{
 if(actor){projectRuntimeUuid(actor.roleId);if(typeof actor.scope!=='string'||!/^[a-zA-Z0-9_-]{1,128}$/.test(actor.scope))throw new WorkError('teloa/forbidden','员工经验读取范围不正确。')}
 if(references.length>1024)throw new WorkError('teloa/invalid-input','员工经验来源过多。')
 const present=(await db.query("select to_regclass('teloa_role_memory_input_sources') as present")).rows[0]?.present
 if(!present){if(references.length)throw corrupt();return 0}
 if(sessionId!==undefined)projectRuntimeSession(sessionId)
 const inputs=new Map<string,RoleMemoryInputReference>()
 const add=(ref:RoleMemoryInputReference)=>{projectRuntimeUuid(ref.memoryId);projectRuntimeVersion(ref.version,1);if(!/^[a-f0-9]{64}$/.test(ref.contentHash))throw corrupt();inputs.set(ref.memoryId+':'+ref.version,ref)}
 for(const ref of references)add(ref)
 if(sessionId){
  const prior=(await db.query('select memory_id,memory_version,content_hash from teloa_role_memory_input_sources where owner_id=$1 and session_id=$2 limit 4097',[owner,sessionId])).rows
  if(prior.length>4096)throw new WorkError('teloa/conflict','会话的经验来源过多，请另建工作会话。')
  for(const row of prior)add({memoryId:row.memory_id,version:row.memory_version,contentHash:row.content_hash})
 }
 const memories=new RoleMemoryService(pool,{id:()=>{throw corrupt()},now})
 for(const ref of [...inputs.values()].sort((a,b)=>a.memoryId.localeCompare(b.memoryId)||a.version-b.version)){
  await memories.assertDerivedSource(db,owner,{id:ref.memoryId,version:ref.version,hash:ref.contentHash,scope:'general',...actor})
  const provenance=await readRoleMemorySources(db,owner,ref.memoryId),allowed=await resolveRoleMemorySources(db,owner,provenance)
  if(allowed.projects.length||allowed.publications.length||allowed.resources.length){
   if(!sessionId)throw new WorkError('teloa/forbidden','受限员工经验需要当前工作的真实会话。')
   const authority=authorities.get(pool)?.get(owner)
   if(!authority)throw new WorkError('teloa/dependency-unavailable','员工经验的项目来源校验尚未就绪。')
   const roleId=(await db.query('select role_id from teloa_role_memories where owner_id=$1 and id=$2',[owner,ref.memoryId])).rows[0]?.role_id
   await authority(db,owner,{sessionId,reference:ref,roleId,...allowed})
  }
  if(sessionId)await db.query('insert into teloa_role_memory_input_sources values($1,$2,$3,$4,$5,$6,$7) on conflict do nothing',[owner,sessionId,ref.memoryId,ref.version,ref.contentHash,JSON.stringify(provenance),now()])
 }
 return inputs.size
}
