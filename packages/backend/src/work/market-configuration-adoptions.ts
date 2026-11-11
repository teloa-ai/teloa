import type {PoolClient} from 'pg'
import {WorkError,businessConfigurationFormatV2,isRecord,readBusinessConfigurationCandidateV2,readBusinessConfigurationManifestVersioned,readBusinessDashboardResource,readMarketConfigurationAdoptions,type MarketConfigurationAdoption} from '@teloa/contract'
import {businessDashboardLocalId} from './business-dashboard-resource-mapping.ts'
import {businessConfigurationHash} from './business-configuration-store.ts'
import {prepareBusinessConfigurationDefinition} from './business-definition-write.ts'
import {readMarketDefinitionPin} from './market-definition-preparation.ts'
import {listMarketApplicationAdoptions} from './market-application-adoptions.ts'
import {listMarketPackageModuleAdoptions} from './market-package-module-adoptions.ts'

export async function listMarketLibraryAdoptions(db:PoolClient,owner:string){
 const configurationAdoptions=await listMarketConfigurationAdoptions(db,owner)
 const applications=await listMarketApplicationAdoptions(db,owner)
 const modules=await listMarketPackageModuleAdoptions(db,owner)
 return {configurationAdoptions,moduleAdoptions:[...applications,...modules]}
}

/** 用同一数据库快照核对采用来源、原应用版本与当前生效版本。 */
async function listMarketConfigurationAdoptions(db:PoolClient,owner:string):Promise<MarketConfigurationAdoption[]>{
 const {rows}=await db.query(`
  select d.id,d.scope_id,p.source,applied.manifest applied,applied.hash applied_hash,
   active.manifest active,active.hash active_hash,
   coalesce(ref.value->>'sourceContentId',c.id::text) content_id,
   coalesce(ref.value->>'sourceHash',c.content_hash) content_hash,
   coalesce(ref.value->>'sourceResourceId',p.source->>'resourceId') resource_id
  from teloa_business_dashboard_preparations p
  join teloa_business_configuration_drafts d on d.owner_id=p.owner_id and d.id=p.draft_id and d.status='applied'
  join teloa_business_configuration_versions applied on applied.owner_id=d.owner_id and applied.scope_id=d.scope_id and applied.version=d.base_version+1
  join teloa_business_configuration_heads h on h.owner_id=d.owner_id and h.scope_id=d.scope_id
  join teloa_business_configuration_versions active on active.owner_id=h.owner_id and active.scope_id=h.scope_id and active.version=h.version
  left join teloa_market_contents c on c.owner_id=p.owner_id and c.id=(p.source->>'contentId')::uuid and c.content_hash=p.source->>'contentHash'
  left join lateral jsonb_array_elements(c.refs) ref(value) on ref.value->>'resourceId'=p.source->>'resourceId'
  where p.owner_id=$1 and active.manifest->>'format'=$2 and applied.manifest->>'format'=$2
   and (c.id is not null or p.source->>'kind'='market-definitions')
  order by d.scope_id,(active.hash=applied.hash) desc,d.base_version desc,d.id`,[owner,businessConfigurationFormatV2])
 const results:MarketConfigurationAdoption[]=[],claimedDefinitions=new Set<string>(),claimedPages=new Set<string>()
 const key=(kind:string,id:string)=>kind+':'+id
 const corrupt=()=>new WorkError('teloa/storage-corrupt','市场采用记录与业务配置历史不一致。')
 try{
  for(const row of rows){
   const applied=readBusinessConfigurationManifestVersioned(row.applied),active=readBusinessConfigurationManifestVersioned(row.active)
   const scope=active.scope
   if(scope!==row.scope_id||applied.scope!==scope||row.applied_hash!==businessConfigurationHash(applied)||row.active_hash!==businessConfigurationHash(active))throw corrupt()
   const appliedRefs=new Map(applied.definitions.map(ref=>[key(ref.kind,ref.localId),ref.definitionHash]))
   const activeRefs=new Map(active.definitions.map(ref=>[key(ref.kind,ref.localId),ref.definitionHash]))
   if(row.source.kind==='market-definitions'){
    for(const value of row.source.definitions){
     const pin=readMarketDefinitionPin(value),entry=pin.entry
     const id=key(pin.kind,pin.localId),claim=scope+':'+id
     if(appliedRefs.get(id)!==pin.definitionHash||activeRefs.get(id)!==pin.definitionHash||claimedDefinitions.has(claim))continue
     claimedDefinitions.add(claim)
     results.push({draftId:row.id,scope,title:active.title,source:entry.source,version:entry.version,configuration:false,
      modules:[{kind:pin.kind==='object-type'?'object-type':'business-view',id:entry.source.resourceId,version:entry.version}],
     })
    }
    continue
   }
   const resource=readBusinessDashboardResource(row.source.resource),baseline=readBusinessConfigurationCandidateV2(row.source.baseline)
   const mapping=row.source.objectMapping,borrowed=row.source.borrowedObjectIds
   if(baseline.scope!==scope||resource.id!==row.resource_id||row.source.baselineHash!==businessConfigurationHash(baseline)||!isRecord(mapping)||!Array.isArray(borrowed))throw corrupt()
   const retained=new Set<string>()
   const owned=baseline.definitions.filter(item=>item.kind!=='object-type'||!borrowed.includes(item.definition.id))
   for(const item of owned){
    const id=key(item.kind,item.definition.id),hash=appliedRefs.get(id)
    if(hash&&hash===activeRefs.get(id)&&hash===prepareBusinessConfigurationDefinition(scope,item.kind,item.definition,baseline.format).definitionHash)retained.add(id)
   }
   const modules:MarketConfigurationAdoption['modules']=[]
   for(const {kind,definition} of resource.configuration.definitions){
    if(kind!=='object-type'&&kind!=='view')continue
    const localId=kind==='view'?businessDashboardLocalId(resource.id,definition.id):Object.hasOwn(mapping,definition.id)?mapping[definition.id]:definition.id
    if(typeof localId!=='string')throw corrupt()
    const id=key(kind,localId),claim=scope+':'+id
    if(!retained.has(id)||claimedDefinitions.has(claim))continue
    claimedDefinitions.add(claim)
    modules.push({kind:kind==='object-type'?'object-type':'business-view',id:definition.id,version:definition.version})
   }
   const pageHashes=(pages:typeof baseline.pages)=>new Map(pages.map(page=>[page.id,businessConfigurationHash(page)]))
   const appliedPages=pageHashes(applied.pages),activePages=pageHashes(active.pages)
   const configuration=retained.size===owned.length&&baseline.pages.length>0&&baseline.pages.every(page=>{
    const hash=appliedPages.get(page.id)
    return hash&&hash===activePages.get(page.id)&&hash===businessConfigurationHash(page)&&!claimedPages.has(scope+':'+page.id)
   })
   if(configuration)for(const page of baseline.pages)claimedPages.add(scope+':'+page.id)
   if(configuration||modules.length)results.push({
    draftId:row.id,scope,title:active.title,version:resource.version,configuration,modules,
    source:{contentId:row.content_id,contentHash:row.content_hash,resourceId:row.resource_id},
   })
  }
  return readMarketConfigurationAdoptions(results)
 }catch{throw corrupt()}
}
