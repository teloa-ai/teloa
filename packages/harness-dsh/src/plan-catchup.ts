import {WorkError,readPlanCatchupRequest,readPlanCatchupConfirm,readPlanCatchupPreview,readPlanCatchupReceipt,readPlanCatchupProgress,readPlanCatchupLookup,readPlanCatchupHistoryInput,readPlanCatchupHistory} from '@teloa/contract'
import type {PlanCatchupService,WorkAccessLease} from '@teloa/backend'

/** 只登记在本人 browserPeer 分支；不加入通用工具分发或自动恢复入口。 */
export const planCatchupOwnerEndpoints=['plans/catchup/preview','plans/catchup/confirm','plans/catchup/progress','plans/catchup/history'] as const
type Operations=Pick<PlanCatchupService,'preview'|'confirm'|'progress'|'history'>
export function createPlanCatchupHandler(owner:string,get:(seal:WorkAccessLease)=>Promise<Operations>){
 return async(endpoint:string,payload:unknown,seal:WorkAccessLease):Promise<unknown>=>{
  if(!owner.trim()||!seal||typeof seal.assertCurrent!=='function')throw new WorkError('teloa/forbidden','补跑仅供本人页面使用。')
  if(!planCatchupOwnerEndpoints.includes(endpoint as typeof planCatchupOwnerEndpoints[number]))throw new WorkError('teloa/not-found','未提供此补跑接口。')
  const input=endpoint.endsWith('/preview')?readPlanCatchupRequest(payload):endpoint.endsWith('/confirm')?readPlanCatchupConfirm(payload):endpoint.endsWith('/progress')?readPlanCatchupLookup(payload):readPlanCatchupHistoryInput(payload)
  seal.assertCurrent();const service=await get(seal)
  const raw=endpoint.endsWith('/preview')?await service.preview(owner,input):endpoint.endsWith('/confirm')?await service.confirm(owner,input):endpoint.endsWith('/progress')?await service.progress(owner,input):await service.history(owner,input)
  seal.assertCurrent()
  try{
   if(endpoint.endsWith('/preview')){const request=readPlanCatchupRequest(input),result=readPlanCatchupPreview(raw);if(JSON.stringify(request)!==JSON.stringify(result.request))throw Error();return result}
   if(endpoint.endsWith('/confirm')){const request=readPlanCatchupConfirm(input),result=readPlanCatchupReceipt(raw);if(result.ownerId!==owner||result.planId!==request.request.planId||result.requestId!==request.requestId||JSON.stringify(result.limits)!==JSON.stringify(request.request.limits)||JSON.stringify(result.items.map(i=>i.key).sort())!==JSON.stringify(request.selectedKeys))throw Error();return result}
   if(endpoint.endsWith('/progress')){const request=readPlanCatchupLookup(input),result=readPlanCatchupProgress(raw);if(result.receipt.ownerId!==owner||result.receipt.planId!==request.planId||result.receipt.id!==request.batchId)throw Error();return result}
   return readPlanCatchupHistory(raw)
  }catch{throw new WorkError('teloa/invalid-host-response','补跑回包与当前请求不一致。')}
 }
}
