import type {PoolClient} from 'pg'
import {WorkError,readMarketApplicationAdoptions,readMarketLibraryEntry,type MarketApplicationAdoption} from '@teloa/contract'
import {storedApplicationAdoption} from './application-adoption-state.ts'

const corrupt=()=>new WorkError('teloa/storage-corrupt','市场中的应用版本与团队采用记录不一致。')

/** 目录只读固定来源摘要。应用详情和任务执行仍通过各自的定义及授权核验。 */
export async function listMarketApplicationAdoptions(db:PoolClient,owner:string):Promise<MarketApplicationAdoption[]>{
 const {rows}=await db.query(`
  with selected as (
   select l.id load_id,l.scope,l.template_title,l.content_id package_id,i.instance_id,i.local_id,i.version item_version,
    to_jsonb(a) adoption,a.target->>'libraryEntryId' library_entry_id,
    coalesce(a.target->>'contentId',ref.value->>'sourceContentId',l.content_id::text)::uuid content_id,
    coalesce(a.target->>'contentHash',ref.value->>'sourceHash',l.content_hash) content_hash,
    coalesce(a.target->>'resourceId',ref.value->>'sourceResourceId',i.local_id) resource_id
   from teloa_industry_loads l
   join teloa_industry_load_items i on i.load_id=l.id and i.kind='application' and i.status<>'skipped'
   join teloa_market_contents p on p.owner_id=l.owner_id and p.id=l.content_id and p.content_hash=l.content_hash
   left join lateral jsonb_array_elements(p.refs) ref(value) on ref.value->>'resourceId'=i.local_id
   left join teloa_application_adoptions a on a.owner_id=l.owner_id and a.load_id=l.id and a.item_instance_id=i.instance_id
   where l.owner_id=$1 and l.status='active' and l.scope<>'general' and p.metadata->>'format'='teloa.business-package/v5'
  )
  select s.*,o.namespace original_namespace,o.name original_name,o.version original_version,
   src.namespace,src.name,src.version,kind.kind,r.artifact_hash,
   resource.value->>'title' title,resource.value->'taxonomy' taxonomy,c.metadata->>'title' source_title,e.entry
  from selected s
  left join teloa_market_resource_sources o on o.owner_id=$1 and o.content_id=s.package_id and o.local_id=s.local_id
  left join teloa_market_contents c on c.owner_id=$1 and c.id=s.content_id and c.content_hash=s.content_hash
  left join lateral jsonb_array_elements(c.metadata->'resources') resource(value)
   on resource.value->>'id'=s.resource_id and resource.value->>'kind'='application'
  left join teloa_market_resource_sources src on src.owner_id=c.owner_id and src.content_id=c.id and src.local_id=s.resource_id
  left join teloa_market_resource_identities kind on kind.owner_id=src.owner_id and kind.namespace=src.namespace and kind.name=src.name
  left join teloa_market_resource_releases r on r.owner_id=src.owner_id and r.namespace=src.namespace and r.name=src.name and r.version=src.version
  left join teloa_market_library_entries e on e.owner_id=$1 and e.id=s.library_entry_id::uuid
  order by s.scope,s.load_id,s.instance_id`,[owner])
 try{
  return readMarketApplicationAdoptions(rows.map(row=>{
   const {instance_id: itemInstanceId,load_id:loadId,scope,namespace,name,version,artifact_hash:artifactHash}=row
   const source={contentId:row.content_id,contentHash:row.content_hash,resourceId:row.resource_id}
   const target=row.adoption===null?null:storedApplicationAdoption(row.adoption,owner,{loadId,itemInstanceId}).target
   if(row.kind!=='application'||row.original_version!==row.item_version||namespace!==row.original_namespace||name!==row.original_name||
    (target?version!==target.definition.version||namespace!==target.definition.identity.namespace||name!==target.definition.identity.name:version!==row.item_version))throw corrupt()
   if(target?.libraryEntryId){
    const entry=readMarketLibraryEntry(row.entry)
    if(entry.id!==target.libraryEntryId||entry.kind!=='application'||entry.version!==version||entry.artifactHash!==artifactHash||
     !entry.identity||entry.identity.namespace!==namespace||entry.identity.name!==name||entry.source.contentId!==source.contentId||
     entry.source.contentHash!==source.contentHash||entry.source.resourceId!==source.resourceId)throw corrupt()
   }
   return {itemInstanceId,scope,teamTitle:row.template_title,title:row.title,sourceTitle:row.source_title,source,identity:{namespace,name},version,artifactHash,
    ...(row.taxonomy===null?{}:{taxonomy:row.taxonomy})}
  }))
 }catch{throw corrupt()}
}
