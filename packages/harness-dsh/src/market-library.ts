import {WorkError,marketLibraryEndpoints,readMarketLibraryTarget,readMarketLibraryInstall,readMarketLibraryList,readMarketLibraryReceiptRequest,readMarketKnowledgePreparation,readMarketLibraryTeamSelection,readMarketTeamResourceConfirmation,readMarketTeamResourceSelection} from '@teloa/contract'
import type {IndustryLoadService,MarketLibraryService} from '@teloa/backend'

/** 本人浏览器专用，安装定义不会向模型或员工开放工作空间管理能力。 */
export function createMarketLibraryHandler(owner:string,get:()=>Promise<Pick<MarketLibraryService,'inspect'|'install'|'list'|'receipt'|'prepareKnowledge'>>,loads?:()=>Promise<Pick<IndustryLoadService,'adoptInstalledTeamResources'|'previewMarketTeamResources'>>){
 return async(endpoint:string,payload:unknown,assertCurrent:()=>void=()=>{})=>{
  if(!(marketLibraryEndpoints as readonly string[]).includes(endpoint))throw new WorkError('teloa/not-found','未提供此个人资源库接口。')
  if(endpoint==='market-library/preview-team-resources'){
   const input=readMarketTeamResourceSelection(payload)
   assertCurrent()
   if(!loads)throw new WorkError('teloa/dependency-unavailable','团队资源采用暂不可用。')
   const service=await loads()
   assertCurrent()
   const result=await service.previewMarketTeamResources(owner,input,assertCurrent)
   assertCurrent();return result
  }
  if(endpoint==='market-library/adopt-employees'||endpoint==='market-library/adopt-team-resources'){
   const input=endpoint==='market-library/adopt-employees'?readMarketLibraryTeamSelection(payload):readMarketTeamResourceConfirmation(payload)
   assertCurrent()
   if(!loads)throw new WorkError('teloa/dependency-unavailable','团队资源采用暂不可用。')
   const service=await loads()
   assertCurrent()
   const result=await service.adoptInstalledTeamResources(owner,input,assertCurrent,endpoint==='market-library/adopt-employees')
   assertCurrent()
   return result
  }
  if(endpoint==='market-library/prepare-knowledge'){
   const input=readMarketKnowledgePreparation(payload)
   assertCurrent()
   const service=await get()
   assertCurrent()
   const result=await service.prepareKnowledge(owner,input,assertCurrent)
   assertCurrent()
   return result
  }
  const input=endpoint==='market-library/install'?readMarketLibraryInstall(payload):endpoint==='market-library/inspect'?readMarketLibraryTarget(payload):endpoint==='market-library/list'?readMarketLibraryList(payload):readMarketLibraryReceiptRequest(payload)
  assertCurrent();const service=await get();assertCurrent()
  const result=endpoint==='market-library/install'?await service.install(owner,input,assertCurrent):endpoint==='market-library/inspect'?await service.inspect(owner,input):endpoint==='market-library/list'?await service.list(owner,input):await service.receipt(owner,input)
  assertCurrent();return result
 }
}
