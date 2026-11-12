import {WorkError,roleInput} from '@teloa/contract'
import type {RoleBeforeCommit} from '@teloa/backend'
export const roleEndpoints=['roles/list','roles/create','roles/edit','roles/profile']
type RoleOperations={list:(owner:string,input:unknown)=>Promise<unknown>;create:(owner:string,input:unknown)=>Promise<unknown>;edit:(owner:string,input:unknown)=>Promise<unknown>;updateProfile?:(owner:string,input:unknown)=>Promise<unknown>}
/** 认证后的本人工作台与已核验的平台会话复用；提交检查由宿主闭包提供，不接受请求参数传入。 */
/** `checkKnowledge`：保存前按资料体积预检（超过整段进提示词上限的资料只能加入本地检索），拒绝时不写岗位。 */
export function createRoleHandler(owner:string,get:(beforeCommit?:RoleBeforeCommit)=>Promise<RoleOperations>,checkKnowledge?:(ids:string[])=>Promise<void>){
 return async(endpoint:string,payload:unknown,beforeCommit?:RoleBeforeCommit)=>{
  if(!roleEndpoints.includes(endpoint))throw new WorkError('teloa/not-found','未提供此员工接口。')
  const row=roleInput(payload,endpoint==='roles/list'?[]:endpoint==='roles/create'?['requestId','fields']:endpoint==='roles/profile'?['roleId','expectedVersion','expectedProfile','profile']:['roleId','expectedVersion','fields','expectedProfile'])
  if(endpoint==='roles/create'&&row.fields&&typeof row.fields==='object'&&!Array.isArray(row.fields)&&(row.fields as {kind?:unknown}).kind==='twin')throw new WorkError('teloa/conflict','分身随个人空间默认提供，无需创建。')
  const knowledge=endpoint!=='roles/list'&&row.fields&&typeof row.fields==='object'&&!Array.isArray(row.fields)?(row.fields as {knowledge?:unknown}).knowledge:undefined
  if(checkKnowledge&&Array.isArray(knowledge)&&knowledge.length&&knowledge.every(id=>typeof id==='string'))await checkKnowledge(knowledge as string[])
  await beforeCommit?.()
  const service=await get(beforeCommit)
  if(endpoint==='roles/profile'){
   if(!service.updateProfile)throw new WorkError('teloa/source-unavailable','员工资料保存服务尚未接入。')
   return service.updateProfile(owner,payload)
  }
  return endpoint==='roles/list'?service.list(owner,payload):endpoint==='roles/create'?service.create(owner,payload):service.edit(owner,payload)
 }
}
