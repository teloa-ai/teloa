import type {Pool} from 'pg'
import {BusinessRuntimeService} from '../../src/work/business-runtime.ts'
import {BusinessSpaceService} from '../../src/work/business-spaces.ts'
import {MarketContentStore} from '../../src/market/content-store.ts'
import {BusinessConfigurationDraftService} from '../../src/work/business-configuration-drafts.ts'
import {BusinessConfigurationStore} from '../../src/work/business-configuration-store.ts'
import {BusinessConfigurationPreviewService} from '../../src/work/business-configuration-preview.ts'
import {BusinessConfigurationService} from '../../src/work/business-configuration.ts'
import {BusinessConfigurationPageService} from '../../src/work/business-configuration-page.ts'
import {BusinessDefinitionSourceReader} from '../../src/work/business-definition-source.ts'
import {BusinessDashboardResourceService} from '../../src/work/business-dashboard-resource.ts'

const unavailable=async():Promise<never>=>{throw Error('不得请求远端来源或模型')}

export function businessDashboardRuntime(pool:Pool,identity:{id:()=>string;now:()=>string}){
 const market=new MarketContentStore(pool,identity),drafts=new BusinessConfigurationDraftService(pool,identity),store=new BusinessConfigurationStore(pool)
 const definitions=new BusinessDefinitionSourceReader({get:unavailable,getInTransaction:unavailable},{get:unavailable,getInTransaction:unavailable,listInTransaction:async()=>({items:[],hasMore:false})},{activeSourceIds:unavailable},undefined,store)
 const configuration=new BusinessConfigurationService(pool,identity,{drafts,store,definitions,runtime:new BusinessRuntimeService(pool,identity),spaces:new BusinessSpaceService(pool,identity)})
 const preview=new BusinessConfigurationPreviewService(pool,drafts,definitions,identity)
 const pages=new BusinessConfigurationPageService(pool,identity,{drafts,store,definitions,executor:{schema:'public',execute:unavailable}})
 const ports={market,drafts,configuration,preview,pages}
 return {...ports,definitions,store,resource:new BusinessDashboardResourceService(pool,ports)}
}
