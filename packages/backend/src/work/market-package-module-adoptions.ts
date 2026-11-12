import type {PoolClient} from 'pg'
import {WorkError,isMarketTeamResourceKind,readMarketModuleAdoptions,type MarketModuleAdoption} from '@teloa/contract'
import {packageKnowledgeStates,readPackageKnowledgeSources,retiredKnowledgeResourceIds} from './knowledge-adoption-state.ts'
import {teamConfigurationInstanceTables} from './team-configuration-package-instances.ts'

type ModuleSelection=Pick<MarketModuleAdoption,'itemInstanceId'|'scope'|'teamTitle'|'source'|'kind'|'version'|'withdrawn'|'loadId'>
const corrupt=()=>new WorkError('teloa/storage-corrupt','市场模块的采用记录与固定发行不一致。')

/** 从当前加载布局和知识版本指针读取，市场浏览只需固定发行摘要。 */
export async function listMarketPackageModuleAdoptions(db:PoolClient,owner:string):Promise<MarketModuleAdoption[]>{
 const {rows}=await db.query(`
  with active as (
   select l.id,l.scope,l.template_title,l.content_id,l.content_hash,l.standalone_resource_id,l.source_snapshot,c.metadata->>'format' format,s.configuration_managed
   from teloa_industry_loads l
   join teloa_business_scopes s on s.owner_id=l.owner_id and s.scope=l.scope
   join teloa_market_contents c on c.owner_id=l.owner_id and c.id=l.content_id and c.content_hash=l.content_hash
   where l.owner_id=$1 and l.status='active' and l.scope<>'general'
  ), ambiguous_scopes as (
   select a.scope from active a join teloa_industry_load_items i on i.load_id=a.id
   where not a.configuration_managed and i.kind in ('object-type','business-view','business-action') and i.status='pending-adapter'
   group by a.scope,i.kind,i.local_id having count(*)>1
  )
  select a.id,a.scope,a.template_title,a.standalone_resource_id,i.local_id,i.instance_id,i.kind,
   coalesce(fixed."definitionSource"->>'contentId',original.content_id::text,a.content_id::text) content_id,
   coalesce(fixed."definitionSource"->>'contentHash',original.content_hash,a.content_hash) content_hash,
   coalesce(fixed."definitionSource"->>'resourceId',original.local_id,i.local_id) source_local_id,coalesce(original.version,i.version) version
  from active a join teloa_industry_load_items i on i.load_id=a.id and i.status='pending-adapter'
  left join lateral jsonb_to_recordset(a.source_snapshot->'resources') fixed("localId" text,"definitionSource" jsonb)
   on fixed."localId"=i.local_id
  left join lateral (
   select l.content_id,l.content_hash,previous.local_id,previous.version
   from teloa_industry_load_items previous join teloa_industry_loads l on l.id=previous.load_id
   where a.standalone_resource_id is null and previous.instance_id=i.carried_from and l.owner_id=$1 and l.scope=a.scope and previous.kind=i.kind
    and (${teamConfigurationInstanceTables.map(({kind,table})=>`i.kind='${kind}' and exists(
     select 1 from ${table} x where x.owner_id=$1 and x.scope=a.scope and x.item_instance_id=previous.instance_id and x.state<>'detached')`).join(' or ')})
  ) original on true
  where a.format='teloa.business-package/v5' and (
   i.kind in ('role','knowledge')
   or i.kind in ('data-source','work-template','plan','mcp','execution-tool','plugin') and (a.standalone_resource_id is null or a.standalone_resource_id=i.local_id)
   or i.kind in ('skill','business-action') and a.standalone_resource_id=i.local_id
   or i.kind in ('object-type','business-view','business-action') and not a.configuration_managed
    and not exists (select 1 from ambiguous_scopes x where x.scope=a.scope)
    and not exists (select 1 from teloa_business_local_definition_heads h
      where h.owner_id=$1 and h.scope_id=a.scope and h.local_id=i.local_id and h.version is not null
       and h.kind=case i.kind when 'business-view' then 'view' when 'business-action' then 'action' else i.kind end))
  order by a.scope,a.id,i.instance_id`,[owner])
 const selections=rows.filter(row=>row.kind!=='knowledge').map<ModuleSelection>(row=>({
  itemInstanceId:row.instance_id,scope:row.scope,teamTitle:row.template_title,kind:row.kind,version:row.version,
  ...(row.kind==='role'||isMarketTeamResourceKind(row.kind)&&(row.kind!=='business-action'||row.standalone_resource_id===row.local_id)?{loadId:row.id}:{}),
  source:{contentId:row.content_id,contentHash:row.content_hash,resourceId:row.source_local_id},
 }))
 const knowledgeLoads=[...new Set<string>(rows.filter(row=>row.kind==='knowledge').map(row=>row.id))]
 if(knowledgeLoads.length){
  const knowledge=await packageKnowledgeStates(db,owner,knowledgeLoads)
  const resourceIds=[...new Set(knowledge.flatMap(item=>[item.original.id,item.current.id]))]
  const sources=new Map((await readPackageKnowledgeSources(db,owner,resourceIds)).map(row=>[row.resource_id,row]))
  const retired=await retiredKnowledgeResourceIds(db,owner,knowledge.map(item=>item.current.id))
  for(const {itemInstanceId,scope,teamTitle,original,current} of knowledge){
   const baseline=sources.get(original.id),selected=sources.get(current.id)
   if(!baseline||!selected||!baseline.namespace||baseline.namespace!==selected.namespace||baseline.name!==selected.name||baseline.scope!==scope||selected.scope!==scope)throw corrupt()
   selections.push({itemInstanceId,scope,teamTitle,kind:'knowledge',version:selected.release_version,
    source:{contentId:selected.content_id,contentHash:selected.content_hash,resourceId:selected.item_local_id},
    ...(current.status==='withdrawn'||retired.has(current.id)?{withdrawn:true}:{}),
   })
  }
 }
 if(!selections.length)return []
 const sources=(await db.query(`
  select source.content_id,source.resource_id,source.kind,source.version,s.namespace,s.name,r.artifact_hash,
   coalesce(atomic.metadata->>'title',c.metadata->>'title') source_title,module.value->>'title' title,
   coalesce(atomic.metadata->'taxonomy',module.value->'taxonomy') taxonomy,c.content_hash,
   atomic.id atomic_content_id,atomic.content_hash atomic_content_hash,atomic.logical_id atomic_resource_id
  from jsonb_to_recordset($2::jsonb) source(content_id uuid,content_hash text,resource_id text,kind text,version text)
  join teloa_market_contents c on c.owner_id=$1 and c.id=source.content_id and c.content_hash=source.content_hash
  join teloa_market_resource_sources s on s.owner_id=c.owner_id and s.content_id=c.id and s.local_id=source.resource_id and s.version=source.version
  join teloa_market_resource_identities i on i.owner_id=s.owner_id and i.namespace=s.namespace and i.name=s.name and i.kind=source.kind
  join teloa_market_resource_releases r on r.owner_id=s.owner_id and r.namespace=s.namespace and r.name=s.name and r.version=s.version
  join lateral jsonb_array_elements(c.metadata->'resources') module(value)
   on module.value->>'id'=source.resource_id and module.value->>'kind'=source.kind and module.value->>'version'=source.version
  left join lateral jsonb_array_elements(c.refs) ref(value)
   on source.kind='skill' and ref.value->>'resourceId'=source.resource_id and module.value#>>'{source,kind}'='public'
  left join teloa_market_contents atomic on atomic.owner_id=c.owner_id and atomic.kind='atomic-skill'
   and atomic.id::text=ref.value->>'sourceContentId' and atomic.content_hash=ref.value->>'sourceHash'
   and atomic.logical_id=ref.value->>'sourceResourceId' and atomic.logical_id=module.value#>>'{source,id}' and atomic.version=source.version
  where atomic.id is not null or c.provides @> jsonb_build_array(jsonb_build_object('resourceId',source.resource_id,'kind',source.kind,'version',source.version))
  `,[owner,JSON.stringify([...new Map(selections.map(({source,kind,version})=>[
   JSON.stringify(source),{content_id:source.contentId,content_hash:source.contentHash,resource_id:source.resourceId,kind,version},
  ])).values()])])).rows
 const bySource=new Map(sources.map(row=>[JSON.stringify([row.content_id,row.content_hash,row.resource_id]),row]))
 try{
  return readMarketModuleAdoptions(selections.map(selection=>{
   const {contentId,contentHash,resourceId}=selection.source
   const release=bySource.get(JSON.stringify([contentId,contentHash,resourceId]))
   if(!release||release.kind!==selection.kind||release.version!==selection.version)throw corrupt()
   const source=release.atomic_content_id?{contentId:release.atomic_content_id,contentHash:release.atomic_content_hash,resourceId:release.atomic_resource_id}:selection.source
   return {...selection,source,title:release.title,sourceTitle:release.source_title,identity:{namespace:release.namespace,name:release.name},
    artifactHash:release.artifact_hash,...(release.taxonomy===null?{}:{taxonomy:release.taxonomy}),
   }
  }))
 }catch{throw corrupt()}
}
