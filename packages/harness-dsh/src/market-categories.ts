import {WorkError,marketCategoryEndpoints,readMarketCategoryMutation,taskInput} from '@teloa/contract'
import type {MarketCategoryConfigurationService} from '@teloa/backend'

/** 只能从已核验的本人浏览器调用；不向模型和通用插件分发暴露全空间字典写权。 */
export function createMarketCategoryHandler(owner:string,get:()=>Promise<Pick<MarketCategoryConfigurationService,'read'|'configure'|'history'>>){
 return async(endpoint:string,payload:unknown,signal?:AbortSignal)=>{
  if(!(marketCategoryEndpoints as readonly string[]).includes(endpoint))throw new WorkError('teloa/not-found','未提供此分类配置接口。')
  const input=endpoint==='market-categories/configure'?readMarketCategoryMutation(payload):taskInput(payload,endpoint==='market-categories/history'?['beforeRevision','limit']:[])
  signal?.throwIfAborted();const service=await get();signal?.throwIfAborted()
  return endpoint==='market-categories/configure'?service.configure(owner,input,signal):endpoint==='market-categories/history'?service.history(owner,input):service.read(owner,input)
 }
}
