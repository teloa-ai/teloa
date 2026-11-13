import {createHash} from 'node:crypto'
import {WorkError,industryUpdateCanonical,readTeamPurgeImpactRequest,readTeamPurgeImpact,readTeamPurgeRequest,readTeamPurgeStatus} from '@teloa/contract'
import type {TeamPurgeImpactService,TeamPurgeService,WorkAccessLease} from '@teloa/backend'
export const teamPurgeImpactOwnerEndpoint='team-work/purge/impact'
/** 只读盘点仅供本人页面，不向员工或模型开放团队清除管理。 */
export function createTeamPurgeImpactHandler(owner:string,scopes:()=>Promise<readonly string[]>,get:()=>Promise<Pick<TeamPurgeImpactService,'inspect'>>){return async(payload:unknown,seal:WorkAccessLease)=>{
 if(!seal||typeof seal.assertCurrent!=='function')throw new WorkError('teloa/forbidden','清除影响核对仅供本人页面使用。')
 const request=readTeamPurgeImpactRequest(payload);seal.assertCurrent();const scopeIds=await scopes()
 if(!scopeIds.includes(request.scope))throw new WorkError('teloa/forbidden','只能核对本人已有业务的清除影响。')
 const service=await get();seal.assertCurrent();const raw=await service.inspect({ownerId:owner,scopeIds},request);seal.assertCurrent()
 try{const impact=readTeamPurgeImpact(raw),{impactHash,...body}=impact;if(impact.ownerId!==owner||impact.scope!==request.scope||impactHash!==createHash('sha256').update(industryUpdateCanonical(body)).digest('hex'))throw Error();return impact}catch{throw new WorkError('teloa/invalid-host-response','清除影响回包与当前业务不一致。')}
}}

export function createTeamPurgeHandler(owner:string,scopes:()=>Promise<readonly string[]>,get:()=>Promise<Pick<TeamPurgeService,'status'|'execute'>>){
 return async(endpoint:string,payload:unknown,seal:WorkAccessLease,signal:AbortSignal)=>{
  if(!seal||typeof seal.assertCurrent!=='function')throw new WorkError('teloa/forbidden','永久清除仅供本人页面确认。')
  seal.assertCurrent();signal.throwIfAborted()
  if(endpoint==='team-work/purge/status'){
   const input=readTeamPurgeImpactRequest(payload),service=await get(),result=readTeamPurgeStatus(await service.status(owner,input,seal))
   seal.assertCurrent()
   if(result&&result.scope!==input.scope)throw new WorkError('teloa/invalid-host-response','团队清除回执与原业务不一致。')
   return result
  }
  if(endpoint==='team-work/purge/confirm'){
   const input=readTeamPurgeRequest(payload),actor={ownerId:owner,scopeIds:await scopes()},service=await get()
   seal.assertCurrent();signal.throwIfAborted()
   const result=readTeamPurgeStatus(await service.execute(actor,input,seal,signal))
   seal.assertCurrent()
   if(!result||result.state!=='completed'||result.scope!==input.scope||result.requestId!==input.requestId)
    throw new WorkError('teloa/invalid-host-response','团队清除回执与原请求不一致。')
   return result
  }
  throw new WorkError('teloa/not-found','未提供此团队清除入口。')
 }
}
