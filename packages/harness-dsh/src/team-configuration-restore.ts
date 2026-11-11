import {createHash} from 'node:crypto'
import {WorkError,industryUpdateCanonical,readTeamConfigurationRestoreRequest,readTeamConfigurationRestoreConfirm,readTeamConfigurationRestorePreview,readTeamConfigurationRestoreReceipt,type TeamConfigurationRevision} from '@teloa/contract'
import type {TeamConfigurationRestoreService,WorkAccessLease} from '@teloa/backend'
export const teamConfigurationRestoreOwnerEndpoints=['team-configuration/restore/preview','team-configuration/restore/confirm'] as const
const hash=(v:unknown)=>createHash('sha256').update(industryUpdateCanonical(v)).digest('hex')
const invalid=()=>new WorkError('teloa/invalid-host-response','团队配置恢复回包与请求不一致。')
function revision(value:TeamConfigurationRevision){const {hash:digest,...body}=value;if(digest!==hash(body)||value.snapshotHash!==hash(value.snapshot))throw invalid()}
/** 仅在真实本人 browserPeer 分支装配，不登记为模型或通用恢复工具。 */
export function createTeamConfigurationRestoreHandler(owner:string,scopes:()=>Promise<readonly string[]>,get:(seal:WorkAccessLease)=>Promise<Pick<TeamConfigurationRestoreService,'preview'|'confirm'>>){return async(endpoint:string,payload:unknown,seal:WorkAccessLease)=>{
 if(!seal||typeof seal.assertCurrent!=='function')throw new WorkError('teloa/forbidden','恢复仅供本人页面确认。')
 if(!teamConfigurationRestoreOwnerEndpoints.includes(endpoint as typeof teamConfigurationRestoreOwnerEndpoints[number]))throw new WorkError('teloa/not-found','未提供此恢复接口。')
 const confirm=endpoint.endsWith('/confirm'),request=confirm?readTeamConfigurationRestoreConfirm(payload):readTeamConfigurationRestoreRequest(payload)
 seal.assertCurrent();const scopeIds=await scopes();if(!scopeIds.includes(request.scope))throw new WorkError('teloa/forbidden','只能恢复本人已有业务的配置。')
 const service=await get(seal);seal.assertCurrent();const raw=confirm?await service.confirm({ownerId:owner,scopeIds},request):await service.preview({ownerId:owner,scopeIds},request);seal.assertCurrent()
 try{
  if(confirm){const result=readTeamConfigurationRestoreReceipt(raw),{receiptHash,...body}=result;revision(result.target);revision(result.result);const baseline=result.packageLayout?.base??result.selectionBase;if(baseline)revision(baseline);if(result.ownerId!==owner||industryUpdateCanonical(request)!==industryUpdateCanonical(result.request)||receiptHash!==hash(body))throw invalid();return result}
  const result=readTeamConfigurationRestorePreview(raw),{previewHash,...body}=result,{comparisonHash,...comparison}=result.comparison;revision(comparison.target)
  if(comparison.ownerId!==owner||comparison.scope!==request.scope||comparison.target.version!==request.version||industryUpdateCanonical(request.selection??null)!==industryUpdateCanonical(result.selection??null)||previewHash!==hash(body)||comparisonHash!==hash(comparison))throw invalid();return result
 }catch{throw invalid()}
}}
