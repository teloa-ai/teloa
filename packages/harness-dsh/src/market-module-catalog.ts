import {readMarketModuleCatalogRequest,readMarketModuleCatalogPage,type MarketModuleCatalogPage,type MarketModuleCatalogRequest} from '@teloa/contract'

/** 本人浏览器目录端口；不注册模型工具，不把已取得内容解释为已安装。 */
export function createMarketModuleCatalogHandler(owner:string,get:()=>Promise<{listModules:(actor:{ownerId:string;kind:'human'},request:MarketModuleCatalogRequest)=>Promise<MarketModuleCatalogPage>}>){
 return async(input:unknown,assertCurrent:()=>void=()=>{})=>{
  const request=readMarketModuleCatalogRequest(input);assertCurrent()
  const service=await get();assertCurrent()
  const result=await service.listModules({ownerId:owner,kind:'human'},request);assertCurrent()
  return readMarketModuleCatalogPage(result)
 }
}
