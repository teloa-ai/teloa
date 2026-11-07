import {WorkError,defaultMarketCategoryConfiguration,readMarketCategoryConfiguration,readMarketCategoryMutation,type MarketCategoryConfiguration,type MarketCategoryChange,type MarketCategoryMutation} from '@teloa/contract'

export type MarketCategoryState={configuration:MarketCategoryConfiguration;loaded:boolean;loading:boolean;error?:unknown}
type Journal={read:()=>string|null;write:(value:string)=>void;clear:()=>void}
/** 每个本人连接一份缓存；合并目录请求，保存只刷新分类投影，不重新下载资源。 */
export function createMarketCategoryApi(call:(endpoint:string,payload:unknown)=>Promise<unknown>,journal?:Journal){
 let state:MarketCategoryState={configuration:defaultMarketCategoryConfiguration(),loaded:false,loading:false},inflight:Promise<MarketCategoryConfiguration>|undefined,pending:MarketCategoryMutation|undefined,saving=false
 const listeners=new Set<()=>void>(),publish=(next:MarketCategoryState)=>{state=next;for(const listener of listeners)listener()}
 const accept=(configuration:MarketCategoryConfiguration)=>{
  if(configuration.revision>=state.configuration.revision)publish({configuration,loaded:true,loading:false})
  else if(state.loading)publish({...state,loading:false})
 }
 const refresh=():Promise<MarketCategoryConfiguration>=>{
  if(inflight)return inflight
  publish({...state,loading:true,error:undefined})
  inflight=Promise.resolve().then(()=>call('market-categories/read',{})).then(readMarketCategoryConfiguration).then(configuration=>{accept(configuration);return state.configuration}).catch(error=>{publish({...state,loading:false,error});throw error}).finally(()=>{inflight=undefined})
  return inflight
 }
 const recover=()=>{if(pending)return pending;const raw=journal?.read();if(raw)pending=readMarketCategoryMutation(JSON.parse(raw));return pending}
 const save=async(request:MarketCategoryMutation)=>{
  if(saving)throw new WorkError('teloa/conflict','分类配置正在保存。')
  saving=true
  try{
   const result=readMarketCategoryConfiguration(await call('market-categories/configure',request))
   if(result.revision!==request.expectedRevision+1)throw new WorkError('teloa/invalid-host-response','分类配置回执与请求不一致。')
   accept(result);journal?.clear();pending=undefined;return result
  }catch(error){
   if(error&&typeof error==='object'&&'rejected' in error&&error.rejected===true&&'code' in error&&['teloa/invalid-input','teloa/forbidden','teloa/conflict','teloa/version-conflict'].includes(String(error.code))){journal?.clear();pending=undefined}
   throw error
  }finally{saving=false}
 }
 return {
  getSnapshot:()=>state,
  subscribe:(listener:()=>void)=>{listeners.add(listener);return()=>{listeners.delete(listener)}},
  refresh,
  pending:recover,
  retry:()=>{const request=recover();if(!request)throw new WorkError('teloa/not-found','没有待核对的分类修改。');return save(request)},
  configure:(changes:MarketCategoryChange[],expectedRevision:number)=>{
   if(recover())throw new WorkError('teloa/conflict','上一次保存结果尚未核对，请先重试原请求。')
   const request=readMarketCategoryMutation({requestId:crypto.randomUUID(),expectedRevision,changes})
   journal?.write(JSON.stringify(request));pending=request;return save(request)
  },
 }
}
export type MarketCategoryApi=ReturnType<typeof createMarketCategoryApi>
