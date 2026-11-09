import {WorkError,readProjectApplicationTargetChange,readProjectApplicationTargets,readProjectApplicationTargetView,type ApplicationTarget,type ProjectApplicationTargetChange} from '@teloa/contract'
import {recoveryStorageError} from './recovery-error.ts'
type Journal={read:()=>string|null;write:(value:string)=>void;clear:()=>void}
export function createProjectApplicationTargetsApi(call:(endpoint:string,input:unknown)=>Promise<unknown>,journal?:Journal){
 let pending:ProjectApplicationTargetChange|undefined,busy=false
 const recover=()=>{if(!pending){const raw=journal?.read();if(raw)pending=readProjectApplicationTargetChange(JSON.parse(raw))}return pending}
 const send=async(request:ProjectApplicationTargetChange)=>{
  if(busy)throw new WorkError('teloa/conflict','正在保存项目应用目标。')
  busy=true
  const stored=JSON.stringify(request)
  try{
   if(journal){const previous=journal.read();if(previous!==null&&previous!==stored)throw recoveryStorageError();journal.write(stored);if(journal.read()!==stored)throw recoveryStorageError()}
   const result=readProjectApplicationTargets(await call('applications/project-targets/save',request))
   if(result.projectId!==request.projectId||result.version!==request.expectedVersion+1||JSON.stringify(result.targets)!==JSON.stringify(request.targets))throw new WorkError('teloa/invalid-host-response','项目应用目标回执不一致，请核对原请求。')
   if(journal&&journal.read()!==stored)throw recoveryStorageError();journal?.clear();pending=undefined;return result
  }catch(error){if(error&&typeof error==='object'&&'rejected'in error&&error.rejected===true&&'code'in error&&['teloa/invalid-input','teloa/not-found','teloa/forbidden','teloa/conflict','teloa/version-conflict','teloa/dependency-unavailable'].includes(String(error.code))){if(journal&&journal.read()!==stored)throw recoveryStorageError();journal?.clear();pending=undefined}throw error}finally{busy=false}
 }
 return {
  pending:recover,
  async get(projectId:string){const view=readProjectApplicationTargetView(await call('applications/project-targets/get',{projectId}));if(view.configuration.projectId!==projectId)throw new WorkError('teloa/invalid-host-response','项目应用目标身份不一致。');return view},
  change(projectId:string,expectedVersion:number,targets:ApplicationTarget[]){if(recover())throw new WorkError('teloa/conflict','请先核对上次项目应用目标修改。');const request=readProjectApplicationTargetChange({requestId:crypto.randomUUID(),projectId,expectedVersion,targets});pending=request;return send(request)},
  retry(){const request=recover();if(!request)throw new WorkError('teloa/not-found','没有待核对的项目应用目标。');return send(request)},
 }
}
export type ProjectApplicationTargetsApi=ReturnType<typeof createProjectApplicationTargetsApi>
