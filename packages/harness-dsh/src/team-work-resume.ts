import {createHash} from 'node:crypto'
import {WorkError,industryUpdateCanonical,readTeamWorkResumeRequest,readTeamWorkResumeConfirm,readTeamWorkResumePreview,readTeamWorkResumeReceipt} from '@teloa/contract'
import type {TeamWorkResumeService,WorkAccessLease} from '@teloa/backend'
export const teamWorkResumeOwnerEndpoints=['team-work/resume/preview','team-work/resume/confirm'] as const
const hash=(value:unknown)=>createHash('sha256').update(industryUpdateCanonical(value)).digest('hex')
const bad=()=>new WorkError('teloa/invalid-host-response','团队恢复接单回包与请求不一致。')
/** 仅本人页面装配；不向业务员工或通用模型工具开放生命周期管理。 */
export function createTeamWorkResumeHandler(owner:string,scopes:()=>Promise<readonly string[]>,get:(seal:WorkAccessLease)=>Promise<Pick<TeamWorkResumeService,'preview'|'confirm'>>){return async(endpoint:string,payload:unknown,seal:WorkAccessLease)=>{
 if(!seal||typeof seal.assertCurrent!=='function')throw new WorkError('teloa/forbidden','恢复接单仅供本人页面确认。')
 if(!(teamWorkResumeOwnerEndpoints as readonly string[]).includes(endpoint))throw new WorkError('teloa/not-found','未提供此恢复接口。')
 const confirm=endpoint.endsWith('/confirm'),request=confirm?readTeamWorkResumeConfirm(payload):readTeamWorkResumeRequest(payload)
 seal.assertCurrent();const scopeIds=await scopes();if(!scopeIds.includes(request.scope))throw new WorkError('teloa/forbidden','只能恢复本人已有业务。')
 const service=await get(seal);seal.assertCurrent();const raw=confirm?await service.confirm({ownerId:owner,scopeIds},request):await service.preview({ownerId:owner,scopeIds},request);seal.assertCurrent()
 try{
  const receipt=confirm?readTeamWorkResumeReceipt(raw):undefined,preview=receipt?.preview??readTeamWorkResumePreview(raw),{previewHash,...body}=preview
  if(preview.ownerId!==owner||preview.scope!==request.scope||previewHash!==hash(body))throw bad()
  if(receipt){const {receiptHash,...body}=receipt;if(hash(receipt.request)!==hash(request)||receiptHash!==hash(body))throw bad();return receipt}
  return preview
 }catch{throw bad()}
}}
