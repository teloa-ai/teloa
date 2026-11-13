import type {Pool,PoolClient} from 'pg'
import {marketKnowledgeSourcePrefix,WorkError} from '@teloa/contract'
import {teamPurgeManifestEvidenceHash as hash,type TeamPurgeDatabaseRow,type TeamPurgeManagedFile,type TeamPurgeManifest} from './team-purge-manifests.ts'
import {teamConfigurationInstanceTables} from './team-configuration-package-instances.ts'

const adoptionReceipt=`exists(select 1 from jsonb_array_elements(t.receipt->'results') r where r->>'loadId' in(select id::text from loads))`
const outsideAdoptionReceipt=`exists(select 1 from jsonb_array_elements(t.receipt->'results') r where r->>'loadId' not in(select id::text from loads))`
const ownedLoad='t.load_id in(select id from loads)'
const ownedKnowledge='t.resource_id in(select id from knowledge_resources)'
const markdown='t.knowledge_id in(select id from markdown_items)'
const knowledgeRefs=[
 {table:'teloa_knowledge_adoption_requests',keys:['owner_id','request_id'],scope:adoptionReceipt+' and not '+outsideAdoptionReceipt},
 {table:'teloa_package_knowledge_adoption_history',keys:['owner_id','load_id','item_instance_id','revision'],scope:ownedLoad},
 {table:'teloa_package_knowledge_adoptions',keys:['owner_id','load_id','item_instance_id'],scope:ownedLoad},
 {table:'teloa_industry_knowledge_requests',keys:['owner_id','request_id'],scope:'t.instance_id in(select id from knowledge_instances)'},
 {table:'teloa_industry_knowledge_instances',keys:['id'],scope:'t.id in(select id from knowledge_instances)'},
 {table:'teloa_market_knowledge_preparations',keys:['owner_id','request_id'],scope:"t.request_spec->>'scope'=$2 and t.receipt->>'scope'=$2"},
 {table:'teloa_market_knowledge_versions',keys:['owner_id','scope','library_entry_id'],scope:'t.scope=$2'},
 {table:'teloa_resource_adoptions',keys:['owner_id','request_id','position'],scope:'t.target_scope=$2'},
 {table:'teloa_employee_knowledge_source_retirements',keys:['owner_id','source_id','source_version'],scope:ownedLoad+' and '+ownedKnowledge},
 {table:'teloa_knowledge_resource_revisions',keys:['owner_id','request_id'],scope:markdown},
 {table:'teloa_knowledge_copies',keys:['owner_id','request_id'],scope:markdown},
 {table:'teloa_local_knowledge_copies',keys:['owner_id','request_id'],scope:markdown},
 {table:'teloa_knowledge_directory_operations',keys:['owner_id','request_id'],scope:"t.result#>>'{node,id}' in(select id from knowledge_nodes)"},
] as const
const knowledgeStorage=[
 {table:'teloa_employee_knowledge_baseline_contents',keys:['owner_id','resource_id'],scope:ownedKnowledge},
 {table:'teloa_resource_drafts',keys:['id'],scope:"t.spec->'scopeIds'=jsonb_build_array($2::text) and exists(select 1 from knowledge_origins k where k.source_id in(t.spec->>'sourceId',lower(t.spec->>'sourceId')))"},
 {table:'teloa_retrieval_chunks',keys:['index_id','ordinal'],scope:'t.index_id in(select id from knowledge_indexes)'},
 {table:'teloa_retrieval_indexes',keys:['id'],scope:ownedKnowledge},
 {table:'teloa_retrieval_enrollments',keys:['owner_id','source_id'],scope:`t.source_id in(select source_id from knowledge_origins) and not exists(
  select 1 from teloa_resources r where r.owner_id=$1 and r.spec->>'sourceId'=t.source_id and r.id not in(select id from knowledge_resources)) and not exists(
  select 1 from teloa_retrieval_indexes i where i.owner_id=$1 and i.source_id=t.source_id and i.resource_id not in(select id from knowledge_resources))`},
 {table:'teloa_resources',keys:['id'],scope:'t.id in(select id from knowledge_resources)'},
 {table:'teloa_knowledge_revision_requests',keys:['owner_id','request_id'],scope:markdown},
 {table:'teloa_knowledge_versions',keys:['owner_id','knowledge_id','number'],scope:markdown},
 {table:'teloa_knowledge_node_business_owners',keys:['owner_id','node_id'],scope:'t.scope_id=$2 and t.node_id in(select id from knowledge_nodes)'},
 {table:'teloa_knowledge_nodes',keys:['owner_id','id'],scope:'t.id in(select id from knowledge_nodes)'},
 {table:'teloa_knowledge_items',keys:['owner_id','id'],scope:'t.id in(select id from markdown_items)'},
 {table:'teloa_knowledge_sources',keys:['owner_id','id'],scope:'t.id in(select source_id from markdown_items)'},
] as const
const instanceRequests=[
 ['teloa_industry_data_source_instances','teloa_industry_data_source_create_requests','teloa_industry_data_source_authorize_requests'],
 ['teloa_industry_execution_tool_instances','teloa_industry_execution_tool_create_requests','teloa_industry_execution_tool_authorize_requests'],
 ['teloa_industry_mcp_instances','teloa_industry_mcp_create_requests','teloa_industry_mcp_connect_requests'],
 ['teloa_industry_plugin_instances','teloa_industry_plugin_create_requests','teloa_industry_plugin_install_requests'],
] as const
// Order follows the load history foreign keys. Source contents and library entries are shared.
const tables=[
 {table:'teloa_industry_load_restorations',keys:['load_id'],scope:'t.scope=$2 and t.load_id in (select id from loads) and t.source_load_id in (select id from loads)'},
 {table:'teloa_application_adoption_requests',keys:['owner_id','request_id'],scope:adoptionReceipt+' and not '+outsideAdoptionReceipt},
 {table:'teloa_application_adoption_lineage',keys:['owner_id','load_id','item_instance_id'],scope:'t.load_id in (select id from loads) and t.from_load_id in (select id from loads)'},
 {table:'teloa_application_adoption_history',keys:['owner_id','load_id','item_instance_id','revision'],scope:'t.load_id in (select id from loads)'},
 {table:'teloa_application_adoptions',keys:['owner_id','load_id','item_instance_id'],scope:'t.load_id in (select id from loads)'},
 {table:'teloa_skill_adoption_history_refs',keys:['owner_id','request_id','installation_id'],scope:'t.request_id in(select request_id from skill_requests)'},
 {table:'teloa_skill_adoption_requests',keys:['owner_id','request_id'],scope:'t.request_id in(select request_id from skill_requests)'},
 {table:'teloa_skill_install_requests',keys:['owner_id','request_id'],scope:"t.resolved_source->>'loadId' in(select id::text from loads)"},
 {table:'teloa_skill_install_usages',keys:['owner_id','load_id','item_instance_id'],scope:'t.load_id in(select id from loads)'},
 {table:'teloa_business_skill_edits',keys:['owner_id','request_id'],scope:'t.scope=$2'},
 ...instanceRequests.flatMap(([instance,...requests])=>[
  ...requests.map(table=>({table,keys:['owner_id','request_id'],scope:`t.instance_id in(select id from ${instance} where owner_id=$1 and load_id in(select id from loads))`})),
  {table:instance,keys:['id'],scope:"t.load_id in(select id from loads) and t.state='detached' and t.scope=$2"},
 ]),
 ...knowledgeRefs,
 {table:'teloa_industry_role_requests',keys:['owner_id','request_id'],scope:'t.instance_id in (select id from role_instances)'},
 {table:'teloa_industry_role_instances',keys:['id'],scope:'t.id in (select id from role_instances)'},
 {table:'teloa_industry_load_request_repairs',keys:['owner_id','request_id'],scope:'t.original_load_id in (select id from loads) or t.corrected_load_id in (select id from loads)'},
 {table:'teloa_industry_load_upgrade_requests',keys:['owner_id','request_id'],scope:'t.load_id in (select id from loads) or t.successor_load_id in (select id from loads)'},
 {table:'teloa_industry_upgrade_plans',keys:['owner_id','successor_load_id'],scope:'t.load_id in (select id from loads) or t.successor_load_id in (select id from loads)'},
 {table:'teloa_industry_load_requests',keys:['owner_id','request_id'],scope:'t.load_id in (select id from loads)'},
 {table:'teloa_industry_load_unload_requests',keys:['owner_id','request_id'],scope:'t.load_id in (select id from loads)'},
 {table:'teloa_market_team_adoption_requests',keys:['owner_id','request_id'],scope:'t.scope=$2'},
 {table:'teloa_industry_automatic_update_policies',keys:['owner_id','scope','package_key','revision'],scope:'t.scope=$2'},
 {table:'teloa_industry_load_items',keys:['load_id','local_id'],scope:'t.load_id in (select id from loads)'},
 {table:'teloa_industry_loads',keys:['id'],scope:'t.scope=$2'},
] as const
export const teamPurgePackageHistoryTables=[
 'teloa_industry_load_restorations','teloa_industry_upgrade_plans','teloa_application_adoption_requests','teloa_application_adoption_lineage','teloa_application_adoption_history','teloa_application_adoptions',
 'teloa_package_knowledge_adoption_history','teloa_package_knowledge_adoptions','teloa_knowledge_adoption_requests','teloa_market_knowledge_preparations','teloa_market_knowledge_versions',
 'teloa_employee_knowledge_baseline_contents','teloa_employee_knowledge_source_retirements','teloa_resource_adoptions',
 'teloa_knowledge_resource_revisions','teloa_knowledge_copies','teloa_local_knowledge_copies','teloa_knowledge_directory_operations','teloa_knowledge_revision_requests','teloa_knowledge_versions',
] as const
const resourceRoot=knowledgeStorage.find(item=>item.table==='teloa_resources')!
const root=`with loads as materialized(select id from public.teloa_industry_loads where owner_id=$1 and scope=$2),
 items as materialized(select load_id,instance_id,kind from teloa_industry_load_items where load_id in(select id from loads)),
 skill_requests as materialized(select request_id from teloa_skill_adoption_requests t where owner_id=$1 and ${adoptionReceipt} and not ${outsideAdoptionReceipt}),
 role_instances as materialized(select id from public.teloa_industry_role_instances where owner_id=$1 and load_id in(select id from loads)),
 knowledge_instances as materialized(select k.* from teloa_industry_knowledge_instances k where k.owner_id=$1 and k.load_id in(select id from loads)),
 markdown_items as materialized(select id,source_id,workspace_id from teloa_knowledge_items where owner_id=$1 and scope_ids=jsonb_build_array($2::text)),
 markdown_nodes as materialized(select id from teloa_knowledge_nodes where owner_id=$1 and knowledge_id in(select id from markdown_items)),
 business_folders as materialized(select n.id,n.space_id,n.parent_id from teloa_knowledge_node_business_owners o
  join teloa_knowledge_nodes n on n.owner_id=o.owner_id and n.id=o.node_id where o.owner_id=$1 and o.scope_id=$2 and n.node_type='folder'),
 knowledge_nodes as materialized(select id from markdown_nodes union all select id from business_folders),
 knowledge_origins as materialized(select 'industry_'||load_id::text||'_'||instance_id::text source_id from items where kind='knowledge'
  union select '${marketKnowledgeSourcePrefix}'||resource_id::text from teloa_market_knowledge_versions where owner_id=$1 and scope=$2
  union select source_id from teloa_resource_adoptions where owner_id=$1 and target_scope=$2
  union select 'knowledge_'||id::text from markdown_items),
 knowledge_resources as materialized(select r.id from teloa_resources r where r.owner_id=$1 and r.spec->'scopeIds'=jsonb_build_array($2::text)
  and (r.spec->>'sourceId' in(select source_id from knowledge_origins) or lower(r.spec->>'sourceId') in(select 'knowledge_'||id::text from markdown_items))),
 knowledge_indexes as materialized(select id,state from teloa_retrieval_indexes where owner_id=$1 and resource_id in(select id from knowledge_resources))`
const allTables=[...tables,...knowledgeStorage]
type Table=typeof allTables[number]
const fixed=new Set<string>(allTables.map(item=>item.table))
const conflict=()=>new WorkError('teloa/version-conflict','原归档团队的业务包记录已经变化，请核对原清单。')
const ownerClause=(table:string)=>['teloa_industry_load_items','teloa_retrieval_chunks'].includes(table)?'true':'t.owner_id=$1'
const sqlHash="encode(sha256(convert_to(to_jsonb(t)::text,'UTF8')),'hex')"
const mentionsKnowledge=(value:string)=>`exists(select 1 from jsonb_array_elements(${value}) ref
 where ref->>'id' in(select id::text from knowledge_resources) or ref->>'kind'='knowledge' and ref->>'id' in(select id::text from markdown_items))`

export async function readTeamPurgeMarkdownFiles(db:PoolClient,owner:string,scope:string):Promise<TeamPurgeManagedFile[]>{
 const {rows}=await db.query(`select i.workspace_id,i.id,v.source_id,v.content_hash,v.bytes,v.markdown_path,i.source_id item_source
  from teloa_knowledge_items i join teloa_knowledge_versions v on v.owner_id=i.owner_id and v.knowledge_id=i.id
  where i.owner_id=$1 and i.scope_ids=jsonb_build_array($2::text) order by i.workspace_id,i.id,v.content_hash,v.number limit 10001`,[owner,scope])
 if(rows.length>10000)throw new WorkError('teloa/dependency-unavailable','团队知识文件超过单次清除上限。')
 const files=new Map<string,TeamPurgeManagedFile>(),referenceHash=hash({owner,scope})
 for(const row of rows){
  const {workspace_id:workspace,id,content_hash:sha256,bytes}=row,key=`${workspace}:${id}:${sha256}`
  if(row.markdown_path!==`workspaces/${workspace}/knowledge/${id}/versions/${sha256}.md`||row.source_id!==row.item_source||files.has(key)&&files.get(key)!.bytes!==bytes)
   throw new WorkError('teloa/storage-corrupt','团队知识的正文路径或版本不一致。')
  files.set(key,{store:'markdown-knowledge',id:key,name:null,sha256,bytes,action:'purge',referenceHash})
 }
 return [...files.values()]
}

export async function initializeTeamPurgeKnowledgeWrites(pool:Pool){await pool.query(`
 create or replace function teloa_knowledge_purge_write_guard() returns trigger language plpgsql set search_path=pg_catalog,public,pg_temp as $$
 declare affected record;before_row jsonb;after_row jsonb;begin
  after_row:=to_jsonb(new);
  if TG_OP='UPDATE' then before_row:=to_jsonb(old);end if;
  for affected in select distinct row->>'owner_id' owner_id,scopes.scope from jsonb_array_elements(jsonb_build_array(before_row,after_row)) row
   cross join lateral jsonb_array_elements_text(coalesce(row#>'{spec,scopeIds}',row#>'{resource,scopeIds}',row->'scope_ids',jsonb_build_array(coalesce(row->>'scope',row->>'scope_id',row->>'target_scope')))) scopes(scope)
   where scopes.scope<>'general' order by owner_id,scopes.scope loop
   perform teloa_purge_assert_scope_write(affected.owner_id,affected.scope);
  end loop;
  return new;
 end $$;
 ${['teloa_resources','teloa_resource_drafts','teloa_resource_adoptions','teloa_retrieval_indexes','teloa_message_snapshots','teloa_industry_knowledge_instances','teloa_knowledge_items','teloa_knowledge_node_business_owners'].map(table=>
  `create or replace trigger teloa_knowledge_purge_write_guard before insert or update on public.${table} for each row execute function teloa_knowledge_purge_write_guard();`).join('\n')}
 create or replace trigger teloa_resource_input_purge_write_guard before insert on public.teloa_derived_resource_inputs
  for each row execute function teloa_knowledge_purge_write_guard();
`)}

export function teamPurgePackageRows(manifest:TeamPurgeManifest){return manifest.body.database.rows.filter(row=>fixed.has(row.table)&&row.action==='purge')}

export async function verifyTeamPurgePackageRows(db:PoolClient,manifest:TeamPurgeManifest,lock=false){
 const rows=teamPurgePackageRows(manifest),{ownerId,scope}=manifest.body
 const actual=await readTeamPurgePackageRecords(db,ownerId,scope,lock),expected=new Set(rows.map(row=>hash(row)))
 if(actual.length!==expected.size||actual.some(row=>!expected.has(hash(row))))throw conflict()
 return rows
}

export async function readTeamPurgePackageRecords(db:PoolClient,owner:string,scope:string,lock=false){
 const referenceHash=hash({owner,scope})
 const factsSql=(item:Table)=>{
  const key=item.keys.map(column=>`'${column}',t.${column}`).join(',')
  return `select '${item.table}' table_name,jsonb_build_object(${key}) key,${sqlHash} row_hash
   from public.${item.table} t where (${item.scope}) and ${ownerClause(item.table)}
   order by ${item.keys.map(column=>'t.'+column).join(',')} limit 10001${lock?' for update of t nowait':''}`
 }
 const facts=lock?[]:(await db.query(`${root} select * from (${allTables.map(item=>'('+factsSql(item)+')').join(' union all ')}) rows limit 10001`,[owner,scope])).rows
 // Foreign-key writers and cross-team reads must settle before reference checks.
 if(lock)for(const item of [resourceRoot,...tables,...knowledgeStorage.filter(item=>item!==resourceRoot)]){
  facts.push(...(await db.query(`${root} ${factsSql(item)}`,[owner,scope])).rows)
  if(facts.length>10000)break
 }
 if(facts.length>10000)throw new WorkError('teloa/dependency-unavailable','团队的业务包记录超过单次清除上限。')
 return facts.map(row=>({table:row.table_name as string,key:row.key,rowHash:row.row_hash,action:'purge' as const,referenceHash}))
}

/** Check unsupported runtime instances and shared lineage before a command starts. */
export async function checkTeamPurgePackageReferences(db:PoolClient,owner:string,scope:string){
 const rows=(await db.query(`${root}
  select 'package-instances' reason where
   exists(select 1 from teloa_industry_role_instances r left join teloa_roles e on e.owner_id=r.owner_id and (e.id=r.role_id or e.request_id=r.downstream_request_id)
    where r.id in (select id from role_instances) and (r.phase='needs-recovery' or r.scope<>$2 or r.role_id is not null and e.id is null or e.id is not null and e.definition->'scopes' is distinct from jsonb_build_array($2::text))) or
   exists(select 1 from knowledge_instances where scope<>$2 or phase='needs-recovery' or phase='applying' and resource_id is null
    or resource_id is not null and resource_id not in(select id from knowledge_resources)) or
   ${teamConfigurationInstanceTables.map(({table,refs})=>`exists(select 1 from ${table} i where i.load_id in(select id from loads) and
    (i.owner_id<>$1 or i.scope<>$2 or i.state<>'detached' or exists(select 1 from ${refs} r where r.instance_id=i.id and (r.owner_id,r.scope) is distinct from ($1,$2)))) or`).join('\n   ')}
   exists(select 1 from teloa_industry_knowledge_instances where load_id in(select id from loads) and owner_id<>$1)
  union all select 'knowledge' where
   exists(select 1 from teloa_resources r where r.owner_id=$1 and r.spec->'scopeIds'=jsonb_build_array($2::text) and r.id not in(select id from knowledge_resources))
   or exists(select 1 from teloa_resource_drafts d where d.owner_id=$1 and d.spec->'scopeIds'=jsonb_build_array($2::text) and not exists(select 1 from knowledge_origins k where k.source_id in(d.spec->>'sourceId',lower(d.spec->>'sourceId'))))
   or exists(select 1 from knowledge_indexes where state='building')
   or exists(select 1 from teloa_knowledge_adoption_requests t where t.owner_id=$1 and ${adoptionReceipt} and ${outsideAdoptionReceipt})
   or exists(select 1 from teloa_knowledge_adoption_requests t join teloa_knowledge_adoption_requests source on source.owner_id=t.owner_id and source.request_id::text=t.request_spec#>>'{source,requestId}'
    where t.owner_id=$1 and not ${adoptionReceipt} and exists(select 1 from jsonb_array_elements(source.receipt->'results') r where r->>'loadId' in(select id::text from loads)))
   or exists(select 1 from teloa_employee_knowledge_source_retirements t where t.owner_id=$1 and (${ownedLoad}) and not (${ownedKnowledge}))
   or exists(select 1 from teloa_market_knowledge_versions m where m.owner_id=$1 and m.scope=$2 and m.resource_id not in(select id from knowledge_resources))
   or exists(select 1 from teloa_market_knowledge_preparations t where t.owner_id=$1 and (t.request_spec->>'scope'=$2) is distinct from (t.receipt->>'scope'=$2))
   or exists(select 1 from teloa_industry_knowledge_requests r join knowledge_instances i on i.id=r.instance_id where r.owner_id<>i.owner_id)
   or exists(select 1 from teloa_knowledge_nodes n where n.owner_id=$1 and n.parent_id in(select id from markdown_nodes))
   or exists(select 1 from teloa_knowledge_node_business_owners where owner_id=$1 and node_id in(select id from markdown_nodes))
   or exists(select 1 from teloa_knowledge_node_business_owners o where o.owner_id=$1 and o.scope_id=$2 and o.node_id not in(select id from business_folders))
   or exists(select 1 from markdown_items i join teloa_knowledge_items k on k.owner_id=$1 and k.id=i.id where not exists(
    select 1 from teloa_knowledge_versions v where v.owner_id=$1 and v.knowledge_id=i.id and v.number=k.current_version))
   or exists(select 1 from teloa_knowledge_items k where k.owner_id=$1 and k.source_id in(select source_id from markdown_items) and k.id not in(select id from markdown_items))
   or exists(select 1 from teloa_knowledge_resource_revisions r where r.owner_id=$1 and (r.prior_resource_id in(select id from knowledge_resources) or r.resource_id in(select id from knowledge_resources)) and r.knowledge_id not in(select id from markdown_items))
   or exists(select 1 from teloa_employee_knowledge_source_retirements r where r.owner_id=$1 and r.resource_id in(select id from knowledge_resources) and r.load_id not in(select id from loads))
  union all select 'shared-knowledge' where
   exists(select 1 from teloa_package_knowledge_adoption_history h where (h.owner_id<>$1 or h.load_id not in(select id from loads))
    and (h.resource_id in(select id from knowledge_resources) or h.original_resource_id in(select id from knowledge_resources)))
   or exists(select 1 from teloa_roles r where r.owner_id=$1 and (r.definition->>'kind'<>'employee' or r.definition->'scopes' is distinct from jsonb_build_array($2::text))
    and r.definition->'knowledge' ?| array(select id::text from knowledge_resources))
   or exists(select 1 from teloa_employee_knowledge_bindings b join teloa_roles r on r.owner_id=b.owner_id and r.id=b.role_id
    where b.owner_id=$1 and (b.origin_resource_id in(select id from knowledge_resources) or b.knowledge_id in(select id from markdown_items))
     and (r.definition->>'kind' is distinct from 'employee' or r.definition->'scopes' is distinct from jsonb_build_array($2::text)))
   or exists(select 1 from teloa_employee_knowledge_archives a join teloa_roles r on r.owner_id=a.owner_id and r.id=a.role_id
    where a.owner_id=$1 and (a.origin_resource_id in(select id from knowledge_resources) or a.knowledge_id in(select id from markdown_items))
     and (r.definition->>'kind' is distinct from 'employee' or r.definition->'scopes' is distinct from jsonb_build_array($2::text)))
   or exists(select 1 from teloa_resources r where r.owner_id=$1 and lower(r.spec->>'sourceId') in(select 'knowledge_'||id::text from markdown_items)
     and r.id not in(select id from knowledge_resources))
   or exists(select 1 from teloa_knowledge_nodes n where n.owner_id=$1 and n.parent_id in(select id from business_folders) and n.id not in(select id from knowledge_nodes))
   or exists(select 1 from teloa_role_memory_knowledge_sources s join teloa_role_memories m on m.owner_id=s.owner_id and m.id=s.memory_id
    where s.owner_id=$1 and s.resource->>'id' in(select id::text from markdown_items)
     and (m.visibility->'scopeIds' is distinct from jsonb_build_array($2::text) or not exists(select 1 from teloa_roles r where r.owner_id=m.owner_id and r.id=m.role_id and r.definition->'scopes'=jsonb_build_array($2::text))))
   or exists(select 1 from teloa_artifact_source_snapshots s join teloa_artifact_versions v using(owner_id,artifact_id,number)
    where s.owner_id=$1 and v.source->>'scope'<>$2 and ${mentionsKnowledge("s.provenance->'resources'")})
   or exists(select 1 from teloa_employee_knowledge_baselines b where b.owner_id=$1 and (b.origin_resource_id in(select id from knowledge_resources) or b.current_resource_id in(select id from knowledge_resources))
    and not exists(select 1 from teloa_roles r where r.owner_id=b.owner_id and r.id=b.role_id and r.definition->>'kind'='employee' and r.definition->'scopes'=jsonb_build_array($2::text)))
   or exists(select 1 from teloa_employee_knowledge_baseline_refs b where b.owner_id=$1 and b.resource_id in(select id from knowledge_resources)
    and not exists(select 1 from teloa_roles r where r.owner_id=b.owner_id and r.id=b.role_id and r.definition->>'kind'='employee' and r.definition->'scopes'=jsonb_build_array($2::text)))
   or exists(select 1 from teloa_employee_knowledge_selections s where s.owner_id=$1 and s.origin_resource_id in(select id from knowledge_resources)
    and not exists(select 1 from teloa_roles r where r.owner_id=s.owner_id and r.id=s.role_id and r.definition->>'kind'='employee' and r.definition->'scopes'=jsonb_build_array($2::text)))
   or exists(select 1 from teloa_task_materials m join teloa_tasks t on t.id=m.task_id
    where m.resource_id in(select id from knowledge_resources) and (t.owner_id,t.definition->>'scope') is distinct from ($1,$2))
   or exists(select 1 from teloa_projects p where p.owner_id=$1 and p.definition->>'scope'<>$2 and exists(
    select 1 from jsonb_array_elements(coalesce(p.definition->'references','[]')||coalesce(p.definition->'links','[]')) r
     where r->>'kind'='resource' and r->>'id' in(select id::text from knowledge_resources)))
   or exists(select 1 from teloa_project_runtime_settings s join teloa_projects p on p.id=s.project_id where p.owner_id=$1 and p.definition->>'scope'<>$2
    and exists(select 1 from jsonb_array_elements(s.resources) r where r->>'resourceId' in(select id::text from knowledge_resources)))
   or exists(select 1 from teloa_project_knowledge_reads r join teloa_projects p on p.id=r.project_id where r.owner_id=$1
    and (r.project_resource_id in(select id from knowledge_resources) or r.resource->>'id' in(select id::text from knowledge_resources)) and p.definition->>'scope'<>$2)
  union all select 'skill-adoptions' where exists(select 1 from teloa_skill_adoption_requests t where t.owner_id=$1 and ${adoptionReceipt} and ${outsideAdoptionReceipt})
   or exists(select 1 from teloa_skill_adoption_requests t where t.owner_id=$1 and t.request_id not in(select request_id from skill_requests)
    and t.request_spec#>>'{source,requestId}' in(select request_id::text from skill_requests))
  union all select 'restored-loads' where exists(select 1 from teloa_industry_load_restorations r
   where (r.owner_id=$1 and r.scope=$2 or r.load_id in(select id from loads) or r.source_load_id in(select id from loads))
   and (r.owner_id<>$1 or r.scope<>$2 or r.load_id not in(select id from loads) or r.source_load_id not in(select id from loads)))
  union all select 'shared-loads' where
   exists(select 1 from teloa_industry_loads l where l.id not in (select id from loads) and (l.reloads in (select id from loads) or l.supersedes in (select id from loads) or l.restores in (select id from loads))) or
   exists(select 1 from teloa_industry_load_items i where i.load_id not in (select id from loads) and i.carried_from in (select instance_id from items)) or
   exists(select 1 from teloa_application_adoption_lineage l where (l.load_id in(select id from loads)) is distinct from (l.from_load_id in(select id from loads))) or
   exists(select 1 from teloa_application_adoption_requests t where t.owner_id=$1 and ${adoptionReceipt} and ${outsideAdoptionReceipt}) or
   exists(select 1 from teloa_team_configuration_plan_source_refs where load_id in (select id from loads) and (owner_id,scope) is distinct from ($1,$2))
  order by 1`,[owner,scope])).rows
 return rows.map(row=>row.reason as string)
}

export async function checkTeamPurgeKnowledgeSessionReferences(db:PoolClient,owner:string,scope:string,native:TeamPurgeManifest['body']['native']){
 const sessions=native.sessions.filter(row=>row.action==='purge').map(row=>row.sessionId)
 const outside=await db.query(`${root}
  select 1 from teloa_message_snapshots s where s.owner_id=$1 and not(s.session_id=any($3::text[]))
   and (s.scope_ids=jsonb_build_array($2::text) or s.scope_ids ? $2 and exists(
    select 1 from jsonb_array_elements(s.refs) r where r->>'id' in(select id::text from knowledge_resources)))
  union all select 1 from teloa_derived_resource_inputs r where r.owner_id=$1 and not(r.session_id=any($3::text[]))
   and (r.resource_id in(select id from knowledge_resources) or r.resource->>'kind'='knowledge' and r.resource_id in(select id from markdown_items)) limit 1`,[owner,scope,sessions])
 return Boolean(outside.rowCount)
}

/** Run after the configuration and plan steps in the same transaction. */
export async function lockTeamPurgePackageRecords(db:PoolClient,manifest:TeamPurgeManifest,check:()=>void){
 const rows=teamPurgePackageRows(manifest),{ownerId,scope}=manifest.body
 if(!rows.length)return {restorations:[],removeRestorations:async(_validate:()=>void)=>{},remove:async(_validate:()=>void)=>{},removeKnowledge:async(_validate:()=>void)=>{}}
 const workspaces=(await db.query(`${root} select workspace_id from markdown_items union select workspace_id from teloa_knowledge_spaces
  where owner_id=$1 and id in(select space_id from business_folders) order by workspace_id`,[ownerId,scope])).rows
 for(const {workspace_id} of workspaces){
  const locked=await db.query('select pg_try_advisory_xact_lock(hashtextextended($1,0)) locked',[JSON.stringify(['knowledge-space',ownerId,workspace_id])])
  if(!locked.rows[0]?.locked)throw new WorkError('teloa/conflict','知识目录正在编辑，请沿原请求继续清除。')
 }
 await verifyTeamPurgePackageRows(db,manifest,true);check()
 if((await checkTeamPurgePackageReferences(db,ownerId,scope)).length)throw conflict()
 const spaces=workspaces.length?(await db.query(`${root} select distinct n.space_id,n.parent_id from teloa_knowledge_nodes n
  where n.owner_id=$1 and n.id in(select id from knowledge_nodes) and n.parent_id not in(select id from knowledge_nodes)`,[ownerId,scope])).rows:[]
 check()
 const remove=async(items:readonly Table[],validate:()=>void)=>{
  for(const item of items){
   const selected=rows.filter(row=>row.table===item.table)
   if(!selected.length)continue
   const byKey=item.keys.map(column=>`t.${column}=pinned.${column}`).join(' and ')
   const owned=ownerClause(item.table)!=='true'
   const removed=await db.query(`delete from public.${item.table} t using jsonb_to_recordset($1::jsonb) input(key jsonb,hash text),
    lateral jsonb_populate_record(null::public.${item.table},input.key) pinned
    where ${byKey} and ${sqlHash}=input.hash${owned?' and t.owner_id=$2':''}`,
   [JSON.stringify(selected.map(row=>({key:row.key,hash:row.rowHash}))),...(owned?[ownerId]:[])])
   validate();if(removed.rowCount!==selected.length)throw conflict()
  }
 }
 const admit=()=>db.query("select set_config('teloa.team_purge_owner',$1,true),set_config('teloa.team_purge_request',$2,true),set_config('teloa.team_purge_manifest',$3,true),set_config('teloa.team_purge_step','package-history/v1',true)",[ownerId,manifest.body.requestId,manifest.manifestHash])
 const restorations=rows.filter(row=>row.table==='teloa_industry_load_restorations')
 return {
  restorations,
  removeRestorations:async(validate:()=>void)=>{
   if(!restorations.length)return
   await admit()
   await remove(tables.slice(0,1),validate)
  },
  remove:async(validate:()=>void)=>{await admit();await remove(tables.slice(1),validate)},
  // Load identities may already be gone. These exact rows were rechecked and locked before any delete.
  removeKnowledge:async(validate:()=>void)=>{
   await admit();await remove(knowledgeStorage,validate)
   for(const {space_id,parent_id} of spaces)await db.query(`with ordered as (select id,row_number() over(order by sibling_order,id)-1 as position
    from teloa_knowledge_nodes where owner_id=$1 and space_id=$2 and parent_id=$3 and not archived)
    update teloa_knowledge_nodes n set sibling_order=ordered.position from ordered where n.owner_id=$1 and n.id=ordered.id and n.sibling_order<>ordered.position`,[ownerId,space_id,parent_id])
   const spaceIds=[...new Set(spaces.map(row=>row.space_id as string))]
   if(spaceIds.length)await db.query('update teloa_knowledge_spaces set directory_revision=directory_revision+1 where owner_id=$1 and id=any($2::text[])',[ownerId,spaceIds])
   validate()
  },
 }
}
