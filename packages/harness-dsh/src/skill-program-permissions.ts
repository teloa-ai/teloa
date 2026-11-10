import type {SkillProgramPermissionService} from '@teloa/backend'
import {WorkError,applicationFields,applicationId,readSkillProgramView,readSkillProgramPermissionRequest,readSkillProgramPermissionResponse,skillProgramEndpoints} from '@teloa/contract'
export {skillProgramEndpoints}
type Ports=Pick<SkillProgramPermissionService,'get'|'change'>
/** 仅供已认证的本人设置连接使用，不注册给模型或员工的资源管理工具。 */
export function createSkillProgramPermissionHandler(owner:string,get:()=>Promise<Ports>){return async(endpoint:string,payload:unknown,signal?:AbortSignal)=>{
 signal?.throwIfAborted()
 if(!(skillProgramEndpoints as readonly string[]).includes(endpoint))throw new WorkError('teloa/not-found','未提供此技能程序许可接口。')
 const bad=()=>new WorkError('teloa/invalid-host-response','技能程序许可回包与本次请求不一致。')
 if(endpoint==='skill-programs/get'){
  const row=applicationFields(payload,['installationId']),id=applicationId(row.installationId),raw=await(await get()).get(owner,{installationId:id});signal?.throwIfAborted()
  try{const result=readSkillProgramView(raw);if(result.installationId!==id)throw bad();return result}catch{throw bad()}
 }
 const request=readSkillProgramPermissionRequest(payload),raw=await(await get()).change(owner,request,async()=>{signal?.throwIfAborted()})
 try{return readSkillProgramPermissionResponse(raw,request)}catch{throw bad()}
}}
