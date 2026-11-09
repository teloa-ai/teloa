import type {Pool,PoolClient} from 'pg'
import {WorkError,type BusinessObjectReference,type SavedArtifactSource,type ArtifactPublishedSource} from '@teloa/contract'
import {captureWorkSourceProvenance,readDerivedSourceProvenance,type ArtifactProvenance,type ArtifactProjectSource} from './artifact-provenance.ts'
import {assertArtifactAvailable} from './artifact-availability.ts'
import {uniqueDerivedResources,type DerivedResourceSource} from './derived-resource-sources.ts'

export type BusinessRecordSourceActor={ownerId:string;scopeIds:string[];sessionId?:string}
export type BusinessRecordSourceAdmission={sessionId?:string;reference:BusinessObjectReference|{kind:'business-change';scope:string;id:string};projects:ArtifactProjectSource[];publications?:ArtifactPublishedSource[];resources?:DerivedResourceSource[]}
type Authority=(db:PoolClient,owner:string,input:BusinessRecordSourceAdmission)=>Promise<void>
const authorities=new WeakMap<Pool,Map<string,Authority>>()
const corrupt=()=>new WorkError('teloa/storage-corrupt','业务记录的固定来源信息不完整，不能继续使用。')
const empty=():ArtifactProvenance=>({projects:[],parents:[]})
export const businessRecordSourcesRestricted=(source:ArtifactProvenance)=>source.projects.length>0||source.parents.length>0||!!source.resources?.length
export function registerBusinessRecordSourceAuthority(pool:Pool,owner:string,authority:Authority){
 if(!authorities.has(pool))authorities.set(pool,new Map())
 authorities.get(pool)!.set(owner,authority)
 return()=>{if(authorities.get(pool)?.get(owner)===authority)authorities.get(pool)?.delete(owner)}
}
/** 来源与固定记录版本同事务写入；输入绑定钉住原版本，普通复制不能变成发布。 */
export async function initializeBusinessRecordProvenance(pool:Pool){await pool.query(`
 alter table teloa_business_object_snapshots add column if not exists source_restricted boolean not null default false;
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
 create or replace function teloa_reject_record_source_mutation() returns trigger language plpgsql as $$ begin raise exception 'record sources are immutable'; end $$;
 drop trigger if exists teloa_business_record_source_snapshots_immutable on teloa_business_record_source_snapshots;
 create trigger teloa_business_record_source_snapshots_immutable before update or delete on teloa_business_record_source_snapshots for each row execute function teloa_reject_record_source_mutation();
 drop trigger if exists teloa_business_record_input_sources_immutable on teloa_business_record_input_sources;
 create trigger teloa_business_record_input_sources_immutable before update or delete on teloa_business_record_input_sources for each row execute function teloa_reject_record_source_mutation();
 create or replace function teloa_preserve_record_source_visibility() returns trigger language plpgsql as $$ begin
  if old.source_restricted and not new.source_restricted then raise exception 'record sources cannot become public'; end if;return new;
 end $$;
 drop trigger if exists teloa_business_record_source_visibility on teloa_business_object_snapshots;
 create trigger teloa_business_record_source_visibility before update of source_restricted on teloa_business_object_snapshots for each row execute function teloa_preserve_record_source_visibility();
`)}
export async function readBusinessRecordSources(db:PoolClient,owner:string,ref:BusinessObjectReference):Promise<ArtifactProvenance>{
 const row=(await db.query(`select s.snapshot_hash,s.source_restricted,p.provenance from teloa_business_object_snapshots s
 left join teloa_business_record_source_snapshots p using(owner_id,scope_id,object_type,object_id,object_version)
 where s.owner_id=$1 and s.scope_id=$2 and s.object_type=$3 and s.object_id=$4 and s.object_version=$5`,[owner,ref.scope,ref.type,ref.id,ref.version])).rows[0]
 if(!row||row.snapshot_hash!==ref.snapshotHash)throw corrupt()
 if(row.provenance==null){if(row.source_restricted)throw corrupt();return empty()}
 const provenance=readDerivedSourceProvenance(row.provenance)
 if(row.source_restricted!==businessRecordSourcesRestricted(provenance))throw corrupt()
 return provenance
}
export async function saveBusinessRecordSources(db:PoolClient,owner:string,ref:BusinessObjectReference,source:ArtifactProvenance){
 const provenance=readDerivedSourceProvenance(source)
 if(!businessRecordSourcesRestricted(provenance))return
 await db.query('insert into teloa_business_record_source_snapshots values($1,$2,$3,$4,$5,$6)',[owner,ref.scope,ref.type,ref.id,ref.version,JSON.stringify(provenance)])
}
export function mergeBusinessRecordSources(sources:ArtifactProvenance[]):ArtifactProvenance{
 return readDerivedSourceProvenance({projects:[...new Map(sources.flatMap(s=>s.projects).map(s=>[JSON.stringify(s),s])).values()],parents:[...new Map(sources.flatMap(s=>s.parents).map(s=>[s.artifactId+':'+s.version,s])).values()],resources:uniqueDerivedResources(sources.flatMap(s=>s.resources??[]))})
}
/** 旧批次按当时的指令时间回溯；后来才读取的资料不能追溯污染旧记录。 */
export async function migrateBusinessRecordSources(pool:Pool){
 const db=await pool.connect()
 try{
  await db.query('begin')
  await db.query("select pg_advisory_xact_lock(hashtextextended('teloa/business-record-source-migration/v1',0))")
  await db.query('create table if not exists teloa_business_record_source_migrations(version integer primary key,completed_at timestamptz not null)')
  if((await db.query('select 1 from teloa_business_record_source_migrations where version=1')).rowCount){await db.query('commit');return}
  const sources=new BusinessRecordSourceService(pool,()=>new Date().toISOString())
  await db.query(`declare teloa_record_source_history no scroll cursor for
   with origins as materialized(select owner_id,unnest(child_request_ids) child_id,source,created_at from teloa_business_record_batches where source is not null)
   select s.*,o.source,o.created_at as instruction_at,p.provenance from teloa_business_object_snapshots s
   join teloa_business_record_heads h using(owner_id,scope_id,object_type,object_id)
   left join teloa_business_record_receipts r on r.owner_id=s.owner_id and r.scope_id=s.scope_id and r.result_reference->>'type'=s.object_type
    and r.result_reference->>'id'=s.object_id and r.result_reference->>'version'=s.object_version::text
   left join origins o on o.owner_id=r.owner_id and o.child_id=r.request_id
   left join teloa_business_record_source_snapshots p on p.owner_id=s.owner_id and p.scope_id=s.scope_id and p.object_type=s.object_type and p.object_id=s.object_id and p.object_version=s.object_version
   order by s.owner_id,s.scope_id,s.object_type,s.object_id,s.object_version`)
  let previousKey='',previous=empty()
  for(;;){
   const rows=(await db.query('fetch forward 200 from teloa_record_source_history')).rows
   if(!rows.length)break
   for(const row of rows){
    const key=JSON.stringify([row.owner_id,row.scope_id,row.object_type,row.object_id])
    if(key!==previousKey){previousKey=key;previous=empty()}
    if(row.provenance!=null){previous=readDerivedSourceProvenance(row.provenance);if(row.source_restricted!==businessRecordSourcesRestricted(previous))throw corrupt();continue}
    if(row.source_restricted)throw corrupt()
    let captured=empty()
    if(row.source!=null){
     if(typeof row.source.sessionId!=='string'||!row.source.sessionId.trim()||!(row.instruction_at instanceof Date))throw corrupt()
     captured=await sources.capture(db,{ownerId:row.owner_id,scopeIds:[row.scope_id]},row.scope_id,row.source.sessionId,row.instruction_at)
    }
    previous=mergeBusinessRecordSources([previous,captured])
    if(!businessRecordSourcesRestricted(previous))continue
    const ref={scope:row.scope_id,type:row.object_type,id:row.object_id,version:row.object_version,snapshotHash:row.snapshot_hash}
    await db.query('update teloa_business_object_snapshots set source_restricted=true where owner_id=$1 and scope_id=$2 and object_type=$3 and object_id=$4 and object_version=$5',[row.owner_id,ref.scope,ref.type,ref.id,ref.version])
    await saveBusinessRecordSources(db,row.owner_id,ref,previous)
   }
  }
  await db.query('close teloa_record_source_history')
  await db.query(`insert into teloa_business_data_changes(owner_id,scope_id,revision)
   select distinct owner_id,scope_id,1 from teloa_business_object_snapshots where source_restricted
   on conflict(owner_id,scope_id) do update set revision=teloa_business_data_changes.revision+1`)
  await db.query('insert into teloa_business_record_source_migrations values(1,now())')
  await db.query('commit')
 }catch(error){await db.query('rollback');throw error}finally{db.release()}
}
export class BusinessRecordSourceService{
 private readonly pool:Pool
 private readonly now:()=>string
 constructor(pool:Pool,now:()=>string){this.pool=pool;this.now=now}
 async project(db:PoolClient,actor:BusinessRecordSourceActor):Promise<string|null|undefined>{
  if(!actor.sessionId)return undefined
  if(!(await db.query("select to_regclass('teloa_project_conversation_memberships') as present")).rows[0]?.present)return null
  return (await db.query('select project_id from teloa_project_conversation_memberships where owner_id=$1 and session_id=$2',[actor.ownerId,actor.sessionId])).rows[0]?.project_id??null
 }
 async capture(db:PoolClient,actor:BusinessRecordSourceActor,scope:string,sessionId?:string,before?:Date):Promise<ArtifactProvenance>{
  if(!sessionId)return empty()
  const hasRuns=(await db.query("select to_regclass('teloa_task_runs') as present")).rows[0]?.present
  const run=hasRuns?(await db.query('select task_id,task_version from teloa_task_runs where owner_id=$1 and session_id=$2 and ($3::timestamptz is null or created_at<=$3) order by created_at desc,id desc limit 1',[actor.ownerId,sessionId,before??null])).rows[0]:undefined
  const source:SavedArtifactSource=run?{kind:'task',id:run.task_id,scope,title:'业务记录来源',version:run.task_version+' · 工作'}:{kind:'session',id:sessionId,scope,title:'业务记录来源',version:'会话'}
  return captureWorkSourceProvenance(db,actor.ownerId,source,[sessionId],before)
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
  const source=await readBusinessRecordSources(db,actor.ownerId,reference)
  // 没有会话的宿主本人查看保留历史能力；模型入口必须提供服务端解析的真实会话。
  if(!actor.sessionId||!businessRecordSourcesRestricted(source))return source
  await this.authorizeInput(db,actor,reference,source,authorized)
  await this.bindInputs(db,actor,[{reference,source}])
  return source
 }
 async authorizeInput(db:PoolClient,actor:BusinessRecordSourceActor,reference:BusinessObjectReference,source:ArtifactProvenance,authorized?:Map<string,WorkError|null>){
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
