import {createHash} from 'node:crypto'
import type {Pool,PoolClient} from 'pg'
import {WorkError,isRecord,isResourceSpec,isWorkResource,isEmployeeKnowledgeContent,isEmployeeKnowledgeRevision,isEmployeeKnowledgeArchiveContent,isEmployeeKnowledgeArchiveVersion,isEmployeeKnowledgeHistory,isEmployeeKnowledgeHistoryCursor,isEmployeeKnowledgeArchiveKind,readEmployeeKnowledgeHistoryCursor,employeeKnowledgeHistoryKey,resourceId,resourceVersion,roleDefinition,type EmployeeKnowledgeArchiveKind,type EmployeeKnowledgeContent,type EmployeeKnowledgeDocument,type EmployeeKnowledgeRevision,type EmployeeKnowledgeVersion,type EmployeeKnowledgeHistory,type EmployeeKnowledgeArchiveContent,type EmployeeKnowledgeImportResetPreview,type PasteKnowledge,type WorkResource} from '@teloa/contract'
import {MarkdownKnowledgeService,normalizePasteMarkdown} from './markdown-knowledge.ts'
import {markdownKnowledgeReferenceId} from './markdown-knowledge-catalog.ts'
import {authorizeResourceActor,ResourceService,type ResourceActor} from './resources.ts'
import {retrievalChunker} from './retrieval-chunker.ts'
import {createArchivedKnowledgeRead} from './archived-knowledge-read.ts'
import {readRoleKnowledgeDependencies} from '../work/industry-knowledge-dependencies.ts'
import {industryKnowledgeDigests} from '../work/industry-knowledge.ts'
import {artifactPurgeDeleteAdmission} from '../work/team-purge-database-admission.ts'
import {initializeEmployeeKnowledgeSelections,retainedEmployeeKnowledgeSql,employeeKnowledgeSelections,employeeKnowledgeSelectionEvidence,clearEmployeeKnowledgeSelections,type StoredEmployeeKnowledgeSelection,type EmployeeKnowledgeSelection} from './employee-knowledge-selection.ts'
import {createEmployeeKnowledgeSelectionRead,type FixedRunKnowledgeRead} from './fixed-run-knowledge-read.ts'
import {initializeTeamConfigurationRevisions,beginTeamConfigurationChange,finishTeamConfigurationChange,assertTeamConfigurationChangeScopes,teamConfigurationEmployeeScopes,type TeamConfigurationChangeSet} from '../work/team-configuration-revisions.ts'

const bad=()=>new WorkError('teloa/invalid-input','员工知识请求格式不正确或包含未知字段。')
const corrupt=()=>new WorkError('teloa/storage-corrupt','员工知识绑定或版本记录损坏。')
const conflict=()=>new WorkError('teloa/version-conflict','员工知识已变化，请重新读取后编辑。')
const exact=(value:unknown,keys:string[]):Record<string,unknown>=>{if(!isRecord(value)||Object.keys(value).some(key=>!keys.includes(key)))throw bad();return value}
const hash=(value:string)=>createHash('sha256').update(value).digest('hex')
const digest=(value:unknown):value is string=>typeof value==='string'&&/^[a-f0-9]{64}$/.test(value)
const target=(input:unknown,extra:string[]=[]):Record<string,unknown>&{roleId:string;resourceId:string}=>{const row=exact(input,['roleId','resourceId',...extra]);if(!resourceId(row.roleId)||!resourceId(row.resourceId))throw bad();return {...row,roleId:row.roleId.toLowerCase(),resourceId:row.resourceId.toLowerCase()}}
const present=async(db:Pick<PoolClient,'query'>)=>(await db.query("select to_regclass('teloa_employee_knowledge_bindings') as present")).rows[0]?.present!=null
type Binding={owner_id:string;role_id:string;origin_resource_id:string;origin_document_id:string;knowledge_id:string;head_resource_id:string;origin:{resourceId:string;sourceId:string;sourceVersion:string}}

export async function initializeEmployeeKnowledge(pool:Pool):Promise<void>{await pool.query(`
 create table if not exists teloa_employee_knowledge_bindings(
  owner_id text not null,role_id uuid not null,origin_resource_id uuid not null references teloa_resources(id),origin_document_id text not null,
  knowledge_id uuid not null,head_resource_id uuid not null references teloa_resources(id),origin jsonb not null check(jsonb_typeof(origin)='object'),
  created_at timestamptz not null,updated_at timestamptz not null,
  primary key(owner_id,role_id,origin_document_id),unique(owner_id,role_id,origin_resource_id),unique(owner_id,knowledge_id),
  foreign key(owner_id,knowledge_id) references teloa_knowledge_items(owner_id,id)
 );
 create table if not exists teloa_employee_knowledge_versions(
  owner_id text not null,role_id uuid not null,origin_document_id text not null,body_version integer not null check(body_version>0),
  resource_id uuid not null references teloa_resources(id),content_hash text not null check(content_hash ~ '^[a-f0-9]{64}$'),bytes integer not null check(bytes>0 and bytes<=2097152),created_at timestamptz not null,
  primary key(owner_id,role_id,origin_document_id,body_version),unique(owner_id,role_id,resource_id),
  foreign key(owner_id,role_id,origin_document_id) references teloa_employee_knowledge_bindings(owner_id,role_id,origin_document_id)
 );
 create table if not exists teloa_employee_knowledge_operations(
  owner_id text not null,request_id uuid not null,role_id uuid not null,origin_resource_id uuid not null,
  request_spec jsonb not null check(jsonb_typeof(request_spec)='object'),result jsonb not null check(jsonb_typeof(result)='object'),created_at timestamptz not null,
  primary key(owner_id,request_id)
 );
 create table if not exists teloa_employee_knowledge_archives(
  owner_id text not null,knowledge_id uuid not null,role_id uuid not null,origin_resource_id uuid not null,origin_document_id text not null,
  reset_id uuid not null,reset_digest text not null check(reset_digest ~ '^[a-f0-9]{64}$'),binding jsonb not null,versions jsonb not null,created_at timestamptz not null,
  primary key(owner_id,knowledge_id),check(jsonb_typeof(binding)='object'),check(jsonb_typeof(versions)='array')
 );
 create index if not exists teloa_employee_knowledge_archives_target_history on teloa_employee_knowledge_archives(owner_id,role_id,origin_resource_id,created_at desc,knowledge_id desc);
 create table if not exists teloa_employee_knowledge_baselines(
  owner_id text not null,role_id uuid not null,origin_resource_id uuid not null references teloa_resources(id),current_resource_id uuid not null references teloa_resources(id),
  origin_document_id text not null,updated_at timestamptz not null,primary key(owner_id,role_id,origin_resource_id)
 );
 create table if not exists teloa_employee_knowledge_baseline_refs(
  owner_id text not null,role_id uuid not null,origin_resource_id uuid not null,resource_id uuid not null references teloa_resources(id),
  primary key(owner_id,role_id,resource_id)
 );
 alter table teloa_employee_knowledge_baseline_refs add column if not exists archived_at timestamptz;
 create index if not exists teloa_employee_knowledge_baseline_refs_history on teloa_employee_knowledge_baseline_refs(owner_id,role_id,origin_resource_id,archived_at desc,resource_id desc);
 create table if not exists teloa_employee_knowledge_baseline_contents(
  owner_id text not null,resource_id uuid not null references teloa_resources(id),content_hash text not null check(content_hash ~ '^[a-f0-9]{64}$'),
  markdown text not null,bytes integer not null check(bytes>0 and bytes<=2097152 and bytes=octet_length(markdown)),created_at timestamptz not null,
  primary key(owner_id,resource_id)
 );
 create table if not exists teloa_employee_knowledge_import_transitions(
  owner_id text not null,role_id uuid not null,origin_resource_id uuid not null,previous_resource_id uuid not null,
  load_id uuid not null,state text not null check(state in ('pending','completed','cancelled')),created_at timestamptz not null,updated_at timestamptz not null,
  primary key(owner_id,role_id,origin_resource_id)
 );
 create table if not exists teloa_employee_knowledge_retirements(
  owner_id text not null,role_id uuid not null,origin_resource_id uuid not null,removed_resource_id uuid not null,
  local_id text not null,load_id uuid not null,created_at timestamptz not null,updated_at timestamptz not null,
  primary key(owner_id,role_id,origin_resource_id)
 );
 create table if not exists teloa_employee_knowledge_source_retirements(
  owner_id text not null,source_id text not null,source_version text not null,resource_id uuid not null,
  load_id uuid not null,created_at timestamptz not null,primary key(owner_id,source_id,source_version)
 );
 create or replace function teloa_reject_employee_knowledge_history_mutation() returns trigger language plpgsql as $$ begin
  if TG_TABLE_NAME='teloa_employee_knowledge_baseline_contents' then
   ${artifactPurgeDeleteAdmission(['owner_id','resource_id'])}
  elsif TG_TABLE_NAME='teloa_employee_knowledge_source_retirements' then
   ${artifactPurgeDeleteAdmission(['owner_id','source_id','source_version'])}
  elsif TG_TABLE_NAME='teloa_employee_knowledge_selection_history' then
   ${artifactPurgeDeleteAdmission(['owner_id','role_id','origin_resource_id','revision'])}
  elsif TG_TABLE_NAME='teloa_employee_knowledge_operations' then
   ${artifactPurgeDeleteAdmission(['owner_id','request_id'])}
  elsif TG_TABLE_NAME='teloa_employee_knowledge_archives' then
   ${artifactPurgeDeleteAdmission(['owner_id','knowledge_id'])}
  end if;
  if TG_TABLE_NAME='teloa_employee_knowledge_versions' then
   ${artifactPurgeDeleteAdmission(['owner_id','role_id','origin_document_id','body_version'])}
   if TG_OP='DELETE' then
    if exists(select 1 from teloa_employee_knowledge_archives a where a.owner_id=OLD.owner_id and a.role_id=OLD.role_id and a.origin_document_id=OLD.origin_document_id
     and exists(select 1 from jsonb_array_elements(a.versions) v where v->>'resource_id'=OLD.resource_id::text and (v->>'body_version')::integer=OLD.body_version)) then return OLD; end if;
   end if;
  end if;
  raise exception 'employee knowledge history is immutable'; end $$;
 drop trigger if exists teloa_employee_knowledge_versions_immutable on teloa_employee_knowledge_versions;
 create trigger teloa_employee_knowledge_versions_immutable before update or delete on teloa_employee_knowledge_versions for each row execute function teloa_reject_employee_knowledge_history_mutation();
 drop trigger if exists teloa_employee_knowledge_operations_immutable on teloa_employee_knowledge_operations;
 create trigger teloa_employee_knowledge_operations_immutable before update or delete on teloa_employee_knowledge_operations for each row execute function teloa_reject_employee_knowledge_history_mutation();
 drop trigger if exists teloa_employee_knowledge_archives_immutable on teloa_employee_knowledge_archives;
 create trigger teloa_employee_knowledge_archives_immutable before update or delete on teloa_employee_knowledge_archives for each row execute function teloa_reject_employee_knowledge_history_mutation();
 drop trigger if exists teloa_employee_knowledge_baseline_contents_immutable on teloa_employee_knowledge_baseline_contents;
 create trigger teloa_employee_knowledge_baseline_contents_immutable before update or delete on teloa_employee_knowledge_baseline_contents for each row execute function teloa_reject_employee_knowledge_history_mutation();
 drop trigger if exists teloa_employee_knowledge_source_retirements_immutable on teloa_employee_knowledge_source_retirements;
 create trigger teloa_employee_knowledge_source_retirements_immutable before update or delete on teloa_employee_knowledge_source_retirements for each row execute function teloa_reject_employee_knowledge_history_mutation();
`);await initializeEmployeeKnowledgeSelections(pool);await initializeTeamConfigurationRevisions(pool)}

type ImportResetScope={roleIds?:string[];originResourceIds:string[]}
const pendingImport=()=>new WorkError('teloa/conflict','新版包知识正在接入；可查看旧正文，请先完成新版资料接入后再保存或准备新工作。',{reason:'employee-knowledge-import-pending'})
async function assertImportReady(db:Pick<PoolClient,'query'>,owner:string,roleId:string,resourceIds:readonly string[],retiringLoadIds:readonly string[]=[]):Promise<void>{
 if(!resourceIds.length)return
 if((await db.query(`select 1 from teloa_employee_knowledge_import_transitions where owner_id=$1 and role_id=$2 and state='pending'
  and (origin_resource_id=any($3::uuid[]) or previous_resource_id=any($3::uuid[])) and not(load_id=any($4::uuid[])) limit 1`,[owner,roleId,resourceIds,retiringLoadIds])).rowCount)throw pendingImport()
}
/** 与升级加载同事务固定待接入状态；在途固定读不消费此门槛。 */
export async function stageEmployeeKnowledgeImportBaselinesInTransaction(db:PoolClient,owner:string,input:{previousResourceIds:string[];loadId:string;now:string;roleIds?:string[]}):Promise<void>{
 if(!resourceId(input.loadId)||!Number.isFinite(Date.parse(input.now))||!Array.isArray(input.previousResourceIds)||input.previousResourceIds.some(id=>!resourceId(id)))throw bad()
 if(!input.previousResourceIds.length||!await present(db))return
 const scope=resetScope({originResourceIds:input.previousResourceIds,...(input.roleIds===undefined?{}:{roleIds:input.roleIds})})
 const roles=(await db.query(`select id,definition from teloa_roles r where r.owner_id=$1 and ($3::uuid[] is null or r.id=any($3::uuid[])) and (r.definition->'knowledge' ?| $2::text[] or exists(select 1 from teloa_employee_knowledge_baselines b where b.owner_id=r.owner_id and b.role_id=r.id and b.current_resource_id=any($2::uuid[]))) order by r.id for update`,[owner,scope.originResourceIds,scope.roleIds??null])).rows
 for(const role of roles){
  const aliases=(await db.query('select origin_resource_id,current_resource_id from teloa_employee_knowledge_baselines where owner_id=$1 and role_id=$2 and current_resource_id=any($3::uuid[])',[owner,role.id,input.previousResourceIds])).rows
  const fields=roleDefinition(role.definition),origins=[...aliases.map(row=>({origin:row.origin_resource_id,previous:row.current_resource_id})),...fields.knowledge.filter(id=>input.previousResourceIds.includes(id)&&!aliases.some(row=>row.origin_resource_id===id)).map(id=>({origin:id,previous:id}))]
  for(const origin of origins)await db.query(`insert into teloa_employee_knowledge_import_transitions values($1,$2,$3,$4,$5,'pending',$6,$6)
   on conflict(owner_id,role_id,origin_resource_id) do update set previous_resource_id=excluded.previous_resource_id,load_id=excluded.load_id,state='pending',created_at=excluded.created_at,updated_at=excluded.updated_at`,[owner,role.id,origin.origin,origin.previous,input.loadId,input.now])
 }
}
export async function cancelEmployeeKnowledgeImportBaselinesInTransaction(db:PoolClient,owner:string,loadId:string,now:string):Promise<void>{
 if(!resourceId(loadId)||!Number.isFinite(Date.parse(now)))throw bad()
 if(await present(db))await db.query("update teloa_employee_knowledge_import_transitions set state='cancelled',updated_at=$3 where owner_id=$1 and load_id=$2 and state='pending'",[owner,loadId,now])
}
/** 包移除项仅影响未来使用；既有执行的固定正文和反向授权身份保留。 */
export async function retireEmployeeKnowledgeImportDocumentsInTransaction(db:PoolClient,owner:string,input:{previousLoadId:string;loadId:string;resources:{resourceId:string;localId:string}[];now:string;roleIds?:string[]}):Promise<void>{
 if(!resourceId(input.previousLoadId)||!resourceId(input.loadId)||!Number.isFinite(Date.parse(input.now))||!Array.isArray(input.resources)||input.resources.some(row=>!resourceId(row.resourceId)||typeof row.localId!=='string'||!row.localId))throw bad()
 if(!await present(db))return
 const scope=resetScope({originResourceIds:input.resources.map(row=>row.resourceId),...(input.roleIds===undefined?{}:{roleIds:input.roleIds})})
 await db.query('update teloa_employee_knowledge_retirements set load_id=$3,updated_at=$4 where owner_id=$1 and load_id=$2 and ($5::uuid[] is null or role_id=any($5::uuid[]))',[owner,input.previousLoadId,input.loadId,input.now,scope.roleIds??null])
 for(const removed of input.resources){
  // 包内移除只撤销选定使用方的采用；共享原资源继续供其他使用方和独立资源库使用。
  if(scope.roleIds===undefined)await db.query(`insert into teloa_employee_knowledge_source_retirements select owner_id,spec->>'sourceId',spec->>'sourceVersion',id,$3,$4 from teloa_resources where owner_id=$1 and id=$2 on conflict do nothing`,[owner,removed.resourceId,input.loadId,input.now])
  const roles=(await db.query(`select id,definition from teloa_roles r where r.owner_id=$1 and ($3::uuid[] is null or r.id=any($3::uuid[])) and (r.definition->'knowledge' ? $2 or exists(select 1 from teloa_employee_knowledge_baselines b where b.owner_id=r.owner_id and b.role_id=r.id and b.current_resource_id=$2::uuid)) order by r.id for update`,[owner,removed.resourceId,scope.roleIds??null])).rows
  for(const role of roles){
   const aliases=(await db.query('select origin_resource_id from teloa_employee_knowledge_baselines where owner_id=$1 and role_id=$2 and current_resource_id=$3',[owner,role.id,removed.resourceId])).rows
   const origins=aliases.length?aliases.map(row=>String(row.origin_resource_id)):[removed.resourceId]
   for(const origin of origins){
    await clearEmployeeKnowledgeSelections(db,owner,[role.id],[origin],input.now)
    await db.query(`insert into teloa_employee_knowledge_retirements values($1,$2,$3,$4,$5,$6,$7,$7) on conflict(owner_id,role_id,origin_resource_id) do update set removed_resource_id=excluded.removed_resource_id,local_id=excluded.local_id,load_id=excluded.load_id,updated_at=excluded.updated_at`,[owner,role.id,origin,removed.resourceId,removed.localId,input.loadId,input.now])
    await db.query("update teloa_employee_knowledge_import_transitions set state='cancelled',updated_at=$4 where owner_id=$1 and role_id=$2 and origin_resource_id=$3 and state='pending'",[owner,role.id,origin,input.now])
   }
  }
 }
}
export async function removedEmployeeKnowledgeReferences(db:Pick<PoolClient,'query'>,owner:string,roleId:string,ids:readonly string[],storedSelections?:Map<string,StoredEmployeeKnowledgeSelection>):Promise<string[]>{
 const references=ids.filter(resourceId).map(id=>id.toLowerCase())
 if(!references.length||!await present(db))return []
 const removed=(await db.query('select origin_resource_id,removed_resource_id from teloa_employee_knowledge_retirements where owner_id=$1 and role_id=$2 and (origin_resource_id=any($3::uuid[]) or removed_resource_id=any($3::uuid[]))',[owner,roleId,references])).rows
 const selections=storedSelections??await employeeKnowledgeSelections(db,owner,roleId)
 return ids.filter(id=>{const selected=selections.get(id.toLowerCase())?.selection;return selected?selected.removed:removed.some(row=>row.origin_resource_id===id.toLowerCase()||row.removed_resource_id===id.toLowerCase())})
}
function resetScope(input:ImportResetScope):ImportResetScope{
 if(!Array.isArray(input.originResourceIds)||input.originResourceIds.some(id=>!resourceId(id))||input.roleIds!==undefined&&(!Array.isArray(input.roleIds)||input.roleIds.some(id=>!resourceId(id))))throw bad()
 return {originResourceIds:[...new Set(input.originResourceIds.map(id=>id.toLowerCase()))].sort(),...(input.roleIds===undefined?{}:{roleIds:[...new Set(input.roleIds.map(id=>id.toLowerCase()))].sort()})}
}
async function selectedResetDocuments(db:Pick<PoolClient,'query'>,owner:string,scope:ImportResetScope){
 if(!scope.originResourceIds.length||!await present(db))return []
 return (await db.query(`select s.* from teloa_employee_knowledge_selections s where s.owner_id=$1 and ($3::uuid[] is null or s.role_id=any($3::uuid[])) and
  (s.origin_resource_id=any($2::uuid[]) or exists(select 1 from teloa_employee_knowledge_baselines b where b.owner_id=s.owner_id and b.role_id=s.role_id and b.origin_resource_id=s.origin_resource_id and b.current_resource_id=any($2::uuid[]))) order by s.role_id,s.origin_resource_id`,[owner,scope.originResourceIds,scope.roleIds??null])).rows
}
/** 导入服务从该包已登记实例取得 scope；不可直接转发浏览器提供的任意资源列表。 */
export async function previewEmployeeKnowledgeImportResetInTransaction(db:Pick<PoolClient,'query'>,owner:string,input:ImportResetScope):Promise<EmployeeKnowledgeImportResetPreview>{
 const scope=resetScope(input)
 if(!owner)throw new WorkError('teloa/forbidden','需要有效本人身份。')
 const rows=scope.originResourceIds.length&&await present(db)?(await db.query(`select b.role_id,b.origin_resource_id,b.knowledge_id,i.current_version,v.content_hash,i.title
  from teloa_employee_knowledge_bindings b join teloa_knowledge_items i on i.owner_id=b.owner_id and i.id=b.knowledge_id
  join teloa_knowledge_versions v on v.owner_id=i.owner_id and v.knowledge_id=i.id and v.number=i.current_version
  where b.owner_id=$1 and (b.origin_resource_id=any($2::uuid[]) or exists(select 1 from teloa_employee_knowledge_baselines e where e.owner_id=b.owner_id and e.role_id=b.role_id and e.origin_resource_id=b.origin_resource_id and e.current_resource_id=any($2::uuid[]))) and ($3::uuid[] is null or b.role_id=any($3::uuid[])) order by b.role_id,b.origin_resource_id`,[owner,scope.originResourceIds,scope.roleIds??null])).rows:[]
 const documents=rows.map(row=>({roleId:row.role_id,resourceId:row.origin_resource_id,knowledgeId:row.knowledge_id,bodyVersion:row.current_version,contentHash:row.content_hash,title:row.title}))
 const baselines=scope.originResourceIds.length&&await present(db)?(await db.query(`select b.role_id,b.origin_resource_id,b.current_resource_id,r.revision,r.status,r.spec from teloa_employee_knowledge_baselines b join teloa_resources r on r.owner_id=b.owner_id and r.id=b.current_resource_id where b.owner_id=$1 and (b.origin_resource_id=any($2::uuid[]) or b.current_resource_id=any($2::uuid[])) and ($3::uuid[] is null or b.role_id=any($3::uuid[])) order by b.role_id,b.origin_resource_id`,[owner,scope.originResourceIds,scope.roleIds??null])).rows:[]
 const selections=await selectedResetDocuments(db,owner,scope)
 return {digest:hash(JSON.stringify({owner,scope,documents,baselines,...selections.length?{selections}:{}})),documents}
}
export async function confirmEmployeeKnowledgeImportResetInTransaction(db:PoolClient,owner:string,input:ImportResetScope&{expectedDigest:string;resetId:string;now:string},configurationChange?:TeamConfigurationChangeSet):Promise<EmployeeKnowledgeImportResetPreview>{
 const scope=resetScope(input)
 if(!digest(input.expectedDigest)||!resourceId(input.resetId)||!Number.isFinite(Date.parse(input.now)))throw bad()
 if(await present(db)){
  // 与编辑同取员工锁，然后取知识锁；锁定后重算摘要，拒绝确认窗口中的本地修改。
  const preliminary=await previewEmployeeKnowledgeImportResetInTransaction(db,owner,scope),selections=await selectedResetDocuments(db,owner,scope),roles=scope.roleIds??[...new Set([...preliminary.documents.map(row=>row.roleId),...selections.map(row=>String(row.role_id))])]
  if(roles.length){
   const locked=(await db.query('select id,definition from teloa_roles where owner_id=$1 and id=any($2::uuid[]) order by id for update',[owner,roles])).rows
   if(configurationChange)await assertTeamConfigurationChangeScopes(db,owner,locked.flatMap(role=>{const fields=roleDefinition(role.definition);return fields.kind==='employee'?fields.scopes:[]}),configurationChange)
  }
  if(preliminary.documents.length)await db.query('select id from teloa_knowledge_items where owner_id=$1 and id=any($2::uuid[]) order by id for update',[owner,preliminary.documents.map(row=>row.knowledgeId)])
 }
 const preview=await previewEmployeeKnowledgeImportResetInTransaction(db,owner,scope)
 if(preview.digest!==input.expectedDigest)throw new WorkError('teloa/version-conflict','确认后包关联知识又有修改，请重新核对将被覆盖的版本。',{reason:'employee-knowledge-import-reset',preview})
 for(const selected of await selectedResetDocuments(db,owner,scope))await clearEmployeeKnowledgeSelections(db,owner,[selected.role_id],[selected.origin_resource_id],input.now)
 for(const document of preview.documents){
  const binding=(await db.query('select * from teloa_employee_knowledge_bindings where owner_id=$1 and knowledge_id=$2 for update',[owner,document.knowledgeId])).rows[0]
  const versions=(await db.query('select * from teloa_employee_knowledge_versions where owner_id=$1 and role_id=$2 and origin_document_id=$3 order by body_version',[owner,document.roleId,binding.origin_document_id])).rows
  await db.query('insert into teloa_employee_knowledge_archives values($1,$2,$3,$4,$5,$6,$7,$8,$9,$10)',[owner,document.knowledgeId,document.roleId,document.resourceId,binding.origin_document_id,input.resetId,input.expectedDigest,JSON.stringify(binding),JSON.stringify(versions),input.now])
  await db.query('delete from teloa_employee_knowledge_versions where owner_id=$1 and role_id=$2 and origin_document_id=$3',[owner,document.roleId,binding.origin_document_id])
  await db.query('delete from teloa_employee_knowledge_bindings where owner_id=$1 and knowledge_id=$2',[owner,document.knowledgeId])
  const taskRuns=(await db.query("select to_regclass('teloa_task_runs') as present")).rows[0]?.present!=null
  const fixed=taskRuns&&(await db.query("select 1 from teloa_task_runs r where r.owner_id=$1 and exists(select 1 from jsonb_array_elements(r.role_knowledge) k where k->>'sourceId'=$2) limit 1",[owner,markdownKnowledgeReferenceId(document.knowledgeId)])).rowCount
  if(!fixed)await db.query('delete from teloa_retrieval_enrollments where owner_id=$1 and source_id=$2',[owner,markdownKnowledgeReferenceId(document.knowledgeId)])
  await db.query('update teloa_knowledge_nodes set archived=true where owner_id=$1 and knowledge_id=$2',[owner,document.knowledgeId])
 }
 if(preview.documents.length){
  await db.query(`with ranked as(select owner_id,id,row_number() over(partition by owner_id,space_id,parent_id order by sibling_order,id)-1 as position from teloa_knowledge_nodes where owner_id=$1 and not archived and node_type<>'space') update teloa_knowledge_nodes n set sibling_order=r.position from ranked r where n.owner_id=r.owner_id and n.id=r.id`,[owner])
  await db.query('update teloa_knowledge_spaces set directory_revision=directory_revision+1,updated_at=$2 where owner_id=$1',[owner,input.now])
 }
 return preview
}

/** 新包知识实例正式提交后，按旧包资源身份推进基线；员工定义和授权版本保持不变。 */
export async function replaceEmployeeKnowledgeImportBaselineInTransaction(db:PoolClient,owner:string,input:{previousResourceId:string;resourceId:string;now:string;roleIds?:string[]},readPrevious:(db:PoolClient,id:string)=>Promise<string>,configurationChange?:TeamConfigurationChangeSet):Promise<void>{
 if(!resourceId(input.previousResourceId)||!resourceId(input.resourceId)||!Number.isFinite(Date.parse(input.now)))throw bad()
 if(!await present(db))return
 // 与员工启用及知识编辑一致，先锁员工再锁资料，避免基线接入与启用形成反向锁链。
 const scope=resetScope({originResourceIds:[input.previousResourceId],...(input.roleIds===undefined?{}:{roleIds:input.roleIds})})
 const roles=(await db.query(`select id,definition from teloa_roles r where r.owner_id=$1 and ($3::uuid[] is null or r.id=any($3::uuid[])) and (r.definition->'knowledge' ? $2 or exists(select 1 from teloa_employee_knowledge_baselines b where b.owner_id=r.owner_id and b.role_id=r.id and b.current_resource_id=$2::uuid)) order by r.id for update`,[owner,input.previousResourceId,scope.roleIds??null])).rows
 if(configurationChange)await assertTeamConfigurationChangeScopes(db,owner,roles.flatMap(role=>{const fields=roleDefinition(role.definition);return fields.kind==='employee'?fields.scopes:[]}),configurationChange)
 const resources=(await db.query('select * from teloa_resources where owner_id=$1 and id=any($2::uuid[]) order by id for share',[owner,[input.previousResourceId,input.resourceId]])).rows
 const previous=resources.find(row=>row.id===input.previousResourceId),next=resources.find(row=>row.id===input.resourceId)
 if(!previous||!next||next.status!=='active'||!isRecord(previous.spec)||!isRecord(next.spec))throw new WorkError('teloa/forbidden','包知识基线资源不可用。')
 await db.query('insert into teloa_retrieval_enrollments(owner_id,source_id,created_at) select $1,$2,$3 where exists(select 1 from teloa_retrieval_enrollments where owner_id=$1 and source_id=$4) on conflict do nothing',[owner,next.spec.sourceId,input.now,previous.spec.sourceId])
 for(const role of roles){
  const aliases=(await db.query('select * from teloa_employee_knowledge_baselines where owner_id=$1 and role_id=$2 and current_resource_id=$3',[owner,role.id,input.previousResourceId])).rows
  const origins=aliases.length?aliases.map(row=>({id:row.origin_resource_id,documentId:row.origin_document_id})):[{id:input.previousResourceId,documentId:previous.spec.sourceId}]
  for(const origin of origins){
   const existing=(await db.query('select current_resource_id from teloa_employee_knowledge_baselines where owner_id=$1 and role_id=$2 and origin_resource_id=$3',[owner,role.id,origin.id])).rows[0]
   if(existing?.current_resource_id===input.resourceId)continue
   if((await db.query('select 1 from teloa_employee_knowledge_bindings where owner_id=$1 and role_id=$2 and origin_resource_id=$3',[owner,role.id,origin.id])).rowCount)throw new WorkError('teloa/conflict','本地知识在导入期间又被修改，请重新确认覆盖。')
   // 在同一基线切换事务固定正文；共享原资源仅保留一份，不在重复 project/get 时重读来源。
   // 已撤回的来源不能再次读取；重新引入合法新版也不应因此被阻止，旧引用仍保留撤回状态。
   const retired=(await db.query('select 1 from teloa_employee_knowledge_source_retirements where owner_id=$1 and source_id=$2 and source_version=$3',[owner,previous.spec.sourceId,previous.spec.sourceVersion])).rowCount
   if(previous.status==='active'&&!retired&&!(await db.query('select 1 from teloa_employee_knowledge_baseline_contents where owner_id=$1 and resource_id=$2',[owner,input.previousResourceId])).rowCount){
    const markdown=await readPrevious(db,input.previousResourceId),bytes=Buffer.byteLength(markdown)
    if(hash(markdown)!==previous.spec.sourceVersion||bytes<1||bytes>2*1024*1024)throw corrupt()
    await db.query('insert into teloa_employee_knowledge_baseline_contents values($1,$2,$3,$4,$5,$6) on conflict do nothing',[owner,input.previousResourceId,previous.spec.sourceVersion,markdown,bytes,input.now])
   }
   await db.query('insert into teloa_employee_knowledge_baselines values($1,$2,$3,$4,$5,$6) on conflict(owner_id,role_id,origin_resource_id) do update set current_resource_id=excluded.current_resource_id,updated_at=excluded.updated_at',[owner,role.id,origin.id,input.resourceId,origin.documentId,input.now])
   await clearEmployeeKnowledgeSelections(db,owner,[role.id],[origin.id],input.now)
   await db.query('insert into teloa_employee_knowledge_baseline_refs(owner_id,role_id,origin_resource_id,resource_id) select $1,$2,$3,unnest($4::uuid[]) on conflict do nothing',[owner,role.id,origin.id,[input.previousResourceId,input.resourceId]])
   await db.query('update teloa_employee_knowledge_baseline_refs set archived_at=coalesce(archived_at,$5) where owner_id=$1 and role_id=$2 and origin_resource_id=$3 and resource_id=$4',[owner,role.id,origin.id,input.previousResourceId,input.now])
   await db.query('delete from teloa_employee_knowledge_retirements where owner_id=$1 and role_id=$2 and origin_resource_id=$3',[owner,role.id,origin.id])
   await db.query("update teloa_employee_knowledge_import_transitions set state='completed',updated_at=$5 where owner_id=$1 and role_id=$2 and origin_resource_id=$3 and previous_resource_id=$4 and state='pending'",[owner,role.id,origin.id,input.previousResourceId,input.now])
  }
 }
}

async function mapping(db:Pick<PoolClient,'query'>,owner:string,roleId:string,ids:readonly string[],reverse:boolean,
 {allowPending=false,storedSelections,retiringLoadIds}: {allowPending?:boolean;storedSelections?:Map<string,StoredEmployeeKnowledgeSelection>;retiringLoadIds?:readonly string[] }={}):Promise<string[]>{
 if(!ids.length||!await present(db))return [...ids]
 const originalReferences=ids.filter(resourceId).map(id=>id.toLowerCase())
 if(!reverse&&!allowPending)await assertImportReady(db,owner,roleId,originalReferences,retiringLoadIds)
 const selections=storedSelections??await employeeKnowledgeSelections(db,owner,roleId)
 const removed=reverse?[]:await removedEmployeeKnowledgeReferences(db,owner,roleId,ids,selections),effective=ids.filter(id=>!removed.includes(id)),references=effective.filter(resourceId).map(id=>id.toLowerCase())
 if(!references.length)return [...effective]
 const selectedResources=[...new Set([...selections.values()].flatMap(row=>row.selection?[row.selection.originResourceId,row.selection.baselineResourceId,row.selection.resourceId]:[]))].sort()
 const selectedStatus=new Map(selectedResources.length?(await db.query('select id,status from teloa_resources where owner_id=$1 and id=any($2::uuid[]) order by id for share',[owner,selectedResources])).rows.map(row=>[row.id,row.status]):[])
 const rows=(await db.query(`select b.*,o.status as origin_status,h.status as head_status,v.resource_id as historical_resource_id,br.status as baseline_status
  from teloa_employee_knowledge_bindings b join teloa_resources o on o.id=b.origin_resource_id and o.owner_id=b.owner_id
  join teloa_resources h on h.id=b.head_resource_id and h.owner_id=b.owner_id
  left join teloa_employee_knowledge_versions v on v.owner_id=b.owner_id and v.role_id=b.role_id and v.origin_document_id=b.origin_document_id
  left join teloa_employee_knowledge_baselines baseline on baseline.owner_id=b.owner_id and baseline.role_id=b.role_id and baseline.origin_resource_id=b.origin_resource_id
  left join teloa_resources br on br.owner_id=baseline.owner_id and br.id=baseline.current_resource_id
  where b.owner_id=$1 and b.role_id=$2 and (b.origin_resource_id=any($3::uuid[]) or v.resource_id=any($3::uuid[]))`,[owner,roleId,references])).rows
 const baselines=(await db.query(`select b.*,o.status as origin_status,h.status as head_status,ref.resource_id as historical_resource_id from teloa_employee_knowledge_baselines b
  join teloa_resources o on o.id=b.origin_resource_id and o.owner_id=b.owner_id join teloa_resources h on h.id=b.current_resource_id and h.owner_id=b.owner_id
  left join teloa_employee_knowledge_baseline_refs ref on ref.owner_id=b.owner_id and ref.role_id=b.role_id and ref.origin_resource_id=b.origin_resource_id
  where b.owner_id=$1 and b.role_id=$2 and (b.origin_resource_id=any($3::uuid[]) or b.current_resource_id=any($3::uuid[]) or ref.resource_id=any($3::uuid[]))`,[owner,roleId,references])).rows
 const archives=reverse?(await db.query(`select a.origin_resource_id,a.origin_document_id,v->>'resource_id' as historical_resource_id,o.status as origin_status,h.status as head_status
  from teloa_employee_knowledge_archives a cross join lateral jsonb_array_elements(a.versions) v
  join teloa_resources o on o.owner_id=a.owner_id and o.id=a.origin_resource_id
  left join teloa_employee_knowledge_baselines baseline on baseline.owner_id=a.owner_id and baseline.role_id=a.role_id and baseline.origin_resource_id=a.origin_resource_id
  left join teloa_employee_knowledge_bindings current on current.owner_id=a.owner_id and current.role_id=a.role_id and current.origin_resource_id=a.origin_resource_id
  join teloa_resources h on h.owner_id=a.owner_id and h.id=coalesce(current.head_resource_id,baseline.current_resource_id,a.origin_resource_id)
  where a.owner_id=$1 and a.role_id=$2 and v->>'resource_id'=any($3::text[])`,[owner,roleId,references])).rows:[]
 return effective.map(id=>{
  const chosen=selections.get(id.toLowerCase())?.selection??(reverse?[...selections.values()].find(row=>row.selection?.resourceId===id.toLowerCase())?.selection:undefined)
  if(chosen){
   if([chosen.originResourceId,chosen.baselineResourceId,chosen.resourceId].some(ref=>selectedStatus.get(ref)!=='active'))throw new WorkError('teloa/resource-withdrawn','员工知识来源或采用版本已撤回。')
   return reverse?chosen.originResourceId:chosen.resourceId
  }
  const matches=rows.filter(row=>row.origin_resource_id===id.toLowerCase()||row.historical_resource_id===id.toLowerCase())
  if(!matches.length){
   const baseline=baselines.find(row=>row.origin_resource_id===id.toLowerCase()||row.current_resource_id===id.toLowerCase()||row.historical_resource_id===id.toLowerCase())
   if(baseline){const chosen=selections.get(baseline.origin_resource_id)?.selection;if(chosen){if([chosen.originResourceId,chosen.baselineResourceId,chosen.resourceId].some(id=>selectedStatus.get(id)!=='active'))throw new WorkError('teloa/resource-withdrawn','员工知识采用已撤回。');return reverse?chosen.originResourceId:chosen.resourceId}if(baseline.origin_status!=='active'||baseline.head_status!=='active')throw new WorkError('teloa/resource-withdrawn','员工知识来源或当前基线已撤回。');return String(reverse?baseline.origin_resource_id:baseline.current_resource_id)}
   const archive=archives.find(row=>row.historical_resource_id===id.toLowerCase());if(archive){const chosen=selections.get(archive.origin_resource_id)?.selection;if(chosen){if([chosen.originResourceId,chosen.baselineResourceId,chosen.resourceId].some(id=>selectedStatus.get(id)!=='active'))throw new WorkError('teloa/resource-withdrawn','员工知识采用已撤回。');return chosen.originResourceId}if(archive.origin_status!=='active'||archive.head_status!=='active')throw new WorkError('teloa/resource-withdrawn','员工知识来源或当前基线已撤回。');return String(archive.origin_resource_id)}return id
  }
  const row=matches[0]!
  if(matches.some(other=>other.origin_document_id!==row.origin_document_id))throw corrupt()
  const selected=selections.get(row.origin_resource_id)?.selection
  if(selected){if([selected.originResourceId,selected.baselineResourceId,selected.resourceId].some(ref=>selectedStatus.get(ref)!=='active'))throw new WorkError('teloa/resource-withdrawn','员工知识采用已撤回。');return reverse?selected.originResourceId:selected.resourceId}
  if(row.origin_status!=='active'||row.head_status!=='active'||row.baseline_status!==null&&row.baseline_status!=='active')throw new WorkError('teloa/resource-withdrawn','员工知识来源或当前副本已撤回。')
  return String(reverse?row.origin_resource_id:row.head_resource_id)
 })
}
/** 未来工作采用员工副本当前版本；旧装配缺表时保持原行为。 */
export const resolveEmployeeKnowledgeReferences=(db:Pick<PoolClient,'query'>,owner:string,roleId:string,ids:readonly string[],retiringLoadIds?:readonly string[])=>
 mapping(db,owner,roleId,ids,false,retiringLoadIds?{retiringLoadIds}:{})
/** 在途固定版本反查原授权身份，内容修订不撤销既有执行许可。 */
export const employeeKnowledgeReferenceOrigins=(db:Pick<PoolClient,'query'>,owner:string,roleId:string,ids:readonly string[])=>mapping(db,owner,roleId,ids,true)

/** 新工作只排除当前包中明确为可选的不可用资料；独立绑定仍遵循原有校验，在途快照不用此入口。 */
export async function resolveRuntimeEmployeeKnowledge(db:Pick<PoolClient,'query'>,owner:string,role:{id:string;knowledge:readonly string[];scopes:readonly string[]},selected:readonly string[]=role.knowledge,options:{scopes?:readonly string[];omitOtherScopes?:boolean}={}):Promise<{ids:string[];origins:string[];unavailable:string[];fixedKnowledgeRead?:FixedRunKnowledgeRead}>{
 const {scopes}=options
 // @员工只读取当前业务：先批量查看原引用的范围，再解析副本，避免其它业务的失效副本阻塞当前会话。
 if(options.omitOtherScopes&&selected.length){
  if(!scopes||selected.some(id=>!resourceId(id)))throw bad()
  const references=new Map((await db.query('select id,owner_id,spec from teloa_resources where id=any($1::uuid[]) order by id for share',[[...new Set(selected.map(id=>id.toLowerCase()))]])).rows.map(row=>[String(row.id),row]))
  selected=selected.filter(id=>{
   const row=references.get(id.toLowerCase())
   if(!row)throw new WorkError('teloa/invalid-input','员工资料包含不存在的引用，请核对后重试。',{reason:'role-knowledge-unavailable',resourceIds:[id]})
   if(row.owner_id!==owner)throw new WorkError('teloa/forbidden','员工资料不属于当前本人。')
   if(!isResourceSpec(row.spec))throw corrupt()
   return row.spec.scopeIds.every((scope:string)=>scopes.includes(scope))
  })
 }
 const {dependencies}=await readRoleKnowledgeDependencies(db,owner,role.id,{...(scopes?{scopes}:{})})
 const adoptions=await present(db)?await employeeKnowledgeSelections(db,owner,role.id):new Map<string,StoredEmployeeKnowledgeSelection>()
 const optional=new Set<string>(),mandatory=new Set<string>(),unavailable=new Set<string>()
 const selectedIds=new Set(selected.map(id=>id.toLowerCase())),dependencyBindings=new Map<(typeof dependencies)[number],string[]>()
 type Alias={origin:string;ids:Set<string>;head?:string;baseline?:string}
 const groups=new Map<string,Alias>(),known=[...new Set([...role.knowledge,...dependencies.flatMap(row=>[...(row.resourceId?[row.resourceId]:[]),...row.originalResourceIds])].filter(resourceId).map(id=>id.toLowerCase()))]
 const stored=dependencies.length>0&&await present(db)
 if(stored){
  const rows=(await db.query(`select origin_resource_id as origin,head_resource_id as id,'head' as kind from teloa_employee_knowledge_bindings where owner_id=$1 and role_id=$2
   union all select b.origin_resource_id,v.resource_id,'historical' from teloa_employee_knowledge_bindings b join teloa_employee_knowledge_versions v on v.owner_id=b.owner_id and v.role_id=b.role_id and v.origin_document_id=b.origin_document_id where b.owner_id=$1 and b.role_id=$2 and v.resource_id=any($3::uuid[])
   union all select origin_resource_id,current_resource_id,'baseline' from teloa_employee_knowledge_baselines where owner_id=$1 and role_id=$2
   union all select origin_resource_id,resource_id,'historical' from teloa_employee_knowledge_baseline_refs where owner_id=$1 and role_id=$2 and resource_id=any($3::uuid[])`,[owner,role.id,known])).rows
  for(const row of rows){
   if(!resourceId(row.origin)||!resourceId(row.id))throw corrupt()
   const group:Alias=groups.get(row.origin)??{origin:row.origin,ids:new Set<string>([row.origin])};group.ids.add(row.id)
   if(row.kind==='head')group.head=row.id
   if(row.kind==='baseline')group.baseline=row.id
   groups.set(row.origin,group)
  }
 }
 for(const dependency of dependencies){
  const candidates=new Set([...(dependency.resourceId?[dependency.resourceId]:[]),...dependency.originalResourceIds])
  for(const group of groups.values())if([...group.ids].some(id=>candidates.has(id)))for(const id of group.ids)candidates.add(id)
  const bound=role.knowledge.filter(id=>candidates.has(id.toLowerCase()))
  dependencyBindings.set(dependency,bound.map(id=>id.toLowerCase()))
  if(dependency.required){
   const details={roleId:role.id,loadId:dependency.loadId,itemInstanceId:dependency.itemInstanceId}
   if(!role.scopes.includes(dependency.scope)||!dependency.resourceId)throw new WorkError('teloa/dependency-unavailable','员工的必需资料尚未准备，请完成接入后再开始新工作。',{...details,reason:'role-knowledge-unprepared'})
   if(!bound.length)throw new WorkError('teloa/dependency-unavailable','员工的必需资料未绑定，请核对员工资料后再开始新工作。',{...details,reason:'role-knowledge-binding-missing'})
   for(const id of bound)mandatory.add(id.toLowerCase())
  }else for(const id of bound){optional.add(id.toLowerCase());if(!dependency.resourceId||!role.scopes.includes(dependency.scope))unavailable.add(id.toLowerCase())}
 }
 // 同一资料存在多个用途时，必需关系优先，不能借可选引用跳过其校验。
 for(const id of mandatory){optional.delete(id);unavailable.delete(id)}
 const checks=new Map<string,{ids:string[];source:string;origin:string}>()
 for(const id of [...new Set([...selected.map(id=>id.toLowerCase()).filter(id=>optional.has(id)&&!unavailable.has(id)),...mandatory])]){
  const matches=[...groups.values()].filter(group=>group.ids.has(id));if(matches.length>1)throw corrupt()
  const group=matches[0],adoption=adoptions.get(group?.origin??id)?.selection,source=adoption?.resourceId??group?.head??group?.baseline??id,baseline=adoption?.baselineResourceId??group?.baseline
  checks.set(id,{ids:[...new Set([group?.origin??id,...(baseline?[baseline]:[]),source])],source,origin:group?.origin??id})
 }
 if(checks.size){
  const selectedDependencies=dependencies.filter(row=>row.required||dependencyBindings.get(row)!.some(id=>selectedIds.has(id)))
  const resourceIds=[...new Set([...checks.values()].flatMap(check=>check.ids).concat(selectedDependencies.flatMap(row=>row.resourceId?[row.resourceId]:[])))].sort()
  const resources=new Map((await db.query('select id,status,spec from teloa_resources where owner_id=$1 and id=any($2::uuid[]) order by id for share',[owner,resourceIds])).rows.map(row=>[String(row.id),row]))
  const pending=new Set(stored?(await db.query("select origin_resource_id from teloa_employee_knowledge_import_transitions where owner_id=$1 and role_id=$2 and state='pending'",[owner,role.id])).rows.map(row=>String(row.origin_resource_id)):[])
  const retired=new Set(stored?(await db.query(`select r.id from teloa_resources r join teloa_employee_knowledge_source_retirements d on d.owner_id=r.owner_id and d.source_id=r.spec->>'sourceId' and d.source_version=r.spec->>'sourceVersion' where r.owner_id=$1 and r.id=any($2::uuid[])`,[owner,resourceIds])).rows.map(row=>String(row.id)):[])
  for(const [id,check] of checks)if(pending.has(check.origin)||retired.has(check.source)||check.ids.some(ref=>resources.get(ref)?.status!=='active')){
   if(mandatory.has(id))throw new WorkError('teloa/dependency-unavailable','员工的必需资料已撤回或仍在更新，请核对后再开始新工作。',{reason:'role-knowledge-unavailable',roleId:role.id,resourceIds:[id]})
   unavailable.add(id)
  }
  for(const dependency of selectedDependencies){
   const resource=dependency.resourceId?resources.get(dependency.resourceId):undefined
   if(!resource||resource.status!=='active'||retired.has(resource.id)){
    if(dependency.required)throw new WorkError('teloa/dependency-unavailable','员工必需资料的当前版本不可用。',{reason:'role-knowledge-unavailable',roleId:role.id,resourceIds:[dependency.resourceId]})
    for(const id of dependencyBindings.get(dependency)!)if(!mandatory.has(id))unavailable.add(id)
    continue
   }
   if(!isResourceSpec(resource.spec)||industryKnowledgeDigests.spec(resource.spec)!==dependency.resourceDigest)throw corrupt()
  }
 }
 const excluded=selected.filter(id=>unavailable.has(id.toLowerCase())),remaining=selected.filter(id=>!unavailable.has(id.toLowerCase()))
 const removed=await removedEmployeeKnowledgeReferences(db,owner,role.id,remaining,adoptions),origins=remaining.filter(id=>!removed.includes(id)),ids=await mapping(db,owner,role.id,origins,false,{storedSelections:adoptions})
 if(ids.length!==origins.length)throw conflict()
 const allowedOrigins=new Set(origins.map(id=>id.toLowerCase())),fixed=[...adoptions].flatMap(([origin,row])=>allowedOrigins.has(origin)&&row.selection&&!row.selection.removed?[{originResourceId:origin,resourceId:row.selection.resourceId,revision:row.revision}]:[])
 return {ids,origins,unavailable:excluded,...fixed.length?{fixedKnowledgeRead:createEmployeeKnowledgeSelectionRead(owner,role.id,fixed)}:{}}
}

export type EmployeeKnowledgeReadScope={roleId:string;roleVersion:number;scopeId:string|null}
export class EmployeeKnowledgeService{
 private profile:()=>string|null=()=>null
 private readonly pool:Pool
 private readonly knowledge:MarkdownKnowledgeService
 private readonly resources:ResourceService
 private readonly identity:{id:()=>string;now:()=>string}
 constructor(pool:Pool,knowledge:MarkdownKnowledgeService,resources:ResourceService,identity:{id:()=>string;now:()=>string}){this.pool=pool;this.knowledge=knowledge;this.resources=resources;this.identity=identity}
 setRetrievalProfileReader(reader:()=>string|null){this.profile=reader}
 private async assertReceiptCurrent(client:PoolClient,value:unknown,expected:{ownerId:string;requestId:string;roleId:string;resourceId:string;scopeIds:string[]}):Promise<EmployeeKnowledgeRevision>{
  if(!isEmployeeKnowledgeRevision(value))throw corrupt()
  const document=value.document
  if(value.requestId!==expected.requestId||document.roleId!==expected.roleId||document.resourceId!==expected.resourceId||document.resource.ownerId!==expected.ownerId||document.resource.scopeIds.some(scope=>!expected.scopeIds.includes(scope))||hash(document.markdown)!==document.contentHash)throw corrupt()
  if((await client.query('select 1 from teloa_employee_knowledge_archives where owner_id=$1 and knowledge_id=$2',[value.document.resource.ownerId,value.document.knowledgeId])).rowCount)throw new WorkError('teloa/not-found','该编辑已归档，请从员工知识的导入前历史查看；旧请求不能重放到当前版本。')
  const fixed=(await client.query(`select r.status from teloa_employee_knowledge_versions v join teloa_employee_knowledge_bindings b on b.owner_id=v.owner_id and b.role_id=v.role_id and b.origin_document_id=v.origin_document_id join teloa_resources r on r.owner_id=v.owner_id and r.id=v.resource_id where v.owner_id=$1 and v.role_id=$2 and b.origin_resource_id=$3 and b.knowledge_id=$4 and v.body_version=$5 and v.resource_id=$6 and v.content_hash=$7 and v.bytes=$8`,[expected.ownerId,expected.roleId,expected.resourceId,document.knowledgeId,document.bodyVersion,document.resource.id,document.contentHash,document.bytes])).rows[0]
  if(!fixed)throw corrupt()
  if(fixed.status!=='active')throw new WorkError('teloa/resource-withdrawn','该知识固定版本已撤回。')
  return value
 }
 private async tx<T>(operation:(client:PoolClient)=>Promise<T>):Promise<T>{const client=await this.pool.connect();try{await client.query('begin');const result=await operation(client);await client.query('commit');return result}catch(error){await client.query('rollback').catch(()=>{});if(error instanceof WorkError)throw error;throw new WorkError('teloa/storage-unavailable','员工知识操作暂未完成。')}finally{client.release()}}
 private async role(client:PoolClient,actor:ResourceActor,roleId:string,resourceId?:string,lock=false,selection?:EmployeeKnowledgeReadScope,reattachingScope?:string){
  authorizeResourceActor(actor)
  const row=(await client.query('select * from teloa_roles where owner_id=$1 and id=$2 for '+(lock?'update':'share'),[actor.ownerId,roleId])).rows[0]
  if(!row)throw new WorkError('teloa/forbidden','员工不存在或不属于当前本人。')
  let fields:ReturnType<typeof roleDefinition>;try{fields=roleDefinition(row.definition)}catch{throw corrupt()}
  const scope=selection?.scopeId??(fields.scopes.length===1?fields.scopes[0]:undefined)
  const allowed=selection
   ?actor.kind==='agent'&&fields.kind==='employee'&&selection.roleId===roleId&&selection.roleVersion===row.version&&
    (scope===undefined||fields.scopes.includes(scope))&&actor.scopeIds.every(id=>id==='general'||id===scope)
   :fields.scopes.every(id=>actor.scopeIds.includes(id))
  const reattaching=actor.kind==='human'&&row.configuration_detached===true&&fields.scopes.length===1&&fields.scopes[0]===reattachingScope
  if(row.state==='retired'&&!reattaching||!allowed)throw new WorkError('teloa/forbidden','当前主体无权读取或维护该员工的知识。')
  if(resourceId&&!fields.knowledge.map(id=>id.toLowerCase()).includes(resourceId))throw new WorkError('teloa/forbidden','该知识未绑定到当前员工。')
  return fields
 }
 private async binding(client:PoolClient,owner:string,roleId:string,resourceId:string):Promise<Binding|undefined>{return (await client.query('select * from teloa_employee_knowledge_bindings where owner_id=$1 and role_id=$2 and origin_resource_id=$3',[owner,roleId,resourceId])).rows[0]}
 private async indexState(client:PoolClient,actor:ResourceActor,resource:WorkResource):Promise<EmployeeKnowledgeDocument['indexState']>{
  const enrolled=(await client.query('select 1 from teloa_retrieval_enrollments where owner_id=$1 and source_id=$2',[actor.ownerId,resource.sourceId])).rowCount
  if(!enrolled)return 'not-enrolled'
  const profile=this.profile();if(!profile)return 'pending'
  const rows=(await client.query('select state from teloa_retrieval_indexes where owner_id=$1 and resource_id=$2 and resource_version=$3 and source_version=$4 and profile_hash=$5 and chunker=$6 order by created_at desc',[actor.ownerId,resource.id,resource.version,resource.sourceVersion,profile,retrievalChunker])).rows
  return rows.some(row=>row.state==='ready')?'ready':rows[0]?.state==='failed'?'failed':'pending'
 }
 /** 团队恢复只验证已有的固定正文；不写正文、不改当前采用，也不恢复旧撤权。 */
 async verifySelectionInTransaction(client:PoolClient,actor:ResourceActor,selection:EmployeeKnowledgeSelection,reattachingScope?:string):Promise<void>{
  // 团队恢复预览已经核对目标历史绑定；恢复新增绑定时，当前定义还没有该引用。
  authorizeResourceActor(actor,actor.ownerId,[],true);await this.role(client,actor,selection.roleId,undefined,false,undefined,reattachingScope)
  await employeeKnowledgeSelectionEvidence(client,actor.ownerId,selection)
  const resource=await this.resources.readFixedMetadataInTransaction(client,actor,selection.resourceId)
  if(selection.copy){
   const version=await this.knowledge.readRetainedVersionInTransaction(client,actor,createArchivedKnowledgeRead({ownerId:actor.ownerId,knowledgeId:selection.copy.knowledgeId,version:selection.copy.version,contentHash:resource.sourceVersion,bytes:selection.copy.bytes}))
   if(version.contentHash!==resource.sourceVersion||version.bytes!==selection.copy.bytes)throw corrupt()
  }else{
   const saved=(await client.query('select markdown,content_hash,bytes from teloa_employee_knowledge_baseline_contents where owner_id=$1 and resource_id=$2',[actor.ownerId,selection.resourceId])).rows[0]
   if(saved){if(typeof saved.markdown!=='string'||saved.content_hash!==resource.sourceVersion||hash(saved.markdown)!==resource.sourceVersion||Buffer.byteLength(saved.markdown)!==saved.bytes)throw corrupt()}
   else await this.resources.readFixedInTransaction(client,actor,selection.resourceId)
  }
 }
 private async current(client:PoolClient,actor:ResourceActor,roleId:string,resourceId:string,editingHead=false,selection?:EmployeeKnowledgeReadScope):Promise<EmployeeKnowledgeContent>{
  await this.role(client,actor,roleId,resourceId,false,selection)
  if(selection)await this.resources.readFixedMetadataInTransaction(client,actor,resourceId)
  const selected=(await employeeKnowledgeSelections(client,actor.ownerId,roleId,[resourceId])).get(resourceId)
  if(selected?.selection&&!editingHead){
   const selection=selected.selection
   if(selection.removed)throw new WorkError('teloa/not-found','该知识已停止采用。')
   for(const id of [...new Set([resourceId,selection.baselineResourceId,selection.resourceId])].sort())await this.resources.readFixedMetadataInTransaction(client,actor,id)
   const evidence=await employeeKnowledgeSelectionEvidence(client,actor.ownerId,selection)
   const capability=createEmployeeKnowledgeSelectionRead(actor.ownerId,roleId,[{originResourceId:resourceId,resourceId:selection.resourceId,revision:selected.revision}])
   const fixed=await this.resources.readFixedInTransaction(client,actor,selection.resourceId,capability)
   if(selection.copy&&Buffer.byteLength(fixed.text)!==selection.copy.bytes)throw corrupt()
   const value:EmployeeKnowledgeContent={roleId,resourceId,documentId:evidence.documentId,origin:evidence.origin,knowledgeId:selection.copy?.knowledgeId??null,title:fixed.resource.title,bodyVersion:selection.copy?.version??1,contentHash:fixed.resource.sourceVersion,bytes:Buffer.byteLength(fixed.text),resource:fixed.resource,editing:selection.copy?'employee-copy':'fork-on-write',indexState:await this.indexState(client,actor,fixed.resource),markdown:fixed.text,selectionRevision:selected.revision,editVersion:evidence.editVersion}
   if(!isEmployeeKnowledgeContent(value))throw corrupt();return value
  }
  if((await removedEmployeeKnowledgeReferences(client,actor.ownerId,roleId,[resourceId])).length)throw new WorkError('teloa/not-found','该知识已从当前包中移除；原执行快照仍保留。')
  const origin=(await client.query('select * from teloa_resources where owner_id=$1 and id=$2 for share',[actor.ownerId,resourceId])).rows[0]
  if(!origin||!isRecord(origin.spec))throw new WorkError('teloa/forbidden','员工知识来源不存在。')
  const binding=await this.binding(client,actor.ownerId,roleId,resourceId)
  const baseline=(await client.query('select * from teloa_employee_knowledge_baselines where owner_id=$1 and role_id=$2 and origin_resource_id=$3',[actor.ownerId,roleId,resourceId])).rows[0]
  if(binding){
   await mapping(client,actor.ownerId,roleId,[resourceId],false,{allowPending:true})
   const fixed=await this.resources.readFixedInTransaction(client,actor,binding.head_resource_id),head=(await client.query(`select i.current_version,v.content_hash,v.bytes,e.resource_id from teloa_knowledge_items i
    join teloa_knowledge_versions v on v.owner_id=i.owner_id and v.knowledge_id=i.id and v.number=i.current_version
    join teloa_employee_knowledge_versions e on e.owner_id=i.owner_id and e.role_id=$3 and e.origin_document_id=$4 and e.body_version=i.current_version
    where i.owner_id=$1 and i.id=$2`,[actor.ownerId,binding.knowledge_id,roleId,binding.origin_document_id])).rows[0]
   if(!head||head.content_hash!==fixed.resource.sourceVersion||head.resource_id!==fixed.resource.id||head.bytes!==Buffer.byteLength(fixed.text)||fixed.resource.sourceId!==markdownKnowledgeReferenceId(binding.knowledge_id))throw corrupt()
   const value:EmployeeKnowledgeContent={roleId,resourceId,documentId:binding.origin_document_id,knowledgeId:binding.knowledge_id,title:fixed.resource.title,bodyVersion:head.current_version,contentHash:fixed.resource.sourceVersion,bytes:Buffer.byteLength(fixed.text),resource:fixed.resource,origin:binding.origin,editing:'employee-copy',indexState:await this.indexState(client,actor,fixed.resource),markdown:fixed.text,...selected?{selectionRevision:selected.revision,editVersion:head.current_version}:{}}
   if(!isEmployeeKnowledgeContent(value))throw corrupt();return value
  }
  if(baseline)await mapping(client,actor.ownerId,roleId,[resourceId],false,{allowPending:true})
  const fixed=await this.resources.readFixedInTransaction(client,actor,baseline?.current_resource_id??resourceId)
  const other=(await client.query('select 1 from teloa_employee_knowledge_bindings where owner_id=$1 and role_id=$2 and origin_document_id=$3',[actor.ownerId,roleId,fixed.resource.sourceId])).rowCount
  if(other)throw new WorkError('teloa/conflict','该员工存在同一知识的多个资料投影，请先选择并整理原绑定。')
  const value:EmployeeKnowledgeContent={roleId,resourceId,documentId:baseline?.origin_document_id??fixed.resource.sourceId,knowledgeId:null,title:fixed.resource.title,bodyVersion:1,contentHash:fixed.resource.sourceVersion,bytes:Buffer.byteLength(fixed.text),resource:fixed.resource,origin:{resourceId,sourceId:fixed.resource.sourceId,sourceVersion:fixed.resource.sourceVersion},editing:'fork-on-write',indexState:await this.indexState(client,actor,fixed.resource),markdown:fixed.text,...selected?{selectionRevision:selected.revision,editVersion:1}:{}}
  if(!isEmployeeKnowledgeContent(value))throw corrupt();return value
 }
 async list(actor:ResourceActor,input:unknown,selection?:EmployeeKnowledgeReadScope):Promise<EmployeeKnowledgeDocument[]>{
  const row=exact(input,['roleId','requireReady']);if(!resourceId(row.roleId)||row.requireReady!==undefined&&row.requireReady!==true)throw bad()
  return this.tx(async client=>{
   const roleId=(row.roleId as string).toLowerCase(),fields=await this.role(client,actor,roleId,undefined,false,selection),values:EmployeeKnowledgeDocument[]=[]
   const ids=selection||row.requireReady===true?(await resolveRuntimeEmployeeKnowledge(client,actor.ownerId,{id:roleId,knowledge:fields.knowledge,scopes:fields.scopes},fields.knowledge,selection?{scopes:actor.scopeIds,omitOtherScopes:true}:undefined)).origins:await (async()=>{const removed=await removedEmployeeKnowledgeReferences(client,actor.ownerId,roleId,fields.knowledge);return fields.knowledge.filter(id=>!removed.includes(id))})()
   for(const resourceId of ids){const {markdown:_,...document}=await this.current(client,actor,roleId,resourceId.toLowerCase(),false,selection);values.push(document)}
   return values
  })
 }
 async read(actor:ResourceActor,input:unknown,selection?:EmployeeKnowledgeReadScope):Promise<EmployeeKnowledgeContent>{
  const row=target(input,['version']);if(row.version!==undefined&&!resourceVersion(row.version))throw bad()
  const current=await this.tx(client=>this.current(client,actor,row.roleId,row.resourceId,false,selection))
  if(row.version===undefined||row.version===current.bodyVersion)return current
  if(!current.knowledgeId)throw new WorkError('teloa/not-found','员工知识固定版本不存在。')
  if((await this.pool.query('select 1 from teloa_employee_knowledge_archives where owner_id=$1 and knowledge_id=$2',[actor.ownerId,current.knowledgeId])).rowCount)return (await this.readArchive(actor,{roleId:row.roleId,resourceId:row.resourceId,archiveId:current.knowledgeId,version:row.version})).document
  if(row.version>(current.editVersion??current.bodyVersion))throw new WorkError('teloa/not-found','员工知识固定版本不存在。')
  const version=await this.knowledge.readVersion(actor,{knowledgeId:current.knowledgeId,version:row.version})
  const fixed=await this.tx(async client=>{const found=(await client.query('select resource_id from teloa_employee_knowledge_versions where owner_id=$1 and role_id=$2 and origin_document_id=$3 and body_version=$4',[actor.ownerId,row.roleId,current.documentId,row.version])).rows[0];if(!found)throw corrupt();const resource=(await this.resources.readFixedInTransaction(client,actor,found.resource_id)).resource;return {resource,indexState:await this.indexState(client,actor,resource)}})
  return {...current,bodyVersion:version.version,contentHash:version.contentHash,bytes:version.bytes,markdown:version.markdown,...fixed}
 }
 async versions(actor:ResourceActor,input:unknown,selection?:EmployeeKnowledgeReadScope):Promise<EmployeeKnowledgeVersion[]>{
  const row=target(input)
  return this.tx(async client=>{const current=await this.current(client,actor,row.roleId,row.resourceId,false,selection);if(!current.knowledgeId)return [{version:1,contentHash:current.contentHash,bytes:current.bytes,createdAt:current.resource.createdAt,resourceId:current.resource.id}]
   const archived=(await client.query('select versions from teloa_employee_knowledge_archives where owner_id=$1 and knowledge_id=$2 and role_id=$3 and origin_resource_id=$4',[actor.ownerId,current.knowledgeId,row.roleId,row.resourceId])).rows[0]
   if(archived)return archived.versions.map((v:Record<string,any>)=>({version:v.body_version,contentHash:v.content_hash,bytes:v.bytes,createdAt:v.created_at,resourceId:v.resource_id}))
   const rows=(await client.query('select * from teloa_employee_knowledge_versions where owner_id=$1 and role_id=$2 and origin_document_id=$3 order by body_version',[actor.ownerId,row.roleId,current.documentId])).rows
   if(rows.length!==(current.editVersion??current.bodyVersion))throw corrupt()
   return rows.map(row=>({version:row.body_version,contentHash:row.content_hash,bytes:row.bytes,createdAt:row.created_at.toISOString(),resourceId:row.resource_id}))
  })
 }
 private async historyTarget(client:PoolClient,actor:ResourceActor,row:{roleId:string;resourceId:string}):Promise<void>{
  authorizeResourceActor(actor,actor.ownerId,[],true)
  await this.role(client,actor,row.roleId,row.resourceId)
  const effective=await mapping(client,actor.ownerId,row.roleId,[row.resourceId],false,{allowPending:true})
  if(effective.length!==1)throw new WorkError('teloa/not-found','该知识已从当前包中移除。')
  for(const id of new Set([row.resourceId,effective[0]!]))await this.resources.readFixedMetadataInTransaction(client,actor,id)
 }
 /** 历史摘要分页，不读取正文；不同导入批次使用独立 archiveId。 */
 async history(actor:ResourceActor,input:unknown):Promise<EmployeeKnowledgeHistory>{
  const row=target(input,['cursor','limit']),limit=row.limit===undefined?20:row.limit
  if(!Number.isSafeInteger(limit)||Number(limit)<1||Number(limit)>50||row.cursor!==undefined&&!isEmployeeKnowledgeHistoryCursor(row.cursor))throw bad()
  return this.tx(async client=>{
   await this.historyTarget(client,actor,row)
   const cursor=readEmployeeKnowledgeHistoryCursor(row.cursor)
   const anchor=cursor?(cursor.archiveKind==='employee-copy'?(await client.query(`select created_at from (${retainedEmployeeKnowledgeSql}) a where owner_id=$1 and role_id=$2 and origin_resource_id=$3 and knowledge_id=$4 and exists(select 1 from jsonb_array_elements(a.versions) v where v->>'body_version'=$5)`,[actor.ownerId,row.roleId,row.resourceId,cursor.archiveId,String(cursor.version)])).rows[0]:(await client.query(`select coalesce(ref.archived_at,r.created_at) as created_at from teloa_employee_knowledge_baseline_refs ref join teloa_resources r on r.owner_id=ref.owner_id and r.id=ref.resource_id where ref.owner_id=$1 and ref.role_id=$2 and ref.origin_resource_id=$3 and ref.resource_id=$4 and $5::integer=1`,[actor.ownerId,row.roleId,row.resourceId,cursor.archiveId,cursor.version])).rows[0]):undefined
   if(cursor&&!anchor)throw bad()
   // 兼容旧库：原包字节仍在内容仓。这里只取固定文件长度，点击正文时再验证并留存快照。
   const tables=new Set((await client.query("select name from unnest($1::text[]) name where to_regclass(name) is not null",
    [['teloa_industry_loads','teloa_industry_load_items','teloa_market_contents','teloa_market_files','teloa_market_knowledge_versions']])).rows.map(row=>row.name))
   const marketPresent=['teloa_industry_loads','teloa_industry_load_items','teloa_market_contents','teloa_market_files'].every(table=>tables.has(table))
   const prepared=tables.has('teloa_market_knowledge_versions')?`left join teloa_market_knowledge_versions prepared
    on prepared.owner_id=ref.owner_id and prepared.resource_id=ref.resource_id and prepared.file_hash=r.spec->>'sourceVersion'
    and r.spec->'scopeIds'=jsonb_build_array(prepared.scope)`:'left join lateral(select null::integer as bytes) prepared on true'
   const uuidPattern='[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}'
   const legacy=marketPresent?`left join lateral(select octet_length(f.bytes) as bytes from (select regexp_match(r.spec->>'sourceId','^industry_(${uuidPattern})_(${uuidPattern})$') ids) source
    join teloa_industry_loads l on l.id=(source.ids)[1]::uuid and l.owner_id=ref.owner_id
    join teloa_industry_load_items li on li.load_id=l.id and li.instance_id=(source.ids)[2]::uuid
    join teloa_market_contents mc on mc.owner_id=l.owner_id and mc.id=l.content_id and mc.content_hash=l.content_hash
    cross join lateral jsonb_array_elements(mc.provides) p join teloa_market_files f on f.content_id=mc.id and f.path=p->>'path'
    where saved.resource_id is null and li.kind='knowledge' and p->>'resourceId'=li.local_id and p->>'kind'='knowledge' and p->>'version'=li.version and f.file_hash=r.spec->>'sourceVersion' limit 1) legacy on true`:`left join lateral(select null::integer as bytes) legacy on true`
   const rows=(await client.query(`with history as(select 'employee-copy'::text as archive_kind,a.knowledge_id,a.created_at as archived_at,a.origin_document_id,v as version
    from (${retainedEmployeeKnowledgeSql}) a cross join lateral jsonb_array_elements(a.versions) v
    join teloa_knowledge_items i on i.owner_id=a.owner_id and i.id=a.knowledge_id
    join teloa_resources r on r.owner_id=a.owner_id and r.id=(v->>'resource_id')::uuid
    where a.owner_id=$1 and a.role_id=$2 and a.origin_resource_id=$3 and i.scope_ids <@ $4::jsonb and r.spec->'scopeIds' <@ $4::jsonb and r.status='active'
    and not exists(select 1 from teloa_employee_knowledge_source_retirements d where d.owner_id=r.owner_id and d.source_id=r.spec->>'sourceId' and d.source_version=r.spec->>'sourceVersion')
    union all select 'package-baseline',ref.resource_id,coalesce(ref.archived_at,r.created_at),b.origin_document_id,
     jsonb_build_object('owner_id',ref.owner_id,'role_id',ref.role_id,'origin_document_id',b.origin_document_id,'body_version',1,'content_hash',r.spec->>'sourceVersion','bytes',coalesce(saved.bytes,prepared.bytes,legacy.bytes),'created_at',r.created_at,'resource_id',r.id)
    from teloa_employee_knowledge_baseline_refs ref join teloa_employee_knowledge_baselines b on b.owner_id=ref.owner_id and b.role_id=ref.role_id and b.origin_resource_id=ref.origin_resource_id
    join teloa_resources r on r.owner_id=ref.owner_id and r.id=ref.resource_id
    left join teloa_employee_knowledge_baseline_contents saved on saved.owner_id=ref.owner_id and saved.resource_id=ref.resource_id
    ${prepared}
    ${legacy}
    where ref.owner_id=$1 and ref.role_id=$2 and ref.origin_resource_id=$3 and ref.resource_id<>b.current_resource_id and r.status='active' and r.spec->'scopeIds' <@ $4::jsonb
    and coalesce(saved.bytes,prepared.bytes,legacy.bytes) is not null
    and not exists(select 1 from teloa_employee_knowledge_source_retirements d where d.owner_id=r.owner_id and d.source_id=r.spec->>'sourceId' and d.source_version=r.spec->>'sourceVersion'))
    select * from history where ($5::timestamptz is null or (archived_at,archive_kind,knowledge_id,(version->>'body_version')::integer)<($5::timestamptz,$9::text,$6::uuid,$7::integer))
    order by archived_at desc,archive_kind desc,knowledge_id desc,(version->>'body_version')::integer desc limit $8`,[actor.ownerId,row.roleId,row.resourceId,JSON.stringify(actor.scopeIds),anchor?.created_at??null,cursor?.archiveId??null,cursor?.version??null,Number(limit)+1,cursor?.archiveKind??null])).rows
   const versions=rows.slice(0,Number(limit)).map(value=>{
    const v=value.version
    if(!isRecord(v)||v.owner_id!==actor.ownerId||v.role_id!==row.roleId||v.origin_document_id!==value.origin_document_id)throw corrupt()
    const version={archiveKind:value.archive_kind,archiveId:value.knowledge_id,archivedAt:value.archived_at.toISOString(),version:v.body_version,contentHash:v.content_hash,bytes:v.bytes,createdAt:v.created_at,resourceId:v.resource_id}
    if(!isEmployeeKnowledgeArchiveVersion(version))throw corrupt();return version
   })
   const last=versions.at(-1),result={roleId:row.roleId,resourceId:row.resourceId,versions,nextCursor:rows.length>Number(limit)&&last?employeeKnowledgeHistoryKey(last):null}
   if(!isEmployeeKnowledgeHistory(result))throw corrupt();return result
  })
 }
 private async baselineReference(client:PoolClient,actor:ResourceActor,row:{roleId:string;resourceId:string;archiveId:string;version:number}){
  await this.historyTarget(client,actor,row)
  if(row.version!==1)throw new WorkError('teloa/not-found','包原版本不存在。')
  const reference=(await client.query(`select b.origin_document_id,coalesce(ref.archived_at,r.created_at) as archived_at from teloa_employee_knowledge_baseline_refs ref
   join teloa_employee_knowledge_baselines b on b.owner_id=ref.owner_id and b.role_id=ref.role_id and b.origin_resource_id=ref.origin_resource_id
   join teloa_resources r on r.owner_id=ref.owner_id and r.id=ref.resource_id
   where ref.owner_id=$1 and ref.role_id=$2 and ref.origin_resource_id=$3 and ref.resource_id=$4 and ref.resource_id<>b.current_resource_id`,[actor.ownerId,row.roleId,row.resourceId,row.archiveId])).rows[0]
  if(!reference)throw new WorkError('teloa/not-found','该员工的包原版本不存在。')
  const resource=await this.resources.readFixedMetadataInTransaction(client,actor,row.archiveId)
  if((await client.query('select 1 from teloa_employee_knowledge_source_retirements where owner_id=$1 and source_id=$2 and source_version=$3',[actor.ownerId,resource.sourceId,resource.sourceVersion])).rowCount)throw new WorkError('teloa/resource-withdrawn','包原版本来源已撤回。')
  let saved=(await client.query('select content_hash,bytes,markdown from teloa_employee_knowledge_baseline_contents where owner_id=$1 and resource_id=$2',[actor.ownerId,row.archiveId])).rows[0]
  if(!saved){
   const fixed=await this.resources.readFixedInTransaction(client,actor,row.archiveId),bytes=Buffer.byteLength(fixed.text)
   if(bytes<1||bytes>2*1024*1024)throw corrupt()
   await client.query('insert into teloa_employee_knowledge_baseline_contents values($1,$2,$3,$4,$5,$6) on conflict do nothing',[actor.ownerId,row.archiveId,resource.sourceVersion,fixed.text,bytes,this.identity.now()])
   saved={content_hash:resource.sourceVersion,bytes,markdown:fixed.text}
  }
  if(typeof saved.markdown!=='string'||saved.content_hash!==resource.sourceVersion||hash(saved.markdown)!==saved.content_hash||Buffer.byteLength(saved.markdown)!==saved.bytes)throw corrupt()
  return {resource,markdown:saved.markdown,documentId:reference.origin_document_id,version:{archiveKind:'package-baseline' as const,archiveId:row.archiveId,archivedAt:reference.archived_at.toISOString(),version:1,contentHash:saved.content_hash,bytes:saved.bytes,createdAt:resource.createdAt,resourceId:resource.id}}
 }
 private async archiveReference(client:PoolClient,actor:ResourceActor,row:{roleId:string;resourceId:string;archiveId:string;version:number}){
  await this.historyTarget(client,actor,row)
  const archive=(await client.query(`select a.*,i.scope_ids from (${retainedEmployeeKnowledgeSql}) a join teloa_knowledge_items i on i.owner_id=a.owner_id and i.id=a.knowledge_id where a.owner_id=$1 and a.role_id=$2 and a.origin_resource_id=$3 and a.knowledge_id=$4`,[actor.ownerId,row.roleId,row.resourceId,row.archiveId])).rows[0]
  if(!archive)throw new WorkError('teloa/not-found','该员工的导入前历史不存在。')
  if(!Array.isArray(archive.scope_ids)||archive.scope_ids.some((scope:unknown)=>typeof scope!=='string'))throw corrupt()
  authorizeResourceActor(actor,actor.ownerId,archive.scope_ids)
  const binding=archive.binding as Binding
  if(!isRecord(binding)||binding.owner_id!==actor.ownerId||binding.role_id!==row.roleId||binding.origin_resource_id!==row.resourceId||binding.knowledge_id!==row.archiveId||binding.origin_document_id!==archive.origin_document_id||!Array.isArray(archive.versions))throw corrupt()
  const matches=archive.versions.filter((v:unknown)=>isRecord(v)&&v.body_version===row.version)
  if(!matches.length)throw new WorkError('teloa/not-found','导入前历史版本不存在。')
  if(matches.length!==1)throw corrupt()
  const v=matches[0],version={archiveId:row.archiveId,archivedAt:archive.created_at.toISOString(),version:v.body_version,contentHash:v.content_hash,bytes:v.bytes,createdAt:v.created_at,resourceId:v.resource_id}
  if(!isEmployeeKnowledgeArchiveVersion(version)||v.owner_id!==actor.ownerId||v.role_id!==row.roleId||v.origin_document_id!==binding.origin_document_id)throw corrupt()
  const resource=await this.resources.readFixedMetadataInTransaction(client,actor,version.resourceId)
  if((await client.query('select 1 from teloa_employee_knowledge_source_retirements where owner_id=$1 and source_id=$2 and source_version=$3',[actor.ownerId,resource.sourceId,resource.sourceVersion])).rowCount)throw new WorkError('teloa/resource-withdrawn','历史资料来源已撤回。')
  if(resource.sourceVersion!==version.contentHash||!isRecord(binding.origin)||binding.origin.resourceId!==row.resourceId||!(resource.sourceId===markdownKnowledgeReferenceId(row.archiveId)||row.version===1&&resource.sourceId===binding.origin.sourceId&&resource.sourceVersion===binding.origin.sourceVersion))throw corrupt()
  return {binding,version,resource}
 }
 async readArchive(actor:ResourceActor,input:unknown):Promise<EmployeeKnowledgeArchiveContent>{
  const row=target(input,['archiveId','version','archiveKind']);if(!resourceId(row.archiveId)||!resourceVersion(row.version)||row.archiveKind!==undefined&&!isEmployeeKnowledgeArchiveKind(row.archiveKind))throw bad()
  const fixed={roleId:row.roleId,resourceId:row.resourceId,archiveId:row.archiveId.toLowerCase(),version:row.version}
  return this.tx(async client=>{
   if(row.archiveKind==='package-baseline'){
    const {resource,markdown,documentId,version}=await this.baselineReference(client,actor,fixed)
    const result:EmployeeKnowledgeArchiveContent={archiveKind:'package-baseline',archiveId:fixed.archiveId,archivedAt:version.archivedAt,document:{roleId:row.roleId,resourceId:row.resourceId,documentId,knowledgeId:null,title:resource.title,bodyVersion:1,contentHash:version.contentHash,bytes:version.bytes,resource,origin:{resourceId:row.resourceId,sourceId:resource.sourceId,sourceVersion:resource.sourceVersion},editing:'fork-on-write',indexState:'not-enrolled',markdown}}
    if(!isEmployeeKnowledgeArchiveContent(result))throw corrupt();return result
   }
   const {binding,version,resource}=await this.archiveReference(client,actor,fixed)
   const body=await this.knowledge.readRetainedVersionInTransaction(client,actor,createArchivedKnowledgeRead({ownerId:actor.ownerId,knowledgeId:fixed.archiveId,version:fixed.version,contentHash:version.contentHash,bytes:version.bytes}))
   const result:EmployeeKnowledgeArchiveContent={archiveKind:'employee-copy',archiveId:fixed.archiveId,archivedAt:version.archivedAt,document:{roleId:row.roleId,resourceId:row.resourceId,documentId:binding.origin_document_id,knowledgeId:fixed.archiveId,title:resource.title,bodyVersion:fixed.version,contentHash:version.contentHash,bytes:version.bytes,resource,origin:binding.origin,editing:'employee-copy',indexState:'not-enrolled',markdown:body.markdown}}
   if(!isEmployeeKnowledgeArchiveContent(result))throw corrupt();return result
  })
 }
 async status(actor:ResourceActor,input:unknown):Promise<EmployeeKnowledgeRevision|null>{
  authorizeResourceActor(actor);const row=exact(input,['requestId']);if(!resourceId(row.requestId))throw bad()
  return this.tx(async client=>{const prior=(await client.query('select * from teloa_employee_knowledge_operations where owner_id=$1 and request_id=$2',[actor.ownerId,row.requestId])).rows[0];if(!prior)return null
   await this.current(client,actor,prior.role_id,prior.origin_resource_id)
   return this.assertReceiptCurrent(client,prior.result,{...actor,requestId:(row.requestId as string).toLowerCase(),roleId:prior.role_id,resourceId:prior.origin_resource_id})
  })
 }
 private async mutate(actor:ResourceActor,input:unknown,operation:'revise'|'restore',beforeCommit?:()=>Promise<void>):Promise<EmployeeKnowledgeRevision>{
  authorizeResourceActor(actor,actor.ownerId,[],true)
  await beforeCommit?.()
  const row=target(input,['requestId','expectedBodyVersion','expectedContentHash','expectedSelectionRevision','expectedEditVersion',...(operation==='revise'?['markdown']:['restoreVersion','archiveId','archiveKind'])])
  if(!resourceId(row.requestId)||!resourceVersion(row.expectedBodyVersion)||!digest(row.expectedContentHash)||(operation==='restore'&&!resourceVersion(row.restoreVersion)))throw bad()
  if((row.expectedSelectionRevision!==undefined||row.expectedEditVersion!==undefined)&&(!resourceVersion(row.expectedSelectionRevision)||!resourceVersion(row.expectedEditVersion)))throw bad()
  if(row.archiveId!==undefined){if(!resourceId(row.archiveId))throw bad();row.archiveId=row.archiveId.toLowerCase()}
  if(row.archiveKind!==undefined&&(!isEmployeeKnowledgeArchiveKind(row.archiveKind)||row.archiveId===undefined))throw bad()
  const markdown=operation==='revise'?normalizePasteMarkdown(row.markdown):undefined
  const requestId=row.requestId.toLowerCase(),spec={operation,roleId:row.roleId,resourceId:row.resourceId,expectedBodyVersion:row.expectedBodyVersion,expectedContentHash:row.expectedContentHash,...row.expectedSelectionRevision!==undefined?{expectedSelectionRevision:row.expectedSelectionRevision,expectedEditVersion:row.expectedEditVersion}:{},...(operation==='revise'?{contentHash:hash(markdown!)}:{restoreVersion:row.restoreVersion,...(row.archiveId?{archiveId:row.archiveId}:{}),...(row.archiveKind?{archiveKind:row.archiveKind}:{})})}
  const replay=()=>this.tx(async client=>{const prior=(await client.query('select result,request_spec=$3::jsonb as same_request from teloa_employee_knowledge_operations where owner_id=$1 and request_id=$2',[actor.ownerId,requestId,JSON.stringify(spec)])).rows[0];if(!prior)return null;if(!prior.same_request)throw new WorkError('teloa/conflict','同一请求 ID 不能保存另一份员工知识修改。');await this.current(client,actor,row.roleId,row.resourceId);const receipt=await this.assertReceiptCurrent(client,prior.result,{...actor,requestId,roleId:row.roleId,resourceId:row.resourceId});await beforeCommit?.();return receipt})
  const prior=await replay()
  if(prior)return prior
  const selected=await this.read(actor,{roleId:row.roleId,resourceId:row.resourceId})
  const matches=(value:EmployeeKnowledgeContent)=>value.bodyVersion===row.expectedBodyVersion&&value.contentHash===row.expectedContentHash&&value.selectionRevision===row.expectedSelectionRevision&&value.editVersion===row.expectedEditVersion
  if(!matches(selected)){const concurrent=await replay();if(concurrent)return concurrent;throw conflict()}
  const current=selected.selectionRevision?await this.tx(client=>this.current(client,actor,row.roleId,row.resourceId,true)):selected
  const archive=row.archiveId?{roleId:row.roleId,resourceId:row.resourceId,archiveId:row.archiveId as string,version:row.restoreVersion as number,...(row.archiveKind?{archiveKind:row.archiveKind as EmployeeKnowledgeArchiveKind}:{})}:undefined
  const nextMarkdown=operation==='revise'?markdown!:archive?(await this.readArchive(actor,archive)).document.markdown:(await this.read(actor,{roleId:row.roleId,resourceId:row.resourceId,version:row.restoreVersion})).markdown
  let configurationChange:TeamConfigurationChangeSet=[]
  const prepare=async(client:PoolClient)=>{
   configurationChange=await beginTeamConfigurationChange(client,actor.ownerId,await teamConfigurationEmployeeScopes(client,actor.ownerId,[row.roleId]))
   const fields=await this.role(client,actor,row.roleId,row.resourceId,true)
   await assertTeamConfigurationChangeScopes(client,actor.ownerId,fields.kind==='employee'?fields.scopes:[],configurationChange)
   const selectionRevision=(await employeeKnowledgeSelections(client,actor.ownerId,row.roleId,[row.resourceId])).get(row.resourceId)?.revision
   if(selectionRevision!==selected.selectionRevision)throw conflict()
   if(selected.selectionRevision){const actual=await this.current(client,actor,row.roleId,row.resourceId);if(!matches(actual))throw conflict()}
  }
  const publish=async(client:PoolClient,saved:PasteKnowledge):Promise<EmployeeKnowledgeRevision>=>{
   await this.role(client,actor,row.roleId,row.resourceId,true)
   await assertImportReady(client,actor.ownerId,row.roleId,[row.resourceId])
   await client.query('select pg_advisory_xact_lock(hashtextextended($1,0))',[JSON.stringify(['employee-knowledge',actor.ownerId,row.roleId,current.documentId])])
   const prior=(await client.query('select result,request_spec=$3::jsonb as same_request from teloa_employee_knowledge_operations where owner_id=$1 and request_id=$2',[actor.ownerId,requestId,JSON.stringify(spec)])).rows[0]
   if(prior){if(!prior.same_request)throw new WorkError('teloa/conflict','同一请求 ID 不能保存另一份员工知识修改。');const receipt=await this.assertReceiptCurrent(client,prior.result,{...actor,requestId,roleId:row.roleId,resourceId:row.resourceId});await beforeCommit?.();return receipt}
   const binding=await this.binding(client,actor.ownerId,row.roleId,row.resourceId)
   if(current.knowledgeId?(binding?.knowledge_id!==current.knowledgeId):binding!==undefined)throw conflict()
   // 行锁之后再核对原资料可读；发布不能越过并发权限撤回。
   const baseline=(await client.query('select current_resource_id from teloa_employee_knowledge_baselines where owner_id=$1 and role_id=$2 and origin_resource_id=$3',[actor.ownerId,row.roleId,row.resourceId])).rows[0]
   const origin=await this.resources.readFixedInTransaction(client,actor,baseline?.current_resource_id??row.resourceId)
   if(origin.resource.sourceId!==current.origin.sourceId||origin.resource.sourceVersion!==current.origin.sourceVersion)throw conflict()
   if(binding)await resolveEmployeeKnowledgeReferences(client,actor.ownerId,row.roleId,[row.resourceId])
   // 恢复只复制固定正文。提交前重新检查来源撤回，不能恢复旧授权或旧绑定。
   if(archive){const source=archive.archiveKind==='package-baseline'?await this.baselineReference(client,actor,archive):await this.archiveReference(client,actor,archive);if(source.version.contentHash!==hash(nextMarkdown))throw corrupt()}
   const resource=await this.resources.publishEmployeeKnowledgeInTransaction(client,actor,{title:saved.item.title,sourceId:markdownKnowledgeReferenceId(saved.item.id),sourceVersion:saved.version.contentHash,scopeIds:saved.item.scopeIds}),now=this.identity.now()
   if(!binding){
    await client.query('insert into teloa_employee_knowledge_bindings(owner_id,role_id,origin_resource_id,origin_document_id,knowledge_id,head_resource_id,origin,created_at,updated_at) values($1,$2,$3,$4,$5,$6,$7,$8,$8)',[actor.ownerId,row.roleId,row.resourceId,current.documentId,saved.item.id,resource.id,JSON.stringify(current.origin),now])
    const initial=(await client.query('select content_hash,bytes,created_at from teloa_knowledge_versions where owner_id=$1 and knowledge_id=$2 and number=1',[actor.ownerId,saved.item.id])).rows[0]
    if(!initial)throw corrupt()
    // 导入原件可能使用 BOM/CRLF；受管 Markdown 规范化后的首版本也必须有匹配摘要的固定资源。
    const baseline=initial.content_hash===current.contentHash&&initial.bytes===current.bytes?current.resource:await this.resources.publishEmployeeKnowledgeInTransaction(client,actor,{title:saved.item.title,sourceId:markdownKnowledgeReferenceId(saved.item.id),sourceVersion:initial.content_hash,scopeIds:saved.item.scopeIds})
    await client.query('insert into teloa_employee_knowledge_versions values($1,$2,$3,1,$4,$5,$6,$7)',[actor.ownerId,row.roleId,current.documentId,baseline.id,initial.content_hash,initial.bytes,initial.created_at])
   }
   else await client.query('update teloa_employee_knowledge_bindings set head_resource_id=$4,updated_at=$5 where owner_id=$1 and role_id=$2 and origin_document_id=$3',[actor.ownerId,row.roleId,current.documentId,resource.id,now])
   await client.query('insert into teloa_employee_knowledge_versions values($1,$2,$3,$4,$5,$6,$7,$8)',[actor.ownerId,row.roleId,current.documentId,saved.version.version,resource.id,saved.version.contentHash,saved.version.bytes,saved.version.createdAt])
   await clearEmployeeKnowledgeSelections(client,actor.ownerId,[row.roleId],[row.resourceId],now)
   // 登记持久化检索意图；重启后仍由原索引协调器发现 pending 并继续建立。
   await client.query('insert into teloa_retrieval_enrollments(owner_id,source_id,created_at) select $1,$2,$3 where exists(select 1 from teloa_retrieval_enrollments where owner_id=$1 and source_id=$4) on conflict do nothing',[actor.ownerId,resource.sourceId,now,current.origin.sourceId])
   const document:EmployeeKnowledgeContent={...current,knowledgeId:saved.item.id,bodyVersion:saved.version.version,contentHash:saved.version.contentHash,bytes:saved.version.bytes,resource,editing:'employee-copy',indexState:await this.indexState(client,actor,resource),markdown:saved.version.markdown,...selected.selectionRevision?{selectionRevision:selected.selectionRevision+1,editVersion:saved.version.version}:{}}
   const result:EmployeeKnowledgeRevision={requestId,operation,forked:!binding,document}
   if(!isEmployeeKnowledgeRevision(result))throw corrupt()
   await client.query('insert into teloa_employee_knowledge_operations values($1,$2,$3,$4,$5,$6,$7)',[actor.ownerId,requestId,row.roleId,row.resourceId,JSON.stringify(spec),JSON.stringify(result),now])
   await finishTeamConfigurationChange(client,configurationChange,{kind:operation==='restore'?'knowledge-restore':'knowledge-edit',requestId},now)
   await beforeCommit?.();return result
  }
  if(!current.knowledgeId)return (await this.knowledge.forkWithTransaction(actor,{requestId,title:current.title,category:'reference',topics:[],scopeIds:current.resource.scopeIds,initialMarkdown:current.markdown,markdown:nextMarkdown},publish,prepare)).value
  return (await this.knowledge.reviseWithTransaction(actor,{requestId,knowledgeId:current.knowledgeId,expectedVersion:current.bodyVersion,markdown:nextMarkdown},publish,prepare)).value
 }
 async revise(actor:ResourceActor,input:unknown,beforeCommit?:()=>Promise<void>){return this.mutate(actor,input,'revise',beforeCommit)}
 async restore(actor:ResourceActor,input:unknown,beforeCommit?:()=>Promise<void>){return this.mutate(actor,input,'restore',beforeCommit)}
}
