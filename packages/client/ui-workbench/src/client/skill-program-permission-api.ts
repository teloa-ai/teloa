import {WorkError,applicationFields,applicationId,readSkillProgramPermissionRequest,readSkillProgramPermissionResponse,readSkillProgramView,type SkillProgramPermissionRequest} from '@teloa/contract'
import {createRecoveryGate,type RecoveryJournal} from './recovery-error.ts'
import {createExecutionNodeApi} from './execution-node-api.ts'

export type SkillProgramPermissionApi=ReturnType<typeof createSkillProgramPermissionApi>

/** 运行许可恢复只重送原请求，不连带启动程序或补授员工权限。 */
export function createSkillProgramPermissionApi(call:(endpoint:string,input:unknown)=>Promise<unknown>,owner:string,journal?:RecoveryJournal,executionNode=createExecutionNodeApi(call)){
 const gate=createRecoveryGate(journal,raw=>{const row=applicationFields(JSON.parse(raw),['format','owner','request']);if(row.format!=='teloa.skill-program-permission/v1'||row.owner!==owner)throw Error();return readSkillProgramPermissionRequest(row.request)},4096)
 let busy=false,revision=0
 const listeners=new Set<()=>void>(),changed=()=>{revision++;for(const listener of listeners)try{listener()}catch{/* 界面通知不改变许可结果。 */}}
 const send=async()=>{
  const pending=gate.pending();if(gate.recoveryMessage())throw gate.recoveryMessage()
  if(busy||!pending)throw new WorkError('teloa/conflict','请先核对原技能程序许可请求。')
  const request=structuredClone(pending);busy=true;changed()
  try{
   journal?.write(JSON.stringify({format:'teloa.skill-program-permission/v1',owner,request}))
   const raw=await call('skill-programs/change',request)
   let result:ReturnType<typeof readSkillProgramPermissionResponse>;try{result=readSkillProgramPermissionResponse(raw,request)}catch{throw new WorkError('teloa/invalid-host-response','程序许可回包与原请求不一致。')}
   journal?.clear();gate.accept(undefined);return result
  }catch(error){
   if(error&&typeof error==='object'&&'rejected' in error&&error.rejected===true&&'code' in error&&['teloa/invalid-input','teloa/forbidden','teloa/version-conflict','teloa/conflict','teloa/dependency-unavailable'].includes(String(error.code))){journal?.clear();gate.accept(undefined)}
   throw error
  }finally{busy=false;changed()}
 }
 return {
  executionNode,
  pending:()=>gate.pending()?structuredClone(gate.pending()):undefined,recoveryMessage:gate.recoveryMessage,isBusy:()=>busy,getSnapshot:()=>revision,
  subscribe(listener:()=>void){listeners.add(listener);return()=>{listeners.delete(listener)}},
  discard(){if(busy)throw new WorkError('teloa/conflict','程序许可请求正在处理。');const value=gate.discard();changed();return value},
  async get(installationId:string){const id=applicationId(installationId),raw=await call('skill-programs/get',{installationId:id});try{const result=readSkillProgramView(raw);if(result.installationId!==id)throw Error();return result}catch{throw new WorkError('teloa/invalid-host-response','程序许可返回了其他安装的状态。')}},
  async change(input:SkillProgramPermissionRequest){
   if(gate.recoveryMessage())throw gate.recoveryMessage()
   const request=readSkillProgramPermissionRequest(input),pending=gate.pending()
   if(busy||pending&&JSON.stringify(pending)!==JSON.stringify(request))throw new WorkError('teloa/conflict','请先核对原技能程序许可请求。')
   gate.accept(request);return send()
  },
  async recover(installationId:string){if(gate.pending()?.installationId!==applicationId(installationId))throw new WorkError('teloa/forbidden','待核对请求不属于当前安装。');return send()},
 }
}
