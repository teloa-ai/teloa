import type {MarketLibrarySource} from '@teloa/contract'
import {marketDirectoryType,type MarketDirectoryRow} from './market-directory-index.ts'
import {marketNavigation} from './market-module-index.ts'
import type {MarketSkillRuntime,MarketSkillRuntimeFact} from './market-runtime-state.ts'
import type {IndustryLoadRecord} from './industry-load-api.ts'

export type MarketSkillModuleUse={loadId:string;itemInstanceId:string;scope:string;teamTitle:string;title:string}
export type MarketSkillModuleInstallation={fact:MarketSkillRuntimeFact;uses:MarketSkillModuleUse[];unresolvedUses:number}
export type MarketRuntimeModuleRow=MarketDirectoryRow&{skillInstallations?:MarketSkillModuleInstallation[]}
const fixedKey=(source:MarketLibrarySource,version:string)=>JSON.stringify([source.contentId,source.contentHash,source.resourceId,version])

/** 关联真实固定来源和使用记录；安装来源中的旧 loadId 不能冒充当前采用方。 */
export function marketSkillModuleIndex(input:readonly MarketDirectoryRow[],runtime:MarketSkillRuntime|undefined,loads:readonly IndustryLoadRecord[],locale:string,scopeNames:Readonly<Record<string,string>>={}):MarketRuntimeModuleRow[]{
 if(!runtime?.facts.length)return [...input]
 const rows:MarketRuntimeModuleRow[]=input.map(row=>({...row,sources:[...row.sources]})),bySource=new Map<string,MarketRuntimeModuleRow|null>()
 const remember=(key:string,row:MarketRuntimeModuleRow)=>{const prior=bySource.get(key);bySource.set(key,prior===undefined||prior===row?row:null)}
 for(const row of rows)if(row.kind==='skill')for(const source of row.sources){
  if(source.target)remember(fixedKey({...source.target,resourceId:source.resourceId},source.version),row)
  if(source.resolvedSource)remember(fixedKey(source.resolvedSource,source.version),row)
 }
 const loadById=new Map(loads.map(load=>[load.id,load])),items=new Map(loads.flatMap(load=>load.items.map(item=>[load.id+':'+item.instanceId,item] as const)))
 const usesByInstallation=new Map<string,NonNullable<MarketSkillRuntime['usages']>[number][]>()
 for(const usage of runtime.usages??[]){const values=usesByInstallation.get(usage.installationId);if(values)values.push(usage);else usesByInstallation.set(usage.installationId,[usage])}
 for(const fact of runtime.facts){
  const record=fact.record,source=record.source,origin=source.kind==='industry-public'?{contentId:source.sourceContentId,contentHash:source.sourceContentHash,resourceId:source.sourceResourceId}:{contentId:source.contentId,contentHash:source.contentHash,resourceId:source.resourceId}
  const version=source.kind==='industry-public'?source.sourceResourceVersion:source.resourceVersion,key=fixedKey(origin,version)
  let row=bySource.get(key)
  if(!row){
   // 来源尚不在可见目录仍显示实际安装，不能凭同名资源认领稳定身份。
   row={key:JSON.stringify(['skill-installation-source',key]),kind:'skill',title:record.native.name,taxonomy:{functions:[],industries:[]},sources:[],conflict:bySource.has(key)}
   rows.push(row);bySource.set(key,row)
  }
  const uses:MarketSkillModuleUse[]=[];let unresolvedUses=0
  for(const use of usesByInstallation.get(record.id)??[]){
   const load=loadById.get(use.loadId),item=items.get(use.loadId+':'+use.itemInstanceId)
   if(load&&load.ownerId!==record.ownerId){unresolvedUses++;continue}
   if(load&&load.status!=='active')continue
   if(!load||!item||item.kind!=='skill'||item.status==='skipped'||item.status==='detached'){unresolvedUses++;continue}
   uses.push({loadId:load.id,itemInstanceId:item.instanceId,scope:load.scope,teamTitle:Object.hasOwn(scopeNames,load.scope)?scopeNames[load.scope]!:load.templateTitle,title:item.title})
  }
  row.skillInstallations??=[];row.skillInstallations.push({fact,uses,unresolvedUses})
  if(!row.sources.some(value=>(value.resolvedSource&&fixedKey(value.resolvedSource,value.version)===key)||(value.target&&fixedKey({...value.target,resourceId:value.resourceId},value.version)===key)))row.sources.push({key:JSON.stringify(['skill-installed-source',key]),title:record.native.name,version,resourceId:origin.resourceId,target:{contentId:origin.contentId,contentHash:origin.contentHash},available:false})
 }
 // 保留全部页的团队／类型顺序；同类型新增的历史来源参与同一排序和分页。
 return rows.sort((a,b)=>marketNavigation.indexOf(marketDirectoryType(a.kind))-marketNavigation.indexOf(marketDirectoryType(b.kind))||a.title.localeCompare(b.title,locale)||a.key.localeCompare(b.key))
}
