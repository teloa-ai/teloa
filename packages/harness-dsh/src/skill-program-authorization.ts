import {isDeepStrictEqual} from 'node:util'
import type {ToolExecution} from '@deepseek-ai/dsh-tools'
import {WorkError,skillProgramToolName,skillProgramUseGrants,type SkillProgramExecutionPermit} from '@teloa/contract'
import type {TaskRun} from '@teloa/backend'
import type {TaskToolPolicyReader} from './task-tool-guard.ts'
import type {SkillProgramToolPorts} from './skill-program-tool.ts'

type Ports={owner:string;eligible:(exec:ToolExecution)=>boolean;policy:TaskToolPolicyReader;run:(sessionId:string,signal:AbortSignal)=>Promise<TaskRun|null>;permits:(run:TaskRun,signal:AbortSignal)=>Promise<SkillProgramExecutionPermit[]>}
const denied=()=>new WorkError('teloa/forbidden','当前员工工作未获准使用此固定技能脚本，请核对员工能力和任务准备状态。')
/** 身份和许可均由实际会话及已准备工作解析；模型没有安装、员工或密钥参数。 */
export function createTaskSkillProgramAuthorizer(ports:Ports):SkillProgramToolPorts['authorize']{return async(exec,call)=>{
 exec.signal.throwIfAborted()
 const session=exec.agent?.session
 if(!session||!ports.eligible(exec))throw denied()
 const policy=await ports.policy(session.id,exec.signal)
 if(!policy||!policy.allowedTools.includes(skillProgramToolName)||policy.stopRequested||policy.interactive||policy.textOnly)throw denied()
 const use=skillProgramUseGrants(policy.argumentRules).find(use=>use.skill===call.skill&&use.script===call.script)
 if(!use||policy.currentArgumentRules!==undefined&&!skillProgramUseGrants(policy.currentArgumentRules).some(current=>isDeepStrictEqual(current,use)))throw denied()
 const run=await ports.run(session.id,exec.signal)
 if(!run||!run.roleId||run.sessionId!==session.id||run.nativeRequestId!==policy.nativeRequestId||!['submitting','accepted','active'].includes(run.state)||run.stopRequestedAt!==null||!skillProgramUseGrants(run.argumentRules).some(current=>isDeepStrictEqual(current,use)))throw denied()
 const skill=run.skills.find(skill=>skill.name===use.skill)
 if(skill?.provider!=='teloa-market'||skill.managed?.installationId!==use.installationId||skill.managed.bundleHash!==use.bundleHash)throw denied()
 const permit=(await ports.permits(run,exec.signal)).find(permit=>permit.source.skill===use.skill&&permit.source.installationId===use.installationId&&permit.source.bundleHash===use.bundleHash)
 if(!permit||!ports.eligible(exec))throw denied()
 exec.signal.throwIfAborted()
 return {source:permit.source,authorization:{ownerId:ports.owner,subject:{kind:'employee',id:run.roleId},runId:run.id,invocationId:exec.callId,programDigest:permit.digest,permissionVersion:permit.permissionVersion,availabilityVersion:permit.availabilityVersion,state:'granted'}}
}}
