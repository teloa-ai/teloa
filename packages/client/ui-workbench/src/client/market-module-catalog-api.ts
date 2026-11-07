import {WorkError,marketModuleCatalogEndpoint,readMarketModuleCatalogPage,type MarketCatalogModule,type MarketModuleCatalogPage} from '@teloa/contract'
export type MarketModuleCatalogState={items?:readonly MarketCatalogModule[];issues?:MarketModuleCatalogPage['issues'];revision?:string;loading:boolean;error?:unknown}
/** 完整可见索引核验后发布，固定目录内翻页不反复解析包文件；来源查询失败保留已有记录。 */
export function createMarketModuleCatalogApi(call:(endpoint:string,payload:unknown)=>Promise<unknown>){
 let state:MarketModuleCatalogState={loading:false},flight:Promise<readonly MarketCatalogModule[]>|undefined
 const listeners=new Set<()=>void>(),emit=()=>{for(const listener of listeners)listener()}
 const refresh=(force=false):Promise<readonly MarketCatalogModule[]>=>{
  if(flight)return flight
  if(!force&&state.items&&!state.error)return Promise.resolve(state.items)
  state={...state,loading:true,error:undefined};emit()
  flight=Promise.resolve().then(async()=>{
   const items:MarketCatalogModule[]=[],seen=new Set<string>(),cursors=new Set<string>();let cursor:string|undefined,revision:string|undefined,total:number|undefined,issues:MarketModuleCatalogPage['issues']|undefined
   do{
    const page=readMarketModuleCatalogPage(await call(marketModuleCatalogEndpoint,{limit:100,...(cursor?{cursor}:{}),...(revision?{revision}:{})}))
    if(revision!==undefined&&(page.revision!==revision||page.total!==total||JSON.stringify(issues)!==JSON.stringify(page.issues)))throw new WorkError('teloa/invalid-host-response','市场模块分页来自不同的目录版本。')
    revision=page.revision;total=page.total;issues=page.issues
    for(const item of page.items){if(seen.has(item.key))throw new WorkError('teloa/invalid-host-response','市场模块分页含重复条目。');seen.add(item.key);items.push(item)}
    if(page.nextCursor){if(cursors.has(page.nextCursor))throw new WorkError('teloa/invalid-host-response','市场模块分页游标重复。');cursors.add(page.nextCursor)}
    cursor=page.nextCursor??undefined
   }while(cursor)
   if(items.length!==total)throw new WorkError('teloa/invalid-host-response','市场模块目录未完整读取。')
   state={items,issues,revision,loading:false};emit();return items
  }).catch(error=>{state={...state,loading:false,error};emit();throw error}).finally(()=>{flight=undefined})
  return flight
 }
 return {getSnapshot:()=>state,subscribe:(listener:()=>void)=>{listeners.add(listener);return()=>{listeners.delete(listener)}},refresh}
}
export type MarketModuleCatalogApi=ReturnType<typeof createMarketModuleCatalogApi>
