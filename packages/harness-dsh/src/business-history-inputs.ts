import {createHash} from 'node:crypto'
import type {SessionEvent} from '@deepseek-ai/dsh-session'
import type {BusinessHistoryInput} from '@teloa/backend'
import {WorkError,businessObjectReference,readBusinessRecordSnapshot,readBusinessRecordPage,type BusinessChangeSet} from '@teloa/contract'

const names=new Set(['teloa_business_records_read','teloa_business_records_write','teloa_business_change_prepare','teloa_business_change_read','teloa_business_change_apply'])
const unavailable=()=>new WorkError('teloa/source-unavailable','旧业务工具调用与成功结果无法配对核验，历史仍保留。')
const object=(value:unknown):Record<string,any>=>{if(!value||typeof value!=='object'||Array.isArray(value))throw unavailable();return value}
function json(text:unknown){if(typeof text!=='string'||Buffer.byteLength(text)>1048576)throw unavailable();try{return object(JSON.parse(text))}catch{throw unavailable()}}
type Call=SessionEvent<'tool/call'>
function inputs(call:Call,event:SessionEvent<'tool/result'>):BusinessHistoryInput[]{
 const args=json(call.data.arguments),values=event.data.message.content.flatMap(block=>{
  if(block.type!=='text'||!block.text.trim().startsWith('{'))return []
  return [json(block.text)]
 })
 if(values.length!==1)throw unavailable()
 const value=values[0]!,readAt=new Date(event.time).toISOString(),name=call.data.name
 const reference=(raw:unknown):BusinessHistoryInput=>({kind:'record',reference:businessObjectReference(raw),readAt})
 const snapshot=(raw:unknown):BusinessHistoryInput=>{const snapshot=readBusinessRecordSnapshot(raw);return {...reference({scope:snapshot.scope,type:snapshot.type,id:snapshot.id,version:snapshot.version,snapshotHash:snapshot.snapshotHash}),kind:'record',snapshot} as BusinessHistoryInput}
 if(name.startsWith('teloa_business_change_')){
  const document=object(value.currentRecordVerified===false?value.historicalDraft:value) as BusinessChangeSet
  if(document.schema!=='teloa.business-change-set/v1'||args.changeSetId!==undefined&&args.changeSetId!==document.id||name==='teloa_business_change_apply'&&(args.expectedRevision!==document.revision||args.expectedDigest!==document.digest))throw unavailable()
  return [{kind:'change',document,readAt}]
 }
 const mode=name==='teloa_business_records_write'?'write':args.mode??'directory'
 if(mode==='directory'||mode==='type')return []
 if(mode==='get'){
  const result=snapshot(value.snapshot),ref=(result as Extract<BusinessHistoryInput,{kind:'record'}>).reference
  if(ref.type!==args.type||ref.id!==args.id||args.version!==undefined&&ref.version!==args.version)throw unavailable()
  return [result]
 }
 if(mode==='list'){
  if(!Array.isArray(value.items)||value.items.length>100)throw unavailable()
  if(!value.items.length)return []
  const page=readBusinessRecordPage(value,object(value.items[0]).scope,{...(args.archived===undefined?{}:{archived:args.archived}),...(args.collection===undefined?{}:{collection:args.collection})})
  if(page.items.length>(args.limit??20)||page.items.some(item=>item.type!==args.type))throw unavailable()
  return page.items.map(snapshot)
 }
 if(mode==='receipt'||mode==='write'){
  if(mode==='receipt'&&value.requestId!==args.requestId)throw unavailable()
  if(mode==='receipt'&&value.result===null)return []
  if(!Array.isArray(value.items)||value.items.length<1||value.items.length>50)throw unavailable()
  return value.items.map(item=>{const r=object(item),{operation:_,...ref}=r;if(ref.scope!==value.scope)throw unavailable();return reference(ref)})
 }
 if(mode==='recent-writes'){
  if(!Array.isArray(value.items)||value.items.length>4)throw unavailable()
  return value.items.flatMap(raw=>{const row=object(raw);if(row.scope!==value.scope||!Array.isArray(row.operations)||row.operations.length>50)throw unavailable();return row.operations.map((op:unknown)=>{const ref=object(op).reference;if(object(ref).scope!==value.scope)throw unavailable();return reference(ref)})})
 }
 throw unavailable()
}
/** 原生执行事件才是入口；助手意图、任意工具正文和自报 provenance 均不能冒充调用。 */
export function businessHistoryInputs(events:unknown):BusinessHistoryInput[]{
 if(!Array.isArray(events))throw unavailable()
 const pending=new Map<string,Call>(),declared=new Set<string>(),result=new Map<string,BusinessHistoryInput>()
 for(const event of events as SessionEvent[]){
  if(event?.type==='assistant/message')for(const block of event.data?.message?.content??[])if(block.type==='tool-call'&&names.has(block.name))declared.add(block.id)
  if(event?.type==='tool/call'&&names.has(event.data?.name)){pending.set(event.data.callId,event);continue}
  if(event?.type!=='tool/result')continue
  const message=event.data?.message,call=pending.get(message?.toolCallId)
  if(!call){if(message?.isError!==true&&declared.has(message?.toolCallId))throw unavailable();continue}
  pending.delete(message.toolCallId)
  if(message.isError===true)continue
  if(message.isError!==false||message.role!=='tool'||message.source?.kind!=='tool'||message.source.callId!==call.data.callId||!Number.isSafeInteger(call.seq)||!Number.isSafeInteger(event.seq)||event.seq<=call.seq||!Number.isSafeInteger(call.time)||!Number.isSafeInteger(event.time)||call.time<0||event.time<call.time||event.data.turn!==call.data.turn||event.data.step!==call.data.step||event.sourceEventSeqs?.length!==1||event.sourceEventSeqs[0]!==call.seq)throw unavailable()
  for(const input of inputs(call,event)){
   // 相同固定结果在旧长会话里反复读取，只核验一份并保留最早时间；不同正文仍须分别送入摘要核对。
   const {readAt,...body}=input,key=createHash('sha256').update(JSON.stringify(body)).digest('hex'),previous=result.get(key)
   if(!previous||readAt<previous.readAt)result.set(key,input)
   if(result.size>4096)throw unavailable()
  }
 }
 return [...result.values()]
}
