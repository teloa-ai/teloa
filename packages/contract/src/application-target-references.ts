import {WorkError} from './work-error.ts'
import {applicationFields,applicationId,applicationText,readApplicationConnection,type ApplicationConnection} from './application-access.ts'
import {readApplicationTargets,type ApplicationTarget} from './application-targets.ts'
import {encodeEmployeeMention,singleEmployeeMention,type EmployeeMentionReference} from './employee-mention.ts'

/** 员工引用只用于候选和原输入核对，不授予员工执行权限。省略表示本人候选。 */
export type ApplicationTargetContext={sessionId:string;employee?:EmployeeMentionReference}
export type ApplicationTargetReferenceRequest=ApplicationTargetContext&{requestId:string;target:ApplicationTarget}
export type ApplicationTargetCandidates=ApplicationTargetContext&{candidates:ApplicationConnection[]}
export function readApplicationTargetContext(value:unknown):ApplicationTargetContext{
 const row=applicationFields(value,['sessionId','employee'])
 const employee=row.employee===undefined?undefined:singleEmployeeMention(encodeEmployeeMention(applicationFields(row.employee,['roleId','roleVersion']) as EmployeeMentionReference))
 return {sessionId:applicationText(row.sessionId,512),...(employee?{employee}:{})}
}
export function readApplicationTargetReferenceRequest(value:unknown):ApplicationTargetReferenceRequest{
 const row=applicationFields(value,['requestId','sessionId','target','employee'])
 return {requestId:applicationId(row.requestId),...readApplicationTargetContext({sessionId:row.sessionId,...(row.employee===undefined?{}:{employee:row.employee})}),target:readApplicationTargets([row.target])[0]!}
}
export function readApplicationTargetCandidates(value:unknown):ApplicationTargetCandidates{
 const row=applicationFields(value,['sessionId','candidates','employee'])
 if(!Array.isArray(row.candidates))throw new WorkError('teloa/invalid-input','应用目标候选不完整。')
 const candidates=row.candidates.map(readApplicationConnection)
 if(new Set(candidates.map(c=>c.id)).size!==candidates.length||candidates.some(c=>c.state!=='active'))throw new WorkError('teloa/invalid-input','应用目标候选不一致。')
 return {...readApplicationTargetContext({sessionId:row.sessionId,...(row.employee===undefined?{}:{employee:row.employee})}),candidates}
}
export function readApplicationTargetReferenceIds(value:unknown):string[]{
 if(!Array.isArray(value)||value.length>128)throw new WorkError('teloa/invalid-input','应用目标引用数量不正确。')
 const ids=value.map(applicationId).sort()
 if(new Set(ids).size!==ids.length)throw new WorkError('teloa/invalid-input','应用目标引用重复。')
 return ids
}
const prefix='[[teloa-application-target:'
export function encodeApplicationTargetReference(id:string):string{return prefix+applicationId(id)+']]'}
export function parseApplicationTargetReferences(text:string):string[]{
 const ids=new Set<string>();let cursor=0,count=0
 while(true){
  const start=text.indexOf('[[teloa-application-target',cursor);if(start<0)break
  const end=text.indexOf(']]',start)
  if(!text.startsWith(prefix,start)||end<0||++count>128)throw new WorkError('teloa/invalid-input','应用目标引用不正确，请重新选择连接。')
  const id=applicationId(text.slice(start+prefix.length,end))
  if(encodeApplicationTargetReference(id)!==text.slice(start,end+2))throw new WorkError('teloa/invalid-input','应用目标引用不正确。')
  ids.add(id);cursor=end+2
 }
 return [...ids].sort()
}
