import {loadCatalogListing,type MarketCatalogApi,type MarketCatalogItem,type MarketCatalogListing} from './market-catalog-api.ts'

export type MarketCatalogState={listing?:MarketCatalogListing;loading:boolean;error?:unknown}
type CatalogReader=Pick<MarketCatalogApi,'list'>
const stores=new WeakMap<CatalogReader,ReturnType<typeof createCatalogStore>>()

/** 端口随本人/宿主创建，缓存不跨端口；只发布完整目录，刷新期间保留上次完整结果。 */
export function marketCatalogStore(api:CatalogReader){
 let store=stores.get(api)
 if(!store){store=createCatalogStore(api);stores.set(api,store)}
 return store
}
function createCatalogStore(api:CatalogReader){
 let state:MarketCatalogState={loading:false},flight:Promise<MarketCatalogListing>|undefined
 let sequence=0,generation=0
 const listeners=new Set<()=>void>(),added=new Map<string,{contentId:string;sequence:number}>()
 const key=(item:MarketCatalogItem)=>item.artifact?JSON.stringify([item.entry.id,item.entry.version,item.artifact.treeHash]):undefined
 const merge=(listing:MarketCatalogListing,after=0):MarketCatalogListing=>({...listing,items:listing.items.map(item=>{
  const identity=key(item),change=identity?added.get(identity):undefined
  return change&&change.sequence>after?{...item,addedContentId:change.contentId}:item
 })})
 const publish=(next:MarketCatalogState)=>{state=next;for(const listener of listeners)listener()}
 return {
  getSnapshot:()=>state,
  subscribe:(listener:()=>void)=>{listeners.add(listener);return()=>{listeners.delete(listener)}},
  refresh(force=false,restart=false):Promise<MarketCatalogListing>{
   if(flight&&!restart)return flight
   if(!force&&state.listing&&!state.error)return Promise.resolve(state.listing)
   const started=sequence,token=++generation
   publish({...state,loading:true,error:undefined})
   flight=loadCatalogListing(api).then(value=>{const listing=merge(value,started);if(token===generation){for(const [key,change] of added)if(change.sequence<=started)added.delete(key);publish({listing,loading:false})}return listing},error=>{if(token===generation)publish({...state,loading:false,error});throw error}).finally(()=>{if(token===generation)flight=undefined})
   return flight
  },
  /** 仅在以此固定工件校验过添加回执后调用；不能用上游未下载内容或名称补造关联。 */
  recordContent(item:MarketCatalogItem,contentId:string){
   const identity=key(item);if(!identity)return
   added.set(identity,{contentId,sequence:++sequence})
   if(state.listing)publish({...state,listing:merge(state.listing)})
  },
 }
}
