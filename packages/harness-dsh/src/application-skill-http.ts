import type {Context} from '@deepseek-ai/cordis'
import type {ToolExecution} from '@deepseek-ai/dsh-tools'
import {WorkError,readApplicationSkillHttpCall,readApplicationSkillHttpSource,skillApplicationHttpToolName,type ApplicationSkillHttpSource} from '@teloa/contract'
import type {ApplicationAccessService,ApplicationCaller} from '@teloa/backend'
import type {SkillHttpCaller} from './skill-http-authorization.ts'
import {registerApplicationTool,type PreparedApplicationCall} from './application-tool.ts'
import type {ApplicationHttpTransport} from './application-http.ts'

type RuntimePorts={owner:string;service:()=>Promise<ApplicationAccessService>;source:(skill:string)=>Promise<ApplicationSkillHttpSource|undefined>;skillCaller:(exec:ToolExecution,args:unknown)=>Promise<SkillHttpCaller>;caller:(exec:ToolExecution,args:unknown)=>Promise<ApplicationCaller>;visible:(exec:ToolExecution,source:ApplicationSkillHttpSource)=>Promise<boolean>;approvalPolicy:(exec:ToolExecution)=>string|undefined;transport?:ApplicationHttpTransport}
/** 每次准备和发送前都核对 Skill 及应用权限；加载 Skill 不产生应用权限。 */
export function createSkillHttpApplicationPreparer(ports:RuntimePorts):(exec:ToolExecution)=>Promise<PreparedApplicationCall>{
 return async exec=>{
  const {skill,call}=readApplicationSkillHttpCall(exec.arguments),identity=await ports.skillCaller(exec,exec.arguments)
  const installed=identity.runId===undefined?await ports.source(skill):identity.source
  if(!installed)throw new WorkError('teloa/dependency-unavailable','技能安装尚未就绪。')
  const source=readApplicationSkillHttpSource(installed)
  if(source.skill!==skill)throw new WorkError('teloa/forbidden','技能安装来源不一致。')
  if(!await ports.visible(exec,source))throw new WorkError('teloa/forbidden','技能未启用或不属于当前工作的固定安装。')
  const args={application:call.application,operation:call.operation,parameters:JSON.stringify(call.parameters)},run=await ports.caller(exec,args)
  if(identity.sessionId!==run.sessionId||identity.runId!==undefined&&(identity.runId!==run.id||identity.roleId!==run.roleId)||identity.runId===undefined&&run.roleId!==null)throw new WorkError('teloa/forbidden','技能与应用调用身份不一致。')
  exec.signal.throwIfAborted()
  return {call,run,source}
 }
}
export function registerSkillHttpApplicationTool(ctx:Context,ports:RuntimePorts):void{
 registerApplicationTool(ctx,{...ports,prepare:createSkillHttpApplicationPreparer(ports),tool:{name:skillApplicationHttpToolName,description:'Call an explicitly granted HTTP application operation while using an enabled, installed skill. Use skill, application, operation and parameters (a JSON object encoded as a string). Named operations are preferred; @http requires a separate restricted HTTP grant. The platform resolves the current caller, fixed connection and credentials. Loading a skill does not grant application permissions. Never provide a URL, connection ID, employee ID or credentials. Approval follows the application operation policy. Do not retry an unknown outcome.',parameters:{skill:{type:'string',required:true},application:{type:'string',required:true},operation:{type:'string',required:true},parameters:{type:'string',required:true}}}})
}
