import type {Context} from '@deepseek-ai/cordis'
import {defineTool,type ParameterSchemaSpec} from '@deepseek-ai/dsh-tools'
import {WorkError,applicationFields,applicationId,applicationManagementToolNames} from '@teloa/contract'
import type {ApplicationManagementService,ApplicationManagement} from '@teloa/backend'
import type {BusinessConversationAuthorizationPorts} from './business-conversation-authorization.ts'
import {createResourceManagementGate} from './conversation-resource-management.ts'
import {conversationInstructionMutationRequestId} from './conversation-mutation.ts'

type Ports={authorization:BusinessConversationAuthorizationPorts;service:()=>Promise<ApplicationManagementService>;discover:(input:unknown,check:Awaited<ReturnType<ApplicationManagementService['discoveryGuard']>>,signal:AbortSignal)=>Promise<unknown>;admitText:(text:string)=>void}
const required={type:'string',required:true} as const,role={roleId:required},target={...role,connectionId:required},change={...target,expectedDigest:required}
const definitions=[
 {name:'teloa_employee_application_connections',read:true,description:'为当前业务员工读取工作空间已有连接的候选摘要，每页最多 50 项。候选不代表已授权，不返回其他员工的绑定或账号；选定连接后读取该员工的配置。',parameters:{...role,after:{type:'string'}}},
 {name:'teloa_employee_application_get',read:true,description:'读取当前业务员工在指定应用连接上的实际绑定、账号元数据、默认选择、已授权操作及可选操作。凭据不返回密钥；未绑定或 MCP 未发现时操作候选可能为空。后续修改使用本次 digest；工作空间已有账号可按本人明确要求共享绑定。',parameters:target},
 {name:'teloa_employee_application_binding',read:false,description:'按本人指令，为当前业务员工绑定已有账号或撤销此连接绑定。绑定前须暂停员工；撤销立即约束后续调用。credentialId 来自该连接已确认的账号目录，无认证应用省略；不能提交密钥、换共享账号或给员工增加操作权限。',parameters:{...change,action:{type:'string',enum:['bind','unbind'],required:true},credentialId:{type:'string'}}},
 {name:'teloa_employee_application_permissions',read:false,description:'按本人明确范围替换当前业务员工在这一个连接的操作许可，保留其他连接及其他工具；空数组撤销此连接的操作。新增或扩大权限须先暂停员工。operation 来自当前候选，parameterLimits 是 JSON 对象字符串；受限 HTTP 必须单独提供 httpScope。连接与账号绑定不因此改变，未来新增 MCP 工具不自动获权。',parameters:{...change,permissions:{type:'array',required:true,items:{type:'object',additionalProperties:false,properties:{operation:required,parameterLimits:{type:'string'},confirmation:{type:'string',enum:['always','never']},httpScope:{type:'string'}}}}}},
 {name:'teloa_employee_application_selection',read:false,description:'按本人明确要求为当前业务员工选用或取消选用已有连接，只影响后续新工作。取消选用会清除该连接的默认目标；账号绑定、当前操作许可和在途工作保持。选用不自动授权，无有效账号或权限时仍待配置。需停止在途调用时使用撤权或撤销绑定。使用最新 digest。',parameters:{...change,action:{type:'string',enum:['select','unselect'],required:true}}},
 {name:'teloa_employee_application_default',read:false,description:'将已绑定且有操作许可的连接设为当前业务员工今后工作的应用默认连接。不能扩大权限或改变已准备工作的目标；使用最新 digest。',parameters:change},
 {name:'teloa_employee_application_discover',read:false,description:'按本人指令使用该业务员工已绑定账号发现远端 MCP 工具。只握手和读取目录，不执行业务工具、不授权；新增工具须另行配置许可。发现后重新读取配置和 digest。',parameters:change},
] as const
const names=new Set<string>(applicationManagementToolNames)
export function registerApplicationManagementTools(ctx:Context,ports:Ports):()=>void{
 const owner=ports.authorization.owner,gate=createResourceManagementGate(ports.authorization,owner)
 const validate=(name:string,args:unknown)=>{const definition=definitions.find(value=>value.name===name)!;const row=applicationFields(args,Object.keys(definition.parameters));for(const [key,value] of Object.entries(definition.parameters))if('required'in value&&value.required&&!Object.hasOwn(row,key))throw new WorkError('teloa/invalid-input','应用管理参数不完整。');applicationId(row.roleId);if(row.connectionId!==undefined)applicationId(row.connectionId);if(name==='teloa_employee_application_selection'&&row.action!=='select'&&row.action!=='unselect')throw new WorkError('teloa/invalid-input','请选择选用或取消选用。');if(name==='teloa_employee_application_binding'&&row.action!=='bind'&&row.action!=='unbind')throw new WorkError('teloa/invalid-input','请选择绑定或撤销绑定。');ports.admitText(JSON.stringify(row));return row}
 for(const definition of definitions)ctx.tools.register(defineTool({...definition,parameters:definition.parameters as ParameterSchemaSpec,output:{schema:{type:'string'},render:(_args,value)=>[{type:'text',text:value}]},execute:async(args,exec)=>{
  try{
   const authorization=await gate(exec,false,!definition.read),management:ApplicationManagement={scope:authorization.scope,sessionId:authorization.sessionId,...(authorization.instruction?{instructionId:authorization.instruction.messageId}:{}),assertCurrent:authorization.assertCurrent},row=validate(definition.name,args),service=await ports.service()
   let value:unknown,current:Awaited<ReturnType<ApplicationManagementService['get']>>|undefined
   if(definition.name==='teloa_employee_application_connections')value=await service.connections(owner,row,management)
   else if(definition.name==='teloa_employee_application_get'){current=await service.get(owner,row,management);value=current}
   else{
    const requestId=conversationInstructionMutationRequestId({ownerId:owner,sessionId:authorization.sessionId,instruction:authorization.instruction!},definition.name,exec.callId)
    if(definition.name==='teloa_employee_application_discover'){
     const check=await service.discoveryGuard(owner,row,management)
     value=await ports.discover({requestId,subject:{kind:'employee',id:row.roleId},connectionId:row.connectionId},check,exec.signal)
    }else{
     const {action,...input}=row,operation=definition.name==='teloa_employee_application_binding'||definition.name==='teloa_employee_application_selection'?action:definition.name==='teloa_employee_application_default'?'default':'permissions'
     value=await service.change(owner,{...input,operation,requestId},management)
    }
   }
   await management.assertCurrent()
   current??=definition.name==='teloa_employee_application_connections'?undefined:await service.get(owner,{roleId:row.roleId,connectionId:row.connectionId},management)
   await management.assertCurrent()
   const result=JSON.stringify({schema:'teloa.capability-result/v1',sessionId:management.sessionId,operation:definition.name,value,...(current?{current,resource:{kind:'role-tools',id:current.role.id,ownerId:owner,title:current.role.name,version:current.role.version,state:current.role.state}}:{})})
   ports.admitText(result);return result
  }catch(error){if(error instanceof WorkError){ports.admitText(error.message);throw new WorkError(error.code,error.message)}throw new WorkError('teloa/host-unavailable','员工应用配置暂不可用，请重新读取后重试。')}
 }}))
 return ctx.on('tools/pre-execute',async(exec,next)=>{if(!names.has(exec.name))return next();try{validate(exec.name,exec.arguments);await gate(exec,true,!definitions.find(value=>value.name===exec.name)!.read)}catch(error){return {kind:'deny',reason:error instanceof WorkError?error.message:'无法核对当前业务的应用管理权限。'}}return next()},{prepend:true})
}
