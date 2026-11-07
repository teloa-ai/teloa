import {WorkError,projectEmployeeEndpoints,projectInput,readProjectEmployeeMutation} from '@teloa/contract'
import type {ProjectEmployeeService} from '@teloa/backend'

/** 仅装配到本人浏览器 RPC，不进入模型、插件或通用管理分发。 */
export function createProjectEmployeeHandler(owner:string,get:()=>Promise<Pick<ProjectEmployeeService,'list'|'change'>>){
 return async(endpoint:string,payload:unknown,signal?:AbortSignal)=>{
  if(!(projectEmployeeEndpoints as readonly string[]).includes(endpoint))throw new WorkError('teloa/not-found','未提供此项目成员接口。')
  const input=endpoint==='project-employees/change'?readProjectEmployeeMutation(payload):projectInput(payload,['projectId','cursor','limit'])
  signal?.throwIfAborted();const service=await get();signal?.throwIfAborted()
  return endpoint==='project-employees/change'?service.change(owner,input,signal):service.list(owner,input)
 }
}
