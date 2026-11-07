import {WorkError} from './work-error.ts'
import {isRecord} from './resources.ts'
import {workUuid} from './work-events.ts'
import {isMarketCategoryKey,marketFunctionKeys,marketIndustryKeys,type MarketTaxonomy,type MarketTaxonomyDimension} from './market-taxonomy.ts'

export type MarketCategoryDefinition={key:string;label:string;labels:Record<string,string>;description:string;order:number;enabled:boolean}
export type MarketCategoryConfiguration={revision:number;functions:MarketCategoryDefinition[];industries:MarketCategoryDefinition[]}
export type MarketCategoryChange={dimension:MarketTaxonomyDimension;kind:'save';category:MarketCategoryDefinition}|{dimension:MarketTaxonomyDimension;kind:'remove';key:string}
export type MarketCategoryMutation={requestId:string;expectedRevision:number;changes:MarketCategoryChange[]}
export const marketCategoryEndpoints=['market-categories/read','market-categories/configure','market-categories/history'] as const
const bad=(message='分类配置格式不正确。')=>new WorkError('teloa/invalid-input',message)
const exact=(value:Record<string,unknown>,keys:string[])=>{if(Object.keys(value).some(key=>!keys.includes(key)))throw bad()}
const label=(value:unknown,max=120):value is string=>typeof value==='string'&&value.trim().length>0&&value.length<=max&&!/[\u0000-\u001f\u007f]/.test(value)
const dimension=(value:unknown):value is MarketTaxonomyDimension=>value==='functions'||value==='industries'
const revision=(value:unknown):value is number=>Number.isSafeInteger(value)&&Number(value)>=0

const functionNames=['办公文档','沟通与协作','内容与设计','数据与研究','开发工具','云与运维','安全','业务运营','自动化','其它']
const industryNames=['通用','网络安全','营销','媒体','软件','其它','安全运营','检测工程','应用安全','治理与合规','新媒体','电商','视频','软件工程','产品']
const englishFunctions=['Office documents','Communication','Content and design','Data and research','Developer tools','Cloud operations','Security','Business operations','Automation','Other']
const englishIndustries=['General','Cybersecurity','Marketing','Media','Software','Other','Security operations','Detection engineering','Application security','Governance and compliance','New media','E-commerce','Video','Software engineering','Product']

/** 新空间的种子；每次返回副本，后续修改由配置服务保存，不修改发布工件。 */
export function defaultMarketCategoryConfiguration():MarketCategoryConfiguration{
 const seed=(keys:readonly string[],names:string[],english:string[])=>keys.map((key,order)=>({key,label:names[order]!,labels:{en:english[order]!},description:'',order,enabled:true}))
 return {revision:0,functions:seed(marketFunctionKeys,functionNames,englishFunctions),industries:seed(marketIndustryKeys,industryNames,englishIndustries)}
}

export function readMarketCategoryDefinition(value:unknown,axis:MarketTaxonomyDimension):MarketCategoryDefinition{
 if(!isRecord(value))throw bad()
 exact(value,['key','label','labels','description','order','enabled'])
 if(!isMarketCategoryKey(value.key,axis)||!label(value.label)||typeof value.description!=='string'||value.description.length>1000||!Number.isSafeInteger(value.order)||Number(value.order)<0||Number(value.order)>100000||typeof value.enabled!=='boolean'||!isRecord(value.labels)||Object.keys(value.labels).length>32)throw bad()
 if(value.key==='other'&&!value.enabled)throw bad('“其它”分类不能停用。')
 if(value.key==='all'||value.key==='unclassified')throw bad('all 和 unclassified 是保留的筛选标识，请使用其他分类标识。')
 const labels:Record<string,string>={}
 for(const [locale,text] of Object.entries(value.labels)){
  if(!/^[a-z]{2,3}(?:-[A-Za-z0-9]{2,8}){0,2}$/.test(locale)||!label(text))throw bad('分类多语言名称格式不正确。')
  labels[locale]=text
 }
 return {key:value.key,label:value.label.trim(),labels,description:value.description,order:Number(value.order),enabled:value.enabled}
}
export function readMarketCategoryConfiguration(value:unknown):MarketCategoryConfiguration{
 if(!isRecord(value))throw bad();exact(value,['revision','functions','industries'])
 if(!revision(value.revision))throw bad()
 const read=(axis:MarketTaxonomyDimension)=>{
  const raw=value[axis];if(!Array.isArray(raw)||raw.length>256)throw bad('每个分类维度最多保存 256 项。')
  const items=raw.map(item=>readMarketCategoryDefinition(item,axis))
  if(new Set(items.map(item=>item.key)).size!==items.length||!items.some(item=>item.key==='other'&&item.enabled))throw bad('分类标识必须唯一，且须保留“其它”。')
  return items.sort((a,b)=>a.order-b.order||(a.key<b.key?-1:a.key>b.key?1:0))
 }
 return {revision:value.revision,functions:read('functions'),industries:read('industries')}
}
export function readMarketCategoryMutation(value:unknown):MarketCategoryMutation{
 if(!isRecord(value))throw bad();exact(value,['requestId','expectedRevision','changes'])
 if(!workUuid(value.requestId)||!revision(value.expectedRevision)||!Array.isArray(value.changes)||!value.changes.length||value.changes.length>256)throw bad()
 const seen=new Set<string>(),changes:MarketCategoryChange[]=value.changes.map(raw=>{
  if(!isRecord(raw)||!dimension(raw.dimension))throw bad()
  let change:MarketCategoryChange
  if(raw.kind==='save'){exact(raw,['dimension','kind','category']);change={dimension:raw.dimension,kind:'save',category:readMarketCategoryDefinition(raw.category,raw.dimension)}}
  else if(raw.kind==='remove'&&isMarketCategoryKey(raw.key,raw.dimension)&&raw.key!=='other'){exact(raw,['dimension','kind','key']);change={dimension:raw.dimension,kind:'remove',key:raw.key}}
  else throw bad('分类操作不正确，“其它”不能删除。')
  const key=change.dimension+':'+(change.kind==='save'?change.category.key:change.key)
  if(seen.has(key))throw bad('同一批次不能重复修改同一分类。');seen.add(key);return change
 })
 return {requestId:value.requestId,expectedRevision:value.expectedRevision,changes}
}
export function applyMarketCategoryChanges(current:MarketCategoryConfiguration,request:MarketCategoryMutation):MarketCategoryConfiguration{
 if(current.revision!==request.expectedRevision)throw new WorkError('teloa/version-conflict','分类配置已改变，请刷新后重试。')
 const next=structuredClone(current)
 for(const change of request.changes){
  const key=change.kind==='save'?change.category.key:change.key,items=next[change.dimension]
  const index=items.findIndex(item=>item.key===key)
  if(change.kind==='save'){if(index<0)items.push(change.category);else items[index]=change.category}
  else if(index>=0)items.splice(index,1)
 }
 next.revision++
 return readMarketCategoryConfiguration(next)
}
/** 未知、缺失、停用和删除都投影到同一“其它”；原始声明不被覆盖。 */
export function projectMarketCategoryKeys(raw:readonly string[],categories:readonly MarketCategoryDefinition[]):string[]{
 const enabled=new Set(categories.filter(item=>item.enabled).map(item=>item.key))
 return [...new Set((raw.length?raw:['other']).map(key=>enabled.has(key)?key:'other'))]
}
export function projectMarketTaxonomy(raw:{functions:readonly string[];industries:readonly string[]},configuration:MarketCategoryConfiguration):MarketTaxonomy{
 return {functions:projectMarketCategoryKeys(raw.functions,configuration.functions),industries:projectMarketCategoryKeys(raw.industries,configuration.industries)}
}
export function marketCategoryLabel(category:MarketCategoryDefinition,locale:string):string{
 return category.labels[locale]??category.labels[locale.split('-')[0]!]??category.label
}
