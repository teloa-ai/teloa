import {WorkError,isRecord,readPlanCatchupRequest,readPlanCatchupPreview,readPlanCatchupConfirm,readPlanCatchupReceipt,readPlanCatchupLookup,readPlanCatchupProgress,readPlanCatchupHistoryInput,readPlanCatchupHistory,type PlanCatchupPreview,type PlanCatchupRequest,type PlanCatchupConfirm,type PlanCatchupHistoryCursor} from '@teloa/contract'
import {recoveryStorageError} from './recovery-error.ts'
type Journal={read:()=>string|null;write:(value:string)=>void;clear:()=>void}
type Command={ownerId:string;request:PlanCatchupConfirm}
const invalid=()=>Error('补跑回包与原计划、范围或确认不一致，已保留原请求。')
const equal=(a:unknown,b:unknown)=>JSON.stringify(a)===JSON.stringify(b)
function command(value:unknown):Command{if(!isRecord(value)||Object.keys(value).length!==2||typeof value.ownerId!=='string'||!value.ownerId.trim()||value.ownerId.length>128)throw invalid();return {ownerId:value.ownerId,request:readPlanCatchupConfirm(value.request)}}

export function createPlanCatchupApi(call:(method:string,payload:unknown)=>Promise<unknown>,journal?:Journal,newId=()=>crypto.randomUUID()){
 let pending:Command|undefined,error:Error|undefined,busy=false,stored:string|null|undefined
 try{const raw=stored=journal?.read();if(raw!==undefined&&raw!==null){if(raw.length>20000)throw Error();const stored=JSON.parse(raw);if(!isRecord(stored)||Object.keys(stored).length!==2||stored.schema!=='teloa.plan-catchup-command/v1')throw Error();pending=command(stored.command)}}catch{error=recoveryStorageError()}
 const current=()=>{if(journal&&journal.read()!==stored)throw new WorkError('teloa/conflict','另一页面已更改补跑恢复记录，请重新读取。')}
 const clear=()=>{if(journal&&journal.read()!==null)current();journal?.clear();if(journal&&journal.read()!==null)throw new WorkError('teloa/recovery-clear-failed','补跑恢复记录尚未清除。');stored=journal?null:undefined;pending=undefined}
 const save=(fixed:Command)=>{const text=JSON.stringify({schema:'teloa.plan-catchup-command/v1',command:fixed});if(journal){if(journal.read()!==text)current();journal.write(text);if(journal.read()!==text)throw new WorkError('teloa/recovery-write-failed','补跑请求未可靠保存，尚未发送。');stored=text}}
 const send=async(ownerId:string,planId:string)=>{
  if(error)throw error
  if(!pending||busy||pending.ownerId!==ownerId||pending.request.request.planId!==planId)throw Error('请在原计划中核对补跑确认。')
  busy=true;const fixed=pending
  try{
   save(fixed)
   const receipt=readPlanCatchupReceipt(await call('plans/catchup/confirm',fixed.request))
   if(receipt.ownerId!==fixed.ownerId||receipt.planId!==planId||receipt.requestId!==fixed.request.requestId||!equal(receipt.limits,fixed.request.request.limits)||!equal(receipt.items.map(i=>i.key).sort(),fixed.request.selectedKeys))throw invalid()
   clear();return receipt
  }catch(cause){
   // 仅确定性拒绝可清除；断线、坏回包和服务端未知故障保留完全相同的确认身份。
   if(isRecord(cause)&&cause.rejected===true&&['teloa/invalid-input','teloa/version-conflict','teloa/forbidden','teloa/conflict','teloa/source-unavailable'].includes(String(cause.code)))clear()
   throw cause
  }finally{busy=false}
 }
 return {
  pending:()=>pending?structuredClone(pending):undefined,recoveryMessage:()=>error,
  recover:send,
  discard(){if(busy)throw Error('补跑确认仍在核对。');clear();error=undefined},
  async preview(input:PlanCatchupRequest){const request=readPlanCatchupRequest(input),result=readPlanCatchupPreview(await call('plans/catchup/preview',request));if(!equal(request,result.request))throw invalid();return result},
  confirm(ownerId:string,preview:PlanCatchupPreview,selectedKeys:string[]){
   if(error)throw error
   if(pending)throw Error('请先核对原补跑请求。')
   const fixed=readPlanCatchupPreview(preview),request=readPlanCatchupConfirm({requestId:newId(),request:fixed.request,previewHash:fixed.previewHash,selectedKeys})
   if(request.selectedKeys.some(key=>!fixed.items.some(i=>i.key===key&&i.state==='available')))throw invalid()
   pending=command({ownerId,request});return send(ownerId,request.request.planId)
  },
  async progress(ownerId:string,planId:string,batchId:string){const request=readPlanCatchupLookup({planId,batchId}),result=readPlanCatchupProgress(await call('plans/catchup/progress',request));if(result.receipt.ownerId!==ownerId||result.receipt.planId!==planId||result.receipt.id!==batchId)throw invalid();return result},
  async history(planId:string,cursor:PlanCatchupHistoryCursor|null=null){const request=readPlanCatchupHistoryInput({planId,cursor});return readPlanCatchupHistory(await call('plans/catchup/history',request))},
 }
}
export type PlanCatchupApi=ReturnType<typeof createPlanCatchupApi>
