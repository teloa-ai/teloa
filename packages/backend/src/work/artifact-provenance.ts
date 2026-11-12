import type {Pool,PoolClient} from 'pg'
import {initializeTeamPurgeDatabaseAdmission,artifactPurgeDeleteAdmission} from './team-purge-database-admission.ts'
import {WorkError,artifactInput,savedArtifactSource,projectRuntimeUuid,projectRuntimeSession,projectRuntimeVersion,readProjectContextUseSource,isResourceSpec,resourceVersion,type SavedArtifactSource,type ProjectContextUseSource,type ArtifactPublishedSource} from '@teloa/contract'
import type {ProjectKnowledgePin} from './project-knowledge.ts'
import {readArtifactPublicationSource} from './artifact-publication-storage.ts'
import {artifactSnapshotCoverage} from './artifact-snapshot-sources.ts'
import {artifactContent} from '@teloa/contract'
import {initializeDerivedResourceSources,readDerivedResourceInputs,uniqueDerivedResources,type DerivedResourceSource} from './derived-resource-sources.ts'
import {mergeRoleMemoryKnowledgeSource} from './role-memory-knowledge-sources.ts'
import {initializeArtifactInputBackfills,migrateArtifactInputBackfills,recordArtifactInputCapture,readArtifactInputBackfill,artifactInputGeneration} from './artifact-input-backfill.ts'
import {inheritRoleMemoryInputBackfill,roleMemoryInputGeneration,type MemoryInputHistory} from './role-memory-input-backfill.ts'
import {businessRecordInputOrigins,recordInputKey,inheritBusinessRecordInputBackfill} from './business-record-input-backfill.ts'
import {readBusinessChangeInputs,type ChangeInputExclusion} from './business-change-sources.ts'

type Db=Pick<PoolClient,'query'>
type WorkSource=Pick<SavedArtifactSource,'kind'|'id'|'version'>
export type ArtifactSourceReference={artifactId:string;version:number}
export type ArtifactProjectSource={projectId:string;sessionId:string|null;generation:number|null;manifestIds:string[];sources:ProjectContextUseSource[];resources:ProjectKnowledgePin[]}
export type ArtifactProvenance={projects:ArtifactProjectSource[];parents:ArtifactSourceReference[];resources?:DerivedResourceSource[]}
export type ArtifactSourceAdmission={sessionId?:string;materialProjectId?:string;reference:ArtifactSourceReference|{kind:'resource-input';sessionId:string};projects:ArtifactProjectSource[];publications?:ArtifactPublishedSource[];resources?:DerivedResourceSource[]}
type Authorize=(db:PoolClient,owner:string,input:ArtifactSourceAdmission)=>Promise<void>
const authorities=new WeakMap<Pool,Map<string,Authorize>>()
const corrupt=()=>new WorkError('teloa/storage-corrupt','成果的固定来源记录不完整，已停止新的引用。')
const limit=()=>new WorkError('teloa/conflict','成果来源过多，请缩小本次成果范围。')
const key=(ref:ArtifactSourceReference)=>ref.artifactId+':'+ref.version
export function registerArtifactSourceAuthority(pool:Pool,owner:string,authorize:Authorize){
 if(!authorities.has(pool))authorities.set(pool,new Map())
 authorities.get(pool)!.set(owner,authorize)
 return()=>{if(authorities.get(pool)?.get(owner)===authorize)authorities.get(pool)?.delete(owner)}
}
export async function authorizeArtifactProjectSources(pool:Pool,db:PoolClient,owner:string,input:ArtifactSourceAdmission){
 if(!input.projects.length&&!input.publications?.length&&!input.resources?.length)return
 const authorize=authorities.get(pool)?.get(owner)
 if(!authorize)throw new WorkError('teloa/dependency-unavailable','项目成果来源校验尚未就绪，不能将其用于新的工作。')
 await authorize(db,owner,input)
}
export async function initializeArtifactProvenance(pool:Pool){await initializeTeamPurgeDatabaseAdmission(pool);await pool.query(`
 create table if not exists teloa_artifact_source_snapshots(
  owner_id text not null,artifact_id uuid not null,number integer not null,provenance jsonb not null,
  primary key(owner_id,artifact_id,number),foreign key(owner_id,artifact_id,number) references teloa_artifact_versions(owner_id,artifact_id,number)
 );
 create table if not exists teloa_artifact_input_versions(
  owner_id text not null,session_id text not null,artifact_id uuid not null,version integer not null,created_at timestamptz not null,
  primary key(owner_id,session_id,artifact_id,version),foreign key(owner_id,artifact_id,version) references teloa_artifact_versions(owner_id,artifact_id,number)
 );
 create index if not exists teloa_artifact_source_lookup on teloa_artifact_versions(owner_id,(source->>'kind'),(source->>'id'),(source->>'scope'),(source->>'version'),created_at);
 create index if not exists teloa_artifact_file_origins on teloa_artifact_files(owner_id,snapshot_id,artifact_id,number);
 create index if not exists teloa_artifact_message_origins on teloa_artifact_messages(owner_id,snapshot_id,artifact_id,number);
 create or replace function teloa_reject_artifact_source_mutation() returns trigger language plpgsql as $$ begin
 ${artifactPurgeDeleteAdmission(['owner_id','artifact_id','number'])}
 raise exception 'artifact sources are immutable'; end $$;
 drop trigger if exists teloa_artifact_source_snapshots_immutable on teloa_artifact_source_snapshots;
 create trigger teloa_artifact_source_snapshots_immutable before update or delete on teloa_artifact_source_snapshots for each row execute function teloa_reject_artifact_source_mutation();
`);await initializeDerivedResourceSources(pool);await initializeArtifactInputBackfills(pool);await migrateArtifactInputBackfills(pool)}
export function readDerivedSourceProvenance(value:unknown):ArtifactProvenance{
 try{
  const row=artifactInput(value,['projects','parents','resources'])
  if(!Array.isArray(row.projects)||!Array.isArray(row.parents)||row.projects.length>1024||row.parents.length>4096)throw corrupt()
  const parents=row.parents.map(value=>{const ref=artifactInput(value,['artifactId','version']);return {artifactId:projectRuntimeUuid(ref.artifactId),version:projectRuntimeVersion(ref.version,1)}})
  const projects=row.projects.map(value=>{
   const item=artifactInput(value,['projectId','sessionId','generation','manifestIds','sources','resources'])
   if(!Array.isArray(item.manifestIds)||!Array.isArray(item.sources)||!Array.isArray(item.resources)||item.manifestIds.length>4096||item.sources.length>4096||item.resources.length>1024)throw corrupt()
   if((item.sessionId===null)!==(item.generation===null))throw corrupt()
   const resources=item.resources.map(value=>{
    const pin=artifactInput(value,['project_resource_id','resource']),resource=artifactInput(pin.resource,['id','version','title','scopeIds','sourceId','sourceVersion'])
    if(!resourceVersion(resource.version)||!isResourceSpec({title:resource.title,scopeIds:resource.scopeIds,sourceId:resource.sourceId,sourceVersion:resource.sourceVersion}))throw corrupt()
    return {project_resource_id:projectRuntimeUuid(pin.project_resource_id),resource:{id:projectRuntimeUuid(resource.id),version:resource.version,title:resource.title as string,scopeIds:resource.scopeIds as string[],sourceId:resource.sourceId as string,sourceVersion:resource.sourceVersion as string}}
   })
   return {projectId:projectRuntimeUuid(item.projectId),sessionId:item.sessionId===null?null:projectRuntimeSession(item.sessionId),generation:item.generation===null?null:projectRuntimeVersion(item.generation,1),manifestIds:item.manifestIds.map(projectRuntimeUuid),sources:item.sources.map(readProjectContextUseSource),resources}
  })
  if(row.resources!==undefined&&(!Array.isArray(row.resources)||row.resources.length>4096))throw corrupt()
  const resources=uniqueDerivedResources((row.resources??[]) as DerivedResourceSource[])
  return {projects,parents,...(resources.length?{resources}:{})}
 }catch{throw corrupt()}
}
const read=readDerivedSourceProvenance
async function tables(db:Db){return new Set((await db.query('select name from unnest($1::text[]) name where to_regclass(name) is not null',[[
 'teloa_task_runs','teloa_artifact_revision_producers','teloa_project_context_uses','teloa_project_knowledge_reads','teloa_project_work_contexts','teloa_role_memories','teloa_role_memory_input_sources','teloa_role_memory_source_snapshots','teloa_role_memory_input_backfills','teloa_role_memory_knowledge_sources','teloa_knowledge_versions','teloa_business_record_input_sources','teloa_business_change_input_sources','teloa_artifact_input_versions',
 ]])).rows.map(row=>row.name as string))}
/** 旧的无版本绑定只回到首次登记时已存在的版本，不随后来成果修订漂移。 */
export async function artifactSessionInputs(db:Db,owner:string,sessions:readonly string[],before?:Date):Promise<ArtifactSourceReference[]>{
 return (await artifactSessionInputBindings(db,owner,sessions,before)).map(({artifactId,version})=>({artifactId,version}))
}
export async function artifactSessionInputBindings(db:Db,owner:string,sessions:readonly string[],before?:Date):Promise<Array<ArtifactSourceReference&{sessionId:string}>>{
 if(!sessions.length)return []
 const rows=(await db.query(`select v.session_id,v.artifact_id,v.version from teloa_artifact_input_versions v
  where v.owner_id=$1 and v.session_id=any($2::text[]) and ($3::timestamptz is null or v.created_at<=$3)
  union select legacy.session_id,legacy.artifact_id,fixed.number from teloa_artifact_input_sources legacy
  left join lateral(select number from teloa_artifact_versions v where v.owner_id=legacy.owner_id and v.artifact_id=legacy.artifact_id and v.created_at<=legacy.created_at order by number desc limit 1) fixed on true
  where legacy.owner_id=$1 and legacy.session_id=any($2::text[]) and ($3::timestamptz is null or legacy.created_at<=$3)
  and not exists(select 1 from teloa_artifact_input_versions exact where exact.owner_id=legacy.owner_id and exact.session_id=legacy.session_id and exact.artifact_id=legacy.artifact_id and ($3::timestamptz is null or exact.created_at<=$3)) limit 4097`,[owner,sessions,before??null])).rows
 if(rows.length>4096)throw limit()
 return rows.map(row=>{if(!Number.isSafeInteger(row.version)||row.version<1)throw corrupt();return {sessionId:row.session_id as string,artifactId:row.artifact_id as string,version:row.version as number}})
}
/** 不接收模型自报来源。sessions 来自正式成果解析器，补充来源仅沿实际 Run 和固定快照。 */
export async function captureArtifactProvenance(db:Db,owner:string,reference:ArtifactSourceReference,source:SavedArtifactSource,sessions:readonly string[],before?:Date):Promise<ArtifactProvenance>{
 return captureSourceProvenance(db,owner,source,sessions,before,undefined,undefined,{reference,scope:source.scope,objectType:source.objectType})
}
/** 工作写入其他目标前读取相同的来源链，不创建虚构成果或把普通保存当作发布。 */
export async function captureWorkSourceProvenance<T extends WorkSource>(db:Db,owner:string,source:T,sessions:readonly string[],before?:Date,history?:MemoryInputHistory,excludeChange?:ChangeInputExclusion):Promise<ArtifactProvenance>{
 return captureSourceProvenance(db,owner,source,sessions,before,history,excludeChange)
}
async function captureSourceProvenance(db:Db,owner:string,source:WorkSource,sessions:readonly string[],before?:Date,history:MemoryInputHistory={active:new Set(),sources:new Map()},excludeChange?:ChangeInputExclusion,artifact?:{reference:ArtifactSourceReference;scope:string;objectType:string|undefined}):Promise<ArtifactProvenance>{
 const reference=artifact?.reference
 const present=await tables(db),sessionIds=new Set(sessions),projects=new Map<string,ArtifactProjectSource>(),parents=new Map<string,ArtifactSourceReference>(),resources:DerivedResourceSource[]=[]
 const parent=(ref:ArtifactSourceReference)=>{if(reference&&ref.artifactId===reference.artifactId&&ref.version>=reference.version)return;parents.set(key(ref),ref)}
 if(source.kind==='session')sessionIds.add(source.id)
 if(present.has('teloa_task_runs')&&(source.kind==='task'||source.kind==='run')){
  const state=/^([1-9][0-9]*) · /.exec(source.version)
  const rows=(await db.query(`select session_id from teloa_task_runs where owner_id=$1 and ${source.kind==='task'?'task_id':'id'}::text=$2 and ($3::timestamptz is null or created_at<=$3) and ($4::integer is null or task_version<=$4)`,[owner,source.id,before??null,source.kind==='task'&&state?Number(state[1]):null])).rows
  for(const row of rows)sessionIds.add(row.session_id)
 }
 if(reference&&present.has('teloa_artifact_revision_producers')&&present.has('teloa_task_runs'))for(const row of (await db.query(`select r.session_id from teloa_artifact_revision_producers p join teloa_task_runs r on r.owner_id=p.owner_id and r.id=p.run_id where p.owner_id=$1 and p.artifact_id=$2 and p.number=$3`,[owner,reference.artifactId,reference.version])).rows)sessionIds.add(row.session_id)
 const include=(projectId:string,sessionId:string|null,generation:number|null)=>{
  const id=JSON.stringify([projectId,sessionId,generation]);let group=projects.get(id)
  if(!group){group={projectId,sessionId,generation,manifestIds:[],sources:[],resources:[]};projects.set(id,group)}return group
 }
 if(present.has('teloa_project_context_uses')&&sessionIds.size){
  const rows=(await db.query(`select id,project_id,session_id,generation,sources from teloa_project_context_uses
   where owner_id=$1 and session_id=any($2::text[]) and project_id is not null and stage='dispatched'
    and request_key<>'context-check' and request_key not like 'project-memory:%' and ($3::timestamptz is null or created_at<=$3)
   order by created_at,id limit 4097`,[owner,[...sessionIds],before??null])).rows
  if(rows.length>4096)throw limit()
  for(const row of rows){
   if(!Array.isArray(row.sources))throw corrupt()
   const group=include(row.project_id,row.session_id,row.generation);group.manifestIds.push(row.id)
   const used=row.sources.map(readProjectContextUseSource).filter((value:ProjectContextUseSource)=>value.kind!=='artifact'||!before||Date.parse(value.usedAt!)<=before.valueOf())
   for(const value of used)if(value.kind==='artifact')parent({artifactId:value.id,version:value.version})
   group.sources=[...new Map([...group.sources,...used].map(s=>[JSON.stringify([s.kind,s.id,s.version,s.hash]),s])).values()]
  }
 }
 if(present.has('teloa_project_work_contexts')&&source.kind==='task')for(const row of (await db.query('select project_id from teloa_project_work_contexts where owner_id=$1 and task_id::text=$2 and ($3::timestamptz is null or created_at<=$3)',[owner,source.id,before??null])).rows){if(![...projects.values()].some(p=>p.projectId===row.project_id))include(row.project_id,null,null)}
 if(present.has('teloa_project_knowledge_reads'))for(const group of projects.values())if(group.sessionId){
  const pins=(await db.query('select project_resource_id,resource from teloa_project_knowledge_reads where owner_id=$1 and session_id=$2 and generation=$3 and project_id=$4 and ($5::timestamptz is null or created_at<=$5)',[owner,group.sessionId,group.generation,group.projectId,before??null])).rows as ProjectKnowledgePin[]
  group.resources=pins.filter(pin=>group.sources.some(s=>s.kind==='resource'&&s.id===pin.resource.id&&s.version===pin.resource.version&&s.hash===pin.resource.sourceVersion))
 }
 // 来源正文中的员工经验若来自成果，继承该固定成果，不能通过摘要消除限制。
 if(present.has('teloa_role_memories')){
  const ids=[...new Set([...projects.values()].flatMap(p=>p.sources.filter(s=>s.kind==='role').map(s=>s.id)))]
  if(ids.length)for(const row of (await db.query('select source_snapshot from teloa_role_memories where owner_id=$1 and id=any($2::uuid[])',[owner,ids])).rows){const ref=row.source_snapshot?.source;if(ref?.kind==='artifact')parent({artifactId:projectRuntimeUuid(ref.id),version:projectRuntimeVersion(ref.version,1)})}
 }
 if(present.has('teloa_artifact_input_versions'))for(const ref of await artifactSessionInputs(db,owner,[...sessionIds],before))parent(ref)
 // 记录被用于后续摘要或成果时，继承读取当时固定的来源，不随记录后来修改漂移。
 for(const table of ['teloa_business_record_input_sources','teloa_role_memory_input_sources'])if(present.has(table)&&sessionIds.size){
  const memory=table==='teloa_role_memory_input_sources',record=table==='teloa_business_record_input_sources'
  // 旧输入账本保持不可变。仅按原候选已有的知识版本补充元数据，不查询正文或采用最新知识头。
  const recorded=present.has('teloa_role_memory_knowledge_sources'),versions=present.has('teloa_knowledge_versions'),snapshots=present.has('teloa_role_memory_source_snapshots'),backfills=present.has('teloa_role_memory_input_backfills')
  const retained=versions?`case when v.knowledge_id is not null then jsonb_build_object('kind','knowledge','id',v.knowledge_id,'version',v.number,'sourceId','knowledge_'||v.knowledge_id,'sourceVersion',v.content_hash,'title',m.source_snapshot->>'title','scopeIds',m.source_snapshot->'scopeIds') end`:'null::jsonb'
  const inputs=(await db.query(memory?`select i.provenance,i.created_at input_at,i.content_hash input_hash,mv.content_hash version_hash,mv.created_at content_at,m.id memory_id,m.source_recorded,m.proposed_by,m.role_id,m.role_version,m.candidate_at,m.source_snapshot,${snapshots?'ms.provenance':'null::jsonb'} memory_provenance,
   ${backfills?'b.origin':'null::text'} input_origin,${backfills?'b.provenance':'null::jsonb'} input_provenance,${backfills?'prior.previous':'null::jsonb'} previous,
   ${recorded?`case when s.memory_id is not null then s.resource else ${retained} end`:retained} resource from teloa_role_memory_input_sources i
   join teloa_role_memories m on m.owner_id=i.owner_id and m.id=i.memory_id
   join teloa_role_memory_versions mv on mv.owner_id=i.owner_id and mv.memory_id=i.memory_id and mv.number=i.memory_version
   ${snapshots?'left join teloa_role_memory_source_snapshots ms on ms.owner_id=m.owner_id and ms.memory_id=m.id':''}
   ${backfills?`left join teloa_role_memory_input_backfills b on b.owner_id=m.owner_id and b.memory_id=m.id and b.generation=${roleMemoryInputGeneration}
    left join lateral(select jsonb_agg(jsonb_build_object('origin',p.origin,'provenance',p.provenance) order by p.generation) previous from teloa_role_memory_input_backfills p where p.owner_id=m.owner_id and p.memory_id=m.id and p.generation<${roleMemoryInputGeneration}) prior on true`:''}
   ${recorded?'left join teloa_role_memory_knowledge_sources s on s.owner_id=m.owner_id and s.memory_id=m.id':''}
   ${versions?`left join teloa_knowledge_versions v on v.owner_id=m.owner_id and v.knowledge_id=case when m.source_snapshot->'source'->>'kind'='knowledge' then (m.source_snapshot->'source'->>'id')::uuid end and v.number=(m.source_snapshot->'source'->>'version')::integer and v.created_at<=m.candidate_at`:''}
   where i.owner_id=$1 and i.session_id=any($2::text[]) and ($3::timestamptz is null or i.created_at<=$3) limit 4097`:'select '+(record?'scope_id,object_type,object_id,object_version,created_at,':'')+'provenance from '+table+' where owner_id=$1 and session_id=any($2::text[]) and ($3::timestamptz is null or created_at<=$3) limit 4097',[owner,[...sessionIds],before??null])).rows
  if(inputs.length>4096)throw limit()
  const recordRef=(input:any)=>({scope:input.scope_id,type:input.object_type,id:input.object_id,version:input.object_version}),recordOrigins=record?await businessRecordInputOrigins(db,owner,inputs.map(recordRef)):undefined
  for(const input of inputs){
   const saved=read(input.provenance),known=memory&&input.source_snapshot?.source?.kind==='knowledge'?mergeRoleMemoryKnowledgeSource(input.source_snapshot,saved,input.resource):saved
   let origin=memory?await inheritRoleMemoryInputBackfill(db,owner,input,known,history):known
   if(record){const row=recordOrigins!.get(recordInputKey(recordRef(input)));if(!row)throw corrupt();origin=await inheritBusinessRecordInputBackfill(db,owner,row,known,history,input.created_at)}
   resources.push(...origin.resources??[]);for(const ref of origin.parents)parent(ref);for(const source of origin.projects){
   const group=include(source.projectId,source.sessionId,source.generation)
   group.manifestIds=[...new Set([...group.manifestIds,...source.manifestIds])]
   group.sources=[...new Map([...group.sources,...source.sources].map(item=>[JSON.stringify(item),item])).values()]
   group.resources=[...new Map([...group.resources,...source.resources].map(item=>[JSON.stringify(item),item])).values()]
  }}
 }
 for(const input of await readBusinessChangeInputs(db,owner,[...sessionIds],before,history,excludeChange)){
  resources.push(...input.provenance.resources??[]);for(const ref of input.provenance.parents)parent(ref)
  for(const source of input.provenance.projects){
   const group=include(source.projectId,source.sessionId,source.generation)
   group.manifestIds=[...new Set([...group.manifestIds,...source.manifestIds])]
   group.sources=[...new Map([...group.sources,...source.sources].map(item=>[JSON.stringify(item),item])).values()]
   group.resources=[...new Map([...group.resources,...source.resources].map(item=>[JSON.stringify(item),item])).values()]
  }
 }
 if(artifact){
 const {reference,scope,objectType}=artifact
 if(reference.version>1)parent({artifactId:reference.artifactId,version:reference.version-1})
 // 同一固定来源的普通副本沿最早已保存的原件；名称、备注及相同字节不是发布授权。
 const origin=(await db.query(`select artifact_id,number from teloa_artifact_versions where owner_id=$1
  and source->>'kind'=$2 and source->>'id'=$3 and source->>'scope'=$4 and source->>'version'=$5 and coalesce(source->>'objectType','')=$6
  and artifact_id<>$7 and ($8::timestamptz is null or created_at<$8)
  order by created_at,artifact_id,number limit 1`,[owner,source.kind,source.id,scope,source.version,objectType??'',reference.artifactId,before??null])).rows[0]
 if(origin)parent({artifactId:origin.artifact_id,version:origin.number})
 // 受管文件/消息的普通复制保留原件身份；不把后来产生的副本反向算成原件来源。
 const copies=(await db.query(`select distinct on (kind,snapshot_id) kind,snapshot_id,origin_id,origin_version from (
  select 'file' as kind,f.snapshot_id,v.artifact_id origin_id,v.number origin_version,v.created_at from teloa_artifact_files f join teloa_artifact_versions v on v.owner_id=f.owner_id and v.artifact_id=f.artifact_id and v.number=f.number
   where f.owner_id=$1 and f.snapshot_id in(select snapshot_id from teloa_artifact_files where owner_id=$1 and artifact_id=$2 and number=$3)
  union all select 'message',m.snapshot_id,v.artifact_id,v.number,v.created_at from teloa_artifact_messages m join teloa_artifact_versions v on v.owner_id=m.owner_id and v.artifact_id=m.artifact_id and v.number=m.number
   where m.owner_id=$1 and m.snapshot_id in(select snapshot_id from teloa_artifact_messages where owner_id=$1 and artifact_id=$2 and number=$3)
 ) candidates where (origin_id<>$2 or origin_version<$3) and ($4::timestamptz is null or created_at<$4) order by kind,snapshot_id,created_at,origin_id,origin_version`,[owner,reference.artifactId,reference.version,before??null])).rows
 // 新版本沿已记录的实际输入保留完整来源链。历史缺失谱系仍按原件保守回溯，不能被后来发布解限。
 let inherited={files:[] as string[],messages:[] as string[]}
 if(!before&&parents.size&&copies.length){const saved=(await db.query('select content from teloa_artifact_versions where owner_id=$1 and artifact_id=$2 and number=$3',[owner,reference.artifactId,reference.version])).rows[0];if(!saved)throw corrupt();inherited=await artifactSnapshotCoverage(db,owner,[...parents.values()],artifactContent(saved.content))}
 for(const row of copies)if(!(row.kind==='file'?inherited.files:inherited.messages).includes(row.snapshot_id))parent({artifactId:row.origin_id,version:row.origin_version})
 }
 if(projects.size>1024||parents.size>4096)throw limit()
 resources.push(...await readDerivedResourceInputs(db,owner,[...sessionIds],before))
 return read({projects:[...projects.values()],parents:[...parents.values()].sort((a,b)=>key(a).localeCompare(key(b))),resources:uniqueDerivedResources(resources)})
}
export async function saveArtifactProvenance(db:Db,owner:string,reference:ArtifactSourceReference,source:SavedArtifactSource,sessions:readonly string[]){
 const provenance=await captureArtifactProvenance(db,owner,reference,source,sessions)
 await db.query('insert into teloa_artifact_source_snapshots values($1,$2,$3,$4)',[owner,reference.artifactId,reference.version,JSON.stringify(provenance)])
 await recordArtifactInputCapture(db,owner,reference)
 return provenance
}
export async function readArtifactProvenance(db:Db,owner:string,reference:ArtifactSourceReference):Promise<ArtifactProvenance&{publication?:ArtifactPublishedSource}>{
 const row=(await db.query(`select p.provenance,v.source,b.origin as input_origin,b.provenance as input_provenance from teloa_artifact_versions v left join teloa_artifact_source_snapshots p using(owner_id,artifact_id,number)
  left join teloa_artifact_input_backfills b on b.owner_id=v.owner_id and b.artifact_id=v.artifact_id and b.number=v.number and b.generation=${artifactInputGeneration}
  where v.owner_id=$1 and v.artifact_id=$2 and v.number=$3`,[owner,reference.artifactId,reference.version])).rows[0]
 if(row?.source?.kind==='publication'){
  const fixed=read(row.provenance),publication=await readArtifactPublicationSource(db,owner,reference.artifactId,reference.version)
  if(fixed.projects.length||fixed.parents.length||fixed.resources?.length)throw corrupt()
  return {...fixed,publication:{artifactId:publication.artifactId,target:publication.target}}
 }
 if(row?.provenance)return readArtifactInputBackfill(read(row.provenance),row)
 if(row?.input_origin!=null)throw corrupt()
 // 迁移前的版本只沿保存时间之前的真实来源回溯；不补造成员，也不将缺记录解释成公开发布。
 const version=(await db.query('select source,created_at from teloa_artifact_versions where owner_id=$1 and artifact_id=$2 and number=$3',[owner,reference.artifactId,reference.version])).rows[0]
 if(!version||!(version.created_at instanceof Date))throw corrupt()
 const source=savedArtifactSource(version.source)
 // 旧副本缺少精确谱系时，保存时间精度可能相同；不靠随机UUID猜谁是独立原件。
 const withdrawn=await db.query(`select 1 from teloa_artifact_versions v join teloa_artifact_withdrawals w on w.owner_id=v.owner_id and w.artifact_id=v.artifact_id
  where v.owner_id=$1 and v.source->>'kind'=$2 and v.source->>'id'=$3 and v.source->>'scope'=$4 and v.source->>'version'=$5
   and coalesce(v.source->>'objectType','')=$6 and v.created_at<=$7 limit 1`,[owner,source.kind,source.id,source.scope,source.version,source.objectType??'',version.created_at])
 if(withdrawn.rowCount)throw new WorkError('teloa/source-unavailable','旧成果的普通副本来源已撤回，不能用于新的工作。',{reason:'artifact-withdrawn',artifactId:reference.artifactId})
 return captureArtifactProvenance(db,owner,reference,source,[],version.created_at)
}
