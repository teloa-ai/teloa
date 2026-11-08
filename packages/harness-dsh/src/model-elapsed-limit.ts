import {WorkError} from '@teloa/contract'
import type {WorkBudgetService} from '@teloa/backend'

type Options={owner:string;reservationId:string;budgets:Pick<WorkBudgetService,'modelElapsedLimit'>;signal?:AbortSignal;cancel:(error:unknown)=>void}
const exhausted=()=>new WorkError('teloa/budget-exhausted','本次补跑已达到累计模型耗时上限。',{reason:'elapsed',scope:'work'})
const unavailable=()=>new WorkError('teloa/dependency-unavailable','暂时无法核验补跑的剩余耗时，已停止本次请求。')

/** 累计耗时从持久预留重读；静默流也检查，重试、并行调用与宿主重建均不重置批次。 */
export async function modelElapsedLimit(options:Options){
 const controller=new AbortController(),signal=AbortSignal.any([controller.signal,...options.signal?[options.signal]:[]])
 let timer:ReturnType<typeof setTimeout>|undefined,closed=false,pending:Promise<void>|undefined,bounded=false
 const fail=(error:unknown)=>{if(closed||signal.aborted)return;controller.abort(error);try{options.cancel(error)}catch{/* 原请求已结束仍保留本次拒绝。 */}}
 const assertCurrent=()=>signal.throwIfAborted()
 // 监测数据库不可用时不让已派发请求无限等待；不把超时当成未发送或零用量。
 async function read(){
  let deadline:ReturnType<typeof setTimeout>|undefined
  try{return await Promise.race([
   options.budgets.modelElapsedLimit(options.owner,{reservationId:options.reservationId}),
   new Promise<never>((_resolve,reject)=>{deadline=setTimeout(()=>reject(unavailable()),1000)}),
  ])}finally{if(deadline)clearTimeout(deadline)}
 }
 const check=()=>{
  if(pending)return pending
  pending=(async()=>{
   try{
    const started=performance.now(),limit=await read()
    if(closed||signal.aborted)return
    if(!limit){if(bounded)throw unavailable();return}
    bounded=true
    if(!Number.isSafeInteger(limit.remainingMs)||limit.remainingMs<0||!Number.isSafeInteger(limit.maxConcurrent)||limit.maxConcurrent<1||limit.maxConcurrent>100)throw unavailable()
    if(limit.remainingMs===0)throw exhausted()
    // 按允许的最大并发提前重读，避免新请求加入后继续沿用单请求的旧截止点。
    const delay=Math.max(1,Math.min(1000,limit.remainingMs/limit.maxConcurrent-(performance.now()-started)))
    timer=setTimeout(()=>{timer=undefined;void check()},delay)
   }catch(error){fail(error)}
  })().finally(()=>{pending=undefined})
  return pending
 }
 const close=()=>{closed=true;if(timer)clearTimeout(timer);timer=undefined}
 try{assertCurrent();await check();assertCurrent()}catch(error){close();throw error}
 return {signal,assertCurrent,close,
  async *stream<T>(source:AsyncIterable<T>):AsyncIterable<T>{
   const iterator=source[Symbol.asyncIterator]();let ended=false,onAbort:(()=>void)|undefined
   const aborted=new Promise<never>((_resolve,reject)=>{onAbort=()=>reject(signal.reason);signal.addEventListener('abort',onAbort,{once:true});if(signal.aborted)onAbort()})
   // 正常流已完成后的取消也不能留下未处理的拒绝。
   void aborted.catch(()=>{})
   try{
    while(true){
     assertCurrent();const item=await Promise.race([iterator.next(),aborted]);assertCurrent()
     if(pending)await pending;assertCurrent()
     if(item.done){ended=true;if(bounded){if(timer)clearTimeout(timer);timer=undefined;await check();assertCurrent()}return}
     yield item.value
    }
   }finally{
    if(onAbort)signal.removeEventListener('abort',onAbort)
    // 不合作的适配器可能还在 next()；等待 return() 会再次卡住取消，后续输出不再发布。
    if(!ended&&iterator.return)void Promise.resolve().then(()=>iterator.return!()).catch(()=>{})
   }
  },
 }
}
