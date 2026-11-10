import {WorkError,readApplicationExecutorStatus,type ApplicationExecutorStatus} from '@teloa/contract'

type Snapshot={generation:number;executor?:ApplicationExecutorStatus;executorLoading:boolean;executorError?:unknown}
export type ExecutionNodeApi=ReturnType<typeof createExecutionNodeApi>

/** 同一连接的 Skill 与本地 MCP 共用只读健康状态；缓存不能作为执行或授权凭据。 */
export function createExecutionNodeApi(call:(endpoint:string,input:unknown)=>Promise<unknown>,now=Date.now){
 let state:Snapshot={generation:0,executorLoading:false},checkedAt=0,inflight:Promise<ApplicationExecutorStatus>|undefined
 const listeners=new Set<()=>void>(),emit=()=>{for(const listener of listeners)try{listener()}catch{/* 观察者不改变健康检查结果。 */}}
 const refresh=(force=false):Promise<ApplicationExecutorStatus>=>{
  if(inflight)return inflight
  if(!force&&state.executor&&now()-checkedAt<30000&&now()>=checkedAt)return Promise.resolve(state.executor)
  const generation=state.generation
  let resolve!:(value:ApplicationExecutorStatus)=>void,reject!:(error:unknown)=>void
  const pending=new Promise<ApplicationExecutorStatus>((done,fail)=>{resolve=done;reject=fail})
  inflight=pending;state={generation,executorLoading:true};emit()
  void(async()=>{
   try{
    const raw=await call('applications/executor',{})
    if(state.generation!==generation)throw new WorkError('teloa/host-unavailable','运行节点连接已变化，请重新检查。')
    const executor=readApplicationExecutorStatus(raw)
    checkedAt=now();state={generation,executor,executorLoading:false};emit();return executor
   }catch(error){if(state.generation===generation){state={generation,executorLoading:false,executorError:error};emit()}throw error}
   finally{if(inflight===pending)inflight=undefined}
  })().then(resolve,reject)
  return pending
 }
 return {
  getSnapshot:()=>state,subscribe(listener:()=>void){listeners.add(listener);return()=>{listeners.delete(listener)}},refresh,
  invalidate(){inflight=undefined;checkedAt=0;state={generation:state.generation+1,executorLoading:false};emit()},
 }
}
