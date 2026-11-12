import {WorkError} from './work-error.ts'
import {isRecord,resourceId} from './resources.ts'

export const industryUnloadBlockerKinds=['plan-occurrence','task-run','task','conversation-work','native-input','group-routing','group-dispatch','group-input','data-sync','artifact-publication','security-execution'] as const
export type IndustryUnloadBlocker={kind:typeof industryUnloadBlockerKinds[number];id:string}
export type IndustryUnloadProgress={requestId:string;startedAt:string;checkedAt:string;blockers:IndustryUnloadBlocker[]}
export type IndustryUnloadRequest={requestId:string;loadId:string;expectedMappingHash:string}
export type IndustryUnloadCancellation=IndustryUnloadRequest&{cancelledAt:string}
const stamp=(value:unknown):value is string=>typeof value==='string'&&Number.isFinite(Date.parse(value))&&new Date(value).toISOString()===value

export function readIndustryUnloadRequest(value:unknown):IndustryUnloadRequest{
 if(!isRecord(value)||Object.keys(value).length!==3||Object.keys(value).some(key=>!['requestId','loadId','expectedMappingHash'].includes(key))||!resourceId(value.requestId)||!resourceId(value.loadId)||typeof value.expectedMappingHash!=='string'||!/^[a-f0-9]{64}$/.test(value.expectedMappingHash))throw new WorkError('teloa/invalid-input','归档请求身份或映射指纹无效。')
 return {requestId:value.requestId.toLowerCase(),loadId:value.loadId.toLowerCase(),expectedMappingHash:value.expectedMappingHash}
}

/** 原请求的取消事实，不表示当前团队已启用，也不表示原工作已终止。 */
export function readIndustryUnloadCancellation(value:unknown):IndustryUnloadCancellation{
 if(!isRecord(value)||Object.keys(value).length!==4||!stamp(value.cancelledAt))throw new WorkError('teloa/invalid-input','取消归档回执格式不正确。')
 const {cancelledAt,...request}=value
 return {...readIndustryUnloadRequest(request),cancelledAt}
}

/** 待归档是已受理状态；它不等于卸载完成，也不代表已经终止任何原工作。 */
export function readIndustryUnloadProgress(value:unknown):IndustryUnloadProgress{
 if(!isRecord(value)||Object.keys(value).length!==4||Object.keys(value).some(key=>!['requestId','startedAt','checkedAt','blockers'].includes(key))||!resourceId(value.requestId)||!stamp(value.startedAt)||!stamp(value.checkedAt)||value.checkedAt<value.startedAt||!Array.isArray(value.blockers)||value.blockers.length>100)throw new WorkError('teloa/invalid-input','待归档进度格式不正确。')
 const seen=new Set<string>(),blockers:IndustryUnloadBlocker[]=value.blockers.map(item=>{
  if(!isRecord(item)||Object.keys(item).length!==2||!resourceId(item.id)||!industryUnloadBlockerKinds.some(kind=>kind===item.kind))throw new WorkError('teloa/invalid-input','待归档工作清单格式不正确。')
  const key=JSON.stringify([item.kind,item.id.toLowerCase()]);if(seen.has(key))throw new WorkError('teloa/invalid-input','待归档工作清单重复。');seen.add(key)
  return {kind:item.kind as IndustryUnloadBlocker['kind'],id:item.id.toLowerCase()}
 })
 return {requestId:value.requestId.toLowerCase(),startedAt:value.startedAt,checkedAt:value.checkedAt,blockers}
}
