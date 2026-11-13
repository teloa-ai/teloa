import type {Pool,PoolClient} from 'pg'
import {WorkError,type BusinessObjectReference,type ArtifactPublishedSource} from '@teloa/contract'
import {captureWorkSourceProvenance,readDerivedSourceProvenance,type ArtifactProvenance,type ArtifactProjectSource} from './artifact-provenance.ts'
import {assertArtifactAvailable} from './artifact-availability.ts'
import {uniqueDerivedResources,type DerivedResourceSource} from './derived-resource-sources.ts'
import {initializeBusinessRecordInputBackfills,recordBusinessRecordInputCapture,businessRecordInputOrigins,recordInputKey,inheritBusinessRecordInputBackfill} from './business-record-input-backfill.ts'
import type {MemoryInputHistory} from './role-memory-input-backfill.ts'
import {readBusinessChangeInputs,type ChangeInputExclusion} from './business-change-sources.ts'
import {initializeTeamPurgeDatabaseAdmission,artifactPurgeDeleteAdmission} from './team-purge-database-admission.ts'
import {teamPurgeBusinessTables} from './team-purge-business-records.ts'

export type BusinessRecordSourceActor={ownerId:string;scopeIds:string[];sessionId?:string;ancestorSessionIds?:readonly string[]}
export type BusinessRecordSourceAdmission={sessionId?:string;reference:BusinessObjectReference|{kind:'business-change';scope:string;id:string};projects:ArtifactProjectSource[];publications?:ArtifactPublishedSource[];resources?:DerivedResourceSource[]}
type Authority=(db:PoolClient,owner:string,input:BusinessRecordSourceAdmission)=>Promise<void>
const authorities=new WeakMap<Pool,Map<string,Authority>>()
const corrupt=()=>new WorkError('teloa/storage-corrupt','业务记录的固定来源信息不完整，不能继续使用。')
const empty=():ArtifactProvenance=>({projects:[],parents:[]})
export const businessRecordSourcesRestricted=(source:ArtifactProvenance)=>source.projects.length>0||source.parents.length>0||!!source.resources?.length
export const restrictedWorkOutput=()=>new WorkError('teloa/forbidden','此目标无法保留本次工作的来源限制。请将内容保存为受限成果，或通过发布流程指定授权目标。',{reason:'output-source-restricted'})
export function registerBusinessRecordSourceAuthority(pool:Pool,owner:string,authority:Authority){
 if(!authorities.has(pool))authorities.set(pool,new Map())
 authorities.get(pool)!.set(owner,authority)
 return()=>{if(authorities.get(pool)?.get(owner)===authority)authorities.get(pool)?.delete(owner)}
}
/** 来源与固定记录版本同事务写入；输入绑定钉住原版本，普通复制不能变成发布。 */
export async function initializeBusinessRecordProvenance(pool:Pool){await initializeTeamPurgeDatabaseAdmission(pool);await pool.query(`
 alter table teloa_business_object_snapshots add column if not exists source_restricted boolean not null default false;
 -- 保留早期全局迁移回执；新的按版本补迁不改写它或原来源快照。
 create table if not exists teloa_business_record_source_migrations(version integer primary key,completed_at timestamptz not null);
 create table if not exists teloa_business_record_source_snapshots(
  owner_id text not null,scope_id text not null,object_type text not null,object_id text not null,object_version integer not null,
  provenance jsonb not null,primary key(owner_id,scope_id,object_type,object_id,object_version),
  foreign key(owner_id,scope_id,object_type,object_id,object_version) references teloa_business_object_snapshots(owner_id,scope_id,object_type,object_id,object_version)
 );
 create table if not exists teloa_business_record_input_sources(
  owner_id text not null,session_id text not null,scope_id text not null,object_type text not null,object_id text not null,object_version integer not null,
  provenance jsonb not null,created_at timestamptz not null,
  primary key(owner_id,session_id,scope_id,object_type,object_id,object_version),
  foreign key(owner_id,scope_id,object_type,object_id,object_version) references teloa_business_object_snapshots(owner_id,scope_id,object_type,object_id,object_version)
 );
 create or replace function teloa_reject_record_source_mutation() returns trigger language plpgsql as $$ begin
 ${teamPurgeBusinessTables.filter(item=>item.immutable&&/^teloa_business_(?:record|change)_/.test(item.table)).map(item=>`if TG_TABLE_NAME='${item.table}' then ${artifactPurgeDeleteAdmission(item.keys)} end if;`).join('\n ')}
 raise exception 'record sources are immutable';
 end $$;
 drop trigger if exists teloa_business_record_source_snapshots_immutable on teloa_business_record_source_snapshots;
 create trigger teloa_business_record_source_snapshots_immutable before update or delete on teloa_business_record_source_snapshots for each row execute function teloa_reject_record_source_mutation();
 drop trigger if exists teloa_business_record_input_sources_immutable on teloa_business_record_input_sources;
 create trigger teloa_business_record_input_sources_immutable before update or delete on teloa_business_record_input_sources for each row execute function teloa_reject_record_source_mutation();
 create or replace function teloa_preserve_record_source_visibility() returns trigger language plpgsql as $$ begin
  if old.source_restricted and not new.source_restricted then raise exception 'record sources cannot become public'; end if;return new;
 end $$;
 drop trigger if exists teloa_business_record_source_visibility on teloa_business_object_snapshots;
 create trigger teloa_business_record_source_visibility before update of source_restricted on teloa_business_object_snapshots for each row execute function teloa_preserve_record_source_visibility();
`);await initializeBusinessRecordInputBackfills(pool)}
export async function readBusinessRecordSources(db:PoolClient,owner:string,ref:BusinessObjectReference):Promise<ArtifactProvenance>{
 const row=(await businessRecordInputOrigins(db,owner,[ref])).get(recordInputKey(ref))
 if(!row||row.snapshot_hash!==ref.snapshotHash)throw corrupt()
 return inheritBusinessRecordInputBackfill(db,owner,row,empty())
}
export async function saveBusinessRecordSources(db:PoolClient,owner:string,ref:BusinessObjectReference,source:ArtifactProvenance){
 const provenance=readDerivedSourceProvenance(source)
 if(businessRecordSourcesRestricted(provenance))await db.query('insert into teloa_business_record_source_snapshots values($1,$2,$3,$4,$5,$6)',[owner,ref.scope,ref.type,ref.id,ref.version,JSON.stringify(provenance)])
 await recordBusinessRecordInputCapture(db,owner,ref)
}
export function mergeBusinessRecordSources(sources:ArtifactProvenance[]):ArtifactProvenance{
 return readDerivedSourceProvenance({projects:[...new Map(sources.flatMap(s=>s.projects).map(s=>[JSON.stringify(s),s])).values()],parents:[...new Map(sources.flatMap(s=>s.parents).map(s=>[s.artifactId+':'+s.version,s])).values()],resources:uniqueDerivedResources(sources.flatMap(s=>s.resources??[]))})
}
export async function captureBusinessRecordInputs(db:Pick<PoolClient,'query'>,owner:string,sessionId?:string,before?:Date,history?:MemoryInputHistory,excludeChange?:ChangeInputExclusion,ancestors:readonly string[]=[]):Promise<ArtifactProvenance>{
 if(!sessionId)return empty()
 const hasRuns=(await db.query("select to_regclass('teloa_task_runs') as present")).rows[0]?.present
 const run=hasRuns?(await db.query('select task_id,task_version from teloa_task_runs where owner_id=$1 and session_id=$2 and ($3::timestamptz is null or created_at<=$3) order by created_at desc,id desc limit 1',[owner,ancestors.at(-1)??sessionId,before??null])).rows[0]:undefined
 const source=run?{kind:'task' as const,id:run.task_id,version:run.task_version+' · 工作'}:{kind:'session' as const,id:sessionId,version:'会话'}
 return captureWorkSourceProvenance(db,owner,source,[sessionId,...ancestors],before,history,excludeChange)
}
/** 仅用于无法保存并执行固定来源权限的写入目标。会话由宿主解析。 */
export async function assertUnrestrictedWorkOutput(db:Pick<PoolClient,'query'>,owner:string,sessionId:string,ancestors:readonly string[]=[]):Promise<void>{
 const source=await captureBusinessRecordInputs(db,owner,sessionId,undefined,undefined,undefined,ancestors)
 if(businessRecordSourcesRestricted(source))throw restrictedWorkOutput()
}
/** 记录或草稿已进入旧上下文，即使后续没有成果标记，也必须在模型发送前重新准入。 */
export async function authorizeBusinessRecordInputHistory(pool:Pool,db:PoolClient,owner:string,sessionId:string):Promise<number>{
 const tables=new Set((await db.query('select name from unnest($1::text[]) name where to_regclass(name) is not null',[[ 'teloa_business_record_input_sources','teloa_business_change_input_sources' ]])).rows.map(row=>row.name))
 const service=new BusinessRecordSourceService(pool,()=>new Date().toISOString()),authorized=new Map<string,WorkError|null>(),history:MemoryInputHistory={active:new Set(),sources:new Map()}
 let count=0
 if(tables.has('teloa_business_record_input_sources')){
  const inputs=(await db.query('select * from teloa_business_record_input_sources where owner_id=$1 and session_id=$2 limit 4097',[owner,sessionId])).rows
  if(inputs.length>4096)throw new WorkError('teloa/source-unavailable','会话记录输入超过本次可核验范围。')
  const ref=(row:any)=>({scope:row.scope_id,type:row.object_type,id:row.object_id,version:row.object_version}),origins=await businessRecordInputOrigins(db,owner,inputs.map(ref))
  for(const input of inputs){
   const row=origins.get(recordInputKey(ref(input)));if(!row)throw corrupt()
   const source=await inheritBusinessRecordInputBackfill(db,owner,row,readDerivedSourceProvenance(input.provenance),history,input.created_at)
   if(businessRecordSourcesRestricted(source)){await service.authorizeInput(db,{ownerId:owner,scopeIds:[row.scope_id],sessionId},{...ref(row),snapshotHash:row.snapshot_hash},source,authorized);count++}
  }
 }
 for(const input of await readBusinessChangeInputs(db,owner,[sessionId],undefined,history))if(businessRecordSourcesRestricted(input.provenance)){
  await service.authorize(db,{ownerId:owner,scopeIds:[input.scope],sessionId},{kind:'business-change',scope:input.scope,id:input.id},input.provenance);count++
 }
 return count
}
export class BusinessRecordSourceService{
 private readonly pool:Pool
 private readonly now:()=>string
 constructor(pool:Pool,now:()=>string){this.pool=pool;this.now=now}
 async project(db:PoolClient,actor:BusinessRecordSourceActor):Promise<string|null|undefined>{
  if(!actor.sessionId)return undefined
  if(!(await db.query("select to_regclass('teloa_project_conversation_memberships') as present")).rows[0]?.present)return null
  const sessions=[actor.sessionId,...actor.ancestorSessionIds??[]]
  return (await db.query('select project_id from teloa_project_conversation_memberships where owner_id=$1 and session_id=any($2::text[]) order by array_position($2::text[],session_id) limit 1',[actor.ownerId,sessions])).rows[0]?.project_id??null
 }
 async capture(db:PoolClient,actor:BusinessRecordSourceActor,_scope:string,sessionId?:string,before?:Date):Promise<ArtifactProvenance>{
  // 子 Agent 使用自己的来源账本，同时保留沿已核验父链传入的资料限制。
  return captureBusinessRecordInputs(db,actor.ownerId,sessionId,before,undefined,undefined,actor.ancestorSessionIds)
 }
 async authorize(db:PoolClient,actor:BusinessRecordSourceActor,reference:BusinessRecordSourceAdmission['reference'],source:ArtifactProvenance):Promise<void>{
  const provenance=await this.resolveAccess(db,actor.ownerId,source)
  const {projects,publications,resources}=provenance
  if(!projects.length&&!publications?.length&&!resources?.length)return
  const authority=authorities.get(this.pool)?.get(actor.ownerId)
  if(!authority)throw new WorkError('teloa/dependency-unavailable','业务记录的项目来源校验尚未就绪。')
  await authority(db,actor.ownerId,{...(actor.sessionId?{sessionId:actor.sessionId}:{}),reference,projects,...(resources?.length?{resources}:{}),...(publications?.length?{publications}:{})})
 }
 async resolve(db:PoolClient,owner:string,source:ArtifactProvenance):Promise<ArtifactProvenance>{
  const {projects,parents,resources}=await this.resolveAccess(db,owner,source)
  return {projects,parents,...(resources?.length?{resources}:{})}
 }
 private async resolveAccess(db:PoolClient,owner:string,source:ArtifactProvenance):Promise<ArtifactProvenance&{publications?:ArtifactPublishedSource[]}>{
  const cache:NonNullable<Parameters<typeof assertArtifactAvailable>[4]>={heads:new Map(),provenance:new Map()}
  const projects=[...source.projects],publications:ArtifactPublishedSource[]=[],resources=[...source.resources??[]]
  for(const parent of source.parents){const allowed=await assertArtifactAvailable(db,owner,parent.artifactId,parent.version,cache);projects.push(...allowed.projects);publications.push(...allowed.publications??[]);resources.push(...allowed.resources??[])}
  return {...readDerivedSourceProvenance({parents:source.parents,projects:[...new Map(projects.map(p=>[JSON.stringify(p),p])).values()],resources:uniqueDerivedResources(resources)}),...(publications.length?{publications:[...new Map(publications.map(p=>[p.artifactId,p])).values()]}:{})}
 }
 async consume(db:PoolClient,actor:BusinessRecordSourceActor,reference:BusinessObjectReference,authorized?:Map<string,WorkError|null>):Promise<ArtifactProvenance>{
  let source:ArtifactProvenance
  try{source=await readBusinessRecordSources(db,actor.ownerId,reference)}catch(error){if(!actor.sessionId&&error instanceof WorkError&&error.code==='teloa/source-unavailable')return empty();throw error}
  // 没有会话的宿主本人查看保留历史能力；模型入口必须提供服务端解析的真实会话。
  if(!actor.sessionId||!businessRecordSourcesRestricted(source))return source
  await this.authorizeInput(db,actor,reference,source,authorized)
  await this.bindInputs(db,actor,[{reference,source}])
  return source
 }
 async authorizeInput(db:PoolClient,actor:BusinessRecordSourceActor,reference:BusinessRecordSourceAdmission['reference'],source:ArtifactProvenance,authorized?:Map<string,WorkError|null>){
  const key=JSON.stringify(source)
  if(authorized?.has(key)){const denied=authorized.get(key);if(denied)throw denied;return}
  try{await this.authorize(db,actor,reference,source);authorized?.set(key,null)}
  catch(error){if(error instanceof WorkError&&['teloa/forbidden','teloa/source-unavailable'].includes(error.code))authorized?.set(key,error);throw error}
 }
 async bindInputs(db:PoolClient,actor:BusinessRecordSourceActor,inputs:Array<{reference:BusinessObjectReference;source:ArtifactProvenance}>){
  if(!actor.sessionId||!inputs.length)return
  await db.query(`insert into teloa_business_record_input_sources
   select $1,$2,x.scope,x.type,x.id,x.version,x.provenance,$4::timestamptz from jsonb_to_recordset($3::jsonb) as x(scope text,type text,id text,version integer,provenance jsonb)
   on conflict do nothing`,[actor.ownerId,actor.sessionId,JSON.stringify(inputs.map(({reference,source})=>({...reference,provenance:source}))),this.now()])
 }
}
