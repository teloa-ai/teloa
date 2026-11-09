import type {SkillInstallApi,SkillInstallationRecord,SkillInstallUsage} from './skill-install-api.ts'

type Api=Pick<SkillInstallApi,'list'>&Pick<SkillInstallApi,'subscribeDirectory'>
export type SkillInstallationDirectoryState={items?:SkillInstallationRecord[];usages?:SkillInstallUsage[];loading:boolean;error?:unknown}
const stores=new WeakMap<Api,ReturnType<typeof createDirectory>>()

/** 同一本人端口共享安装与采用快照；刷新失败保留事实，新的核对不能被迟到读取覆盖。 */
function createDirectory(api:Api){
 let state:SkillInstallationDirectoryState={loading:false},generation=0,stale=false,flight:Promise<Awaited<ReturnType<Api['list']>>>|undefined
 const listeners=new Set<()=>void>(),emit=()=>{for(const listener of listeners)listener()}
 const refresh=(force=false,restart=false):Promise<Awaited<ReturnType<Api['list']>>>=>{
  if(flight&&!restart)return flight
  if(!force&&!stale&&state.items&&state.usages&&!state.error)return Promise.resolve({items:state.items,usages:state.usages})
  const token=++generation;state={...state,loading:true,error:undefined};emit()
  const current=Promise.resolve().then(()=>api.list()).then(value=>{if(token===generation){stale=false;state={...value,loading:false};emit()}return value},error=>{if(token===generation){state={...state,loading:false,error};emit()}throw error}).finally(()=>{if(flight===current)flight=undefined})
  flight=current;return current
 }
 api.subscribeDirectory?.(()=>{stale=true;generation++;flight=undefined;if(listeners.size)void refresh().catch(()=>{})})
 return {getSnapshot:()=>state,subscribe:(listener:()=>void)=>{listeners.add(listener);return()=>{listeners.delete(listener)}},refresh}
}
export function skillInstallationDirectory(api:Api){let store=stores.get(api);if(!store){store=createDirectory(api);stores.set(api,store)}return store}
