import {WorkError,isRecord,isBusinessScopeKey} from './index.ts'
import type {BusinessFieldValue} from './business-data.ts'
export type BusinessRecordFieldValue={name:string;value:BusinessFieldValue}
export type BusinessRecordTarget={scope:string;type:string}
export type BusinessRecordCreate=BusinessRecordTarget&{requestId:string;title:string;summary:string;fields:BusinessRecordFieldValue[]}
export type BusinessRecordEdit=BusinessRecordTarget&{id:string;expectedVersion:number;requestId:string;title?:string;summary?:string;fields:BusinessRecordFieldValue[]}
export type BusinessRecordArchive=BusinessRecordTarget&{id:string;expectedVersion:number;requestId:string}
export type BusinessRecordGet=BusinessRecordTarget&{id:string;version?:number}
export const businessRecordCollections=['all','current','previous','unclassified','local'] as const
export type BusinessRecordCollection=Exclude<typeof businessRecordCollections[number],'all'>
export type BusinessRecordBaseline={mappingId:string;generation:number}
export type BusinessRecordBaselineSummary=BusinessRecordBaseline&{title:string;source:string;createdAt:string;current:boolean}
export type BusinessRecordBaselineList=BusinessRecordTarget&{limit:number;cursor?:string}
export type BusinessRecordBaselinePage=BusinessRecordTarget&{items:BusinessRecordBaselineSummary[];nextCursor?:string}
export type BusinessRecordList=BusinessRecordBaselineList&{collection?:typeof businessRecordCollections[number];archived?:boolean;baseline?:BusinessRecordBaseline}
/** 来源归属是当前投影，不写入不可变业务快照；旧客户端仍可读取原列表。 */
export type BusinessRecordListPage=import('./business-data.ts').BusinessDataPage&{collection?:{basis:string;baseline?:BusinessRecordBaseline;items:Array<{id:string;status:BusinessRecordCollection}>}}
export const businessRecordValueLimits={title:240,summary:4000,field:2000} as const
export const businessRecordDatetimeFormat='YYYY-MM-DDTHH:mm:ss.sssZ'
export const businessRecordDatetimeExample='2026-10-28T15:11:38.000Z'
const invalid=()=>new WorkError('teloa/invalid-input','本地业务记录参数不正确。')
const text=(v:unknown,max:number,empty=false):v is string=>typeof v==='string'&&v===v.trim()&&(empty||v.length>0)&&v.length<=max&&!/[\x00-\x08\x0b\x0c\x0e-\x1f\x7f]/.test(v)
const fieldValue=(v:unknown):v is BusinessFieldValue=>typeof v==='boolean'||typeof v==='number'&&Number.isFinite(v)||text(v,2000,true)
const version=(v:unknown)=>Number.isSafeInteger(v)&&Number(v)>0&&Number(v)<=2147483647
const stamp=(v:unknown):v is string=>typeof v==='string'&&Number.isFinite(Date.parse(v))&&new Date(v).toISOString()===v
const uuid=(v:unknown):v is string=>typeof v==='string'&&/^[a-f0-9]{8}-[a-f0-9]{4}-[1-8][a-f0-9]{3}-[89ab][a-f0-9]{3}-[a-f0-9]{12}$/i.test(v)
function exact(value:unknown,keys:string[]):Record<string,unknown>{if(!isRecord(value)||Object.keys(value).some(k=>!keys.includes(k)))throw invalid();return value}
function target(row:Record<string,unknown>):BusinessRecordTarget{if(!isBusinessScopeKey(row.scope)||row.scope==='general'||!text(row.type,80))throw invalid();return {scope:row.scope,type:row.type}}
/** 单选、多选与回包共用记录身份边界，不从显示名称猜测或修正身份。 */
export function isBusinessRecordId(value:unknown):value is string{return text(value,200)&&/^[\p{L}\p{N}][\p{L}\p{N}._:@/+ -]*$/u.test(value)}
function id(row:Record<string,unknown>):string{if(!isBusinessRecordId(row.id))throw invalid();return row.id}
function assertTextLength(value:unknown,field:string,maxLength:number):void{
 if(typeof value==='string'&&value.length>maxLength)throw new WorkError('teloa/invalid-input','字段「'+field+'」长度为 '+value.length+'，最多 '+maxLength+'（按 UTF-16 代码单元计）。',{reason:'field-value-too-long',field,actualLength:value.length,maxLength,lengthUnit:'utf16-code-units'})
}
function fields(value:unknown):BusinessRecordFieldValue[]{
 if(!Array.isArray(value)||value.length>50)throw invalid()
 const result=value.map(v=>{const row=exact(v,['name','value']);if(!text(row.name,80))throw invalid();assertTextLength(row.value,row.name,businessRecordValueLimits.field);if(!fieldValue(row.value))throw invalid();return {name:row.name,value:row.value}})
 if(new Set(result.map(f=>f.name)).size!==result.length)throw invalid()
 return result.sort((a,b)=>a.name<b.name?-1:a.name>b.name?1:0)
}
export function readBusinessRecordReceipt(value:unknown):{requestId:string}{const row=exact(value,['requestId']);if(!uuid(row.requestId))throw invalid();return {requestId:row.requestId.toLowerCase()}}
export function readBusinessRecordCreate(value:unknown):BusinessRecordCreate{
 const row=exact(value,['scope','type','requestId','title','summary','fields'])
 assertTextLength(row.title,'title',businessRecordValueLimits.title);assertTextLength(row.summary,'summary',businessRecordValueLimits.summary)
 if(!text(row.title,businessRecordValueLimits.title)||!text(row.summary,businessRecordValueLimits.summary,true))throw invalid()
 return {...target(row),...readBusinessRecordReceipt({requestId:row.requestId}),title:row.title,summary:row.summary,fields:fields(row.fields)}
}
export function readBusinessRecordEdit(value:unknown):BusinessRecordEdit{
 const row=exact(value,['scope','type','id','expectedVersion','requestId','title','summary','fields'])
 assertTextLength(row.title,'title',businessRecordValueLimits.title);assertTextLength(row.summary,'summary',businessRecordValueLimits.summary)
 if(!version(row.expectedVersion)||(row.title!==undefined&&!text(row.title,businessRecordValueLimits.title))||(row.summary!==undefined&&!text(row.summary,businessRecordValueLimits.summary,true)))throw invalid()
 return {...target(row),id:id(row),expectedVersion:Number(row.expectedVersion),...readBusinessRecordReceipt({requestId:row.requestId}),...(row.title===undefined?{}:{title:row.title as string}),...(row.summary===undefined?{}:{summary:row.summary as string}),fields:fields(row.fields)}
}
export function readBusinessRecordArchive(value:unknown):BusinessRecordArchive{
 const row=exact(value,['scope','type','id','expectedVersion','requestId']);if(!version(row.expectedVersion))throw invalid()
 return {...target(row),id:id(row),expectedVersion:Number(row.expectedVersion),...readBusinessRecordReceipt({requestId:row.requestId})}
}
export function readBusinessRecordGet(value:unknown):BusinessRecordGet{
 const row=exact(value,['scope','type','id','version']);if(row.version!==undefined&&!version(row.version))throw invalid()
 return {...target(row),id:id(row),...(row.version===undefined?{}:{version:Number(row.version)})}
}
function baseline(row:Record<string,unknown>):BusinessRecordBaseline{
 if(typeof row.mappingId!=='string'||!/^[a-zA-Z0-9][a-zA-Z0-9-]{0,119}$/.test(row.mappingId)||typeof row.generation!=='number'||!Number.isSafeInteger(row.generation)||row.generation<1)throw invalid()
 return {mappingId:row.mappingId,generation:row.generation}
}
function pageInput(row:Record<string,unknown>):BusinessRecordBaselineList{
 if(typeof row.limit!=='number'||!Number.isSafeInteger(row.limit)||row.limit<1||row.limit>100||row.cursor!==undefined&&!text(row.cursor,2048))throw invalid()
 return {...target(row),limit:row.limit,...typeof row.cursor==='string'?{cursor:row.cursor}:{}}
}
export function readBusinessRecordBaselineList(value:unknown):BusinessRecordBaselineList{
 return pageInput(exact(value,['scope','type','limit','cursor']))
}
export function readBusinessRecordBaselinePage(value:unknown,input:BusinessRecordBaselineList):BusinessRecordBaselinePage{
 const bad=()=>new WorkError('teloa/invalid-host-response','同步基线列表回包不一致。')
 try{
  const row=exact(value,['scope','type','items','nextCursor'])
  if(row.scope!==input.scope||row.type!==input.type||!Array.isArray(row.items)||row.items.length>input.limit||
   row.nextCursor!==undefined&&(!text(row.nextCursor,2048)||row.nextCursor===input.cursor||row.items.length!==input.limit))throw bad()
  const items=row.items.map(value=>{
   const item=exact(value,['mappingId','generation','title','source','createdAt','current'])
   if(!text(item.title,120)||!text(item.source,193)||!stamp(item.createdAt)||typeof item.current!=='boolean')throw bad()
   return {...baseline(item),title:item.title,source:item.source,createdAt:item.createdAt,current:item.current}
  })
  if(new Set(items.map(item=>item.mappingId+':'+item.generation)).size!==items.length)throw bad()
  return {scope:input.scope,type:input.type,items,...typeof row.nextCursor==='string'?{nextCursor:row.nextCursor}:{}}
 }catch{throw bad()}
}
export function readBusinessRecordList(value:unknown):BusinessRecordList{
 const row=exact(value,['scope','type','limit','cursor','collection','archived','baseline'])
 if(row.collection!==undefined&&!businessRecordCollections.includes(row.collection as never)||row.archived!==undefined&&typeof row.archived!=='boolean'||
  row.baseline!==undefined&&row.collection!==undefined&&row.collection!=='all')throw invalid()
 return {...pageInput(row),...(row.collection===undefined?{}:{collection:row.collection as NonNullable<BusinessRecordList['collection']>}),...(row.archived===undefined?{}:{archived:row.archived as boolean}),
  ...row.baseline!==undefined?{baseline:baseline(exact(row.baseline,['mappingId','generation']))}:{}}
}

/** 浏览器与宿主共用固定快照的结构边界；摘要字节核对仍由存储服务负责。 */
export function readBusinessRecordSnapshot(value:unknown,scope?:string):import('./business-data.ts').BusinessObjectSnapshot{
 const bad=()=>new WorkError('teloa/invalid-host-response','本地业务记录回包不一致。')
 if(!isRecord(value))throw bad()
 // tombstone保留原observedAt/receivedAt，只追加归档时刻；两者不要求同时发生。
 const r=value,keys=['scope','type','id','version','snapshotHash','title','source','observedAt','receivedAt','quality','summary','fields']
 if(keys.some(k=>!Object.hasOwn(r,k))||Object.keys(r).some(k=>!keys.includes(k)&&k!=='deletedAt')||!isBusinessScopeKey(r.scope)||r.scope==='general'||scope!==undefined&&r.scope!==scope||!text(r.type,80)||!isBusinessRecordId(r.id)||!version(r.version)||typeof r.snapshotHash!=='string'||!/^[a-f0-9]{64}$/.test(r.snapshotHash)||!text(r.title,240)||!text(r.source,120)||!stamp(r.observedAt)||!stamp(r.receivedAt)||r.receivedAt<r.observedAt||!['complete','missing'].includes(String(r.quality))||!text(r.summary,4000,true)||!Array.isArray(r.fields)||r.fields.length>50||Object.hasOwn(r,'deletedAt')&&!stamp(r.deletedAt))throw bad()
 const labels:string[]=[]
 for(const field of r.fields){if(!isRecord(field)||Object.keys(field).length!==2||!text(field.label,120)||!fieldValue(field.value))throw bad();labels.push(field.label)}
 if(new Set(labels).size!==labels.length)throw bad()
 return r as import('./business-data.ts').BusinessObjectSnapshot
}
export function readBusinessRecordPage(value:unknown,scope:string,selection:Pick<BusinessRecordList,'collection'|'archived'|'baseline'>={}):BusinessRecordListPage{
 const bad=()=>new WorkError('teloa/invalid-host-response','本地业务记录列表回包不一致。')
 if(!isRecord(value)||Object.keys(value).some(k=>!['schema','sourceId','capturedAt','items','nextCursor','collection'].includes(k))||value.schema!=='teloa.business-data-page/v1'||!text(value.sourceId,120)||typeof value.capturedAt!=='string'||!Number.isFinite(Date.parse(value.capturedAt))||new Date(value.capturedAt).toISOString()!==value.capturedAt||!Array.isArray(value.items)||value.items.length>100||Object.hasOwn(value,'nextCursor')&&!text(value.nextCursor,2048))throw bad()
 const items=value.items.map(item=>readBusinessRecordSnapshot(item,scope))
 if(items.some(item=>(item.deletedAt!==undefined)!==(selection.archived===true)||item.receivedAt>(value.capturedAt as string)||item.deletedAt!==undefined&&item.deletedAt>(value.capturedAt as string))||new Set(items.map(item=>item.type+'\0'+item.id)).size!==items.length)throw bad()
 const collection=value.collection
 if((selection.collection!==undefined||selection.baseline!==undefined)&&collection===undefined)throw bad()
 if(collection!==undefined){
  if(!isRecord(collection)||Object.keys(collection).sort().join(',')!==(selection.baseline?'baseline,basis,items':'basis,items')||typeof collection.basis!=='string'||!/^[a-f0-9]{64}$/.test(collection.basis)||!Array.isArray(collection.items)||collection.items.length!==items.length)throw bad()
  if(selection.baseline){
   if(!isRecord(collection.baseline)||Object.keys(collection.baseline).length!==2||collection.baseline.mappingId!==selection.baseline.mappingId||collection.baseline.generation!==selection.baseline.generation)throw bad()
  }
  for(let i=0;i<items.length;i++){
   const row=collection.items[i],item=items[i]!
   if(!isRecord(row)||Object.keys(row).sort().join(',')!=='id,status'||row.id!==item.id||!businessRecordCollections.includes(row.status as never)||row.status==='all'||selection.collection!==undefined&&selection.collection!=='all'&&row.status!==selection.collection||(row.status==='local')!==(item.source==='本地记录')||
    selection.baseline&&row.status!=='current'&&row.status!=='previous')throw bad()
  }
 }
 return {...value,items} as BusinessRecordListPage
}

export type BusinessRecordBatchOperation=
 |({operation:'create'}&Omit<BusinessRecordCreate,'scope'|'requestId'>)
 |({operation:'edit'}&Omit<BusinessRecordEdit,'scope'|'requestId'>)
 |({operation:'archive'}&Omit<BusinessRecordArchive,'scope'|'requestId'>)
export type BusinessRecordBatch={requestId:string;scope:string;operations:BusinessRecordBatchOperation[]}
export type BusinessRecordBatchResult={requestId:string;scope:string;items:import('./business-data.ts').BusinessObjectSnapshot[]}
/** 批次只有一个范围与请求身份；字段结构/归一继续沿单条读取器。 */
export function readBusinessRecordBatch(value:unknown):BusinessRecordBatch{
 const row=exact(value,['requestId','scope','operations']),{requestId}=readBusinessRecordReceipt({requestId:row.requestId})
 if(!isBusinessScopeKey(row.scope)||row.scope==='general'||!Array.isArray(row.operations)||row.operations.length<1||row.operations.length>50)throw invalid()
 const scope=row.scope,targets=new Set<string>()
 const operations=row.operations.map((value):BusinessRecordBatchOperation=>{
  if(!isRecord(value)||Object.hasOwn(value,'scope')||Object.hasOwn(value,'requestId'))throw invalid()
  const {operation,...body}=value,input={...body,scope,requestId}
  const parsed=operation==='create'?readBusinessRecordCreate(input):operation==='edit'?readBusinessRecordEdit(input):operation==='archive'?readBusinessRecordArchive(input):undefined
  if(!parsed)throw invalid()
  const {scope:_,requestId:__,...result}=parsed
  if('id' in result){const key=JSON.stringify([result.type,result.id]);if(targets.has(key))throw invalid();targets.add(key)}
  return {operation,...result} as BusinessRecordBatchOperation
 })
 return {requestId,scope,operations}
}
