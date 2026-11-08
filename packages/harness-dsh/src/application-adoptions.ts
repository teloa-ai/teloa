import {createHash} from 'node:crypto'
import {WorkError,isRecord,resourceId,industryUpdateCanonical,readApplicationAdoptionSource,readApplicationAdoptionCommand,readApplicationAdoptionDirectory,readApplicationAdoptionCandidates,readApplicationAdoptionHistory,readApplicationAdoptionPreview,readApplicationAdoptionReceipt} from '@teloa/contract'
import type {ApplicationAdoptionService,WorkAccessLease} from '@teloa/backend'
export const applicationAdoptionOwnerEndpoints=['application-adoptions/directory','application-adoptions/candidates','application-adoptions/preview','application-adoptions/change','application-adoptions/history','application-adoptions/receipt'] as const
const hash=(v:unknown)=>createHash('sha256').update(industryUpdateCanonical(v)).digest('hex')
const invalid=()=>new WorkError('teloa/invalid-host-response','应用采用回包与请求不一致。')
type Method='directory'|'candidates'|'preview'|'change'|'history'|'receipt'
/** 采用定义的本人页面入口；员工执行工具不能调用配置写口。 */
export function createApplicationAdoptionHandler(owner:string,scopes:()=>Promise<readonly string[]>,get:(seal:WorkAccessLease)=>Promise<Pick<ApplicationAdoptionService,Method>>){return async(endpoint:string,payload:unknown,seal:WorkAccessLease)=>{
 if(!seal||typeof seal.assertCurrent!=='function')throw new WorkError('teloa/forbidden','应用版本切换需要本人确认。')
 if(!applicationAdoptionOwnerEndpoints.includes(endpoint as typeof applicationAdoptionOwnerEndpoints[number]))throw new WorkError('teloa/not-found','未提供此应用采用接口。')
 if(!isRecord(payload))throw new WorkError('teloa/invalid-input','应用采用请求不完整。')
 const method=endpoint.slice('application-adoptions/'.length) as Method,command=method==='change'?readApplicationAdoptionCommand(payload):undefined,source=method==='preview'?readApplicationAdoptionSource(payload.source):undefined
 const keys:Record<Exclude<Method,'change'|'preview'>,string[]>={directory:['loadId'],candidates:['loadId','itemInstanceId','query','cursor'],history:['loadId','before'],receipt:['requestId']}
 if(method==='preview'&&Object.keys(payload).length!==1||method!=='change'&&method!=='preview'&&(Object.keys(payload).some(k=>!keys[method].includes(k))||!resourceId(method==='receipt'?payload.requestId:payload.loadId))||method==='candidates'&&(!resourceId(payload.itemInstanceId)||payload.cursor!==undefined&&!resourceId(payload.cursor)||payload.query!==undefined&&(typeof payload.query!=='string'||payload.query.length>200))||method==='history'&&payload.before!==undefined&&!resourceId(payload.before))throw new WorkError('teloa/invalid-input','请选择应用所属的业务包及有效分页。')
 seal.assertCurrent();const scopeIds=await scopes(),service=await get(seal);seal.assertCurrent();const raw=await service[method]({ownerId:owner,scopeIds},command??(source?{source}:payload));seal.assertCurrent()
 const preview=(v:unknown)=>{const result=readApplicationAdoptionPreview(v),{impactDigest,...body}=result;if(result.ownerId!==owner||result.changes.some(c=>!scopeIds.includes(c.scope))||hash(body)!==impactDigest)throw invalid();return result}
 const receipt=(v:unknown)=>{const result=readApplicationAdoptionReceipt(v);preview(result.preview);return result}
 try{
  if(method==='directory'){const result=readApplicationAdoptionDirectory(raw);if(result.items.some(s=>s.loadId!==payload.loadId||!scopeIds.includes(s.scope)))throw invalid();return result}
  if(method==='candidates')return readApplicationAdoptionCandidates(raw)
  if(method==='history'){const result=readApplicationAdoptionHistory(raw);for(const r of result.items)receipt(r);return result}
  if(method==='preview'){const result=preview(raw);if(industryUpdateCanonical(result.source)!==industryUpdateCanonical(source))throw invalid();return result}
  const result=receipt(raw);if(method==='receipt'){if(result.requestId!==payload.requestId)throw invalid();return result}
  if(result.requestId!==command!.requestId||result.preview.impactDigest!==command!.expectedImpactDigest||industryUpdateCanonical(result.preview.source)!==industryUpdateCanonical(command!.source))throw invalid();return result
 }catch{throw invalid()}
}}
