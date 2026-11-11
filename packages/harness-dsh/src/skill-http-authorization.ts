import type {ToolExecution} from '@deepseek-ai/dsh-tools'
import {WorkError,isRecord,readApplicationSkillHttpSource,skillApplicationHttpToolName as skillHttpToolName,type ApplicationSkillHttpSource,type TaskToolArgumentRule} from '@teloa/contract'
import {resolveSessionLineage,type LineageSession} from './subagent-lineage.ts'
export {skillHttpToolName}

type CallerFields={sessionId:string;runId?:string;roleId?:string}
export type SkillHttpCaller={sessionId:string}&({runId?:never;roleId?:never}|{runId:string;roleId:string;source:ApplicationSkillHttpSource})
export type SkillHttpAuditEvent=CallerFields&{event:'skill-application.deny';skill:string;reason:'caller'}
const forbidden=(message:string)=>new WorkError('teloa/forbidden',message)
const skillName=/^[a-z][a-z0-9-]{0,63}$/
const rawSkillOf=(args:unknown)=>isRecord(args)&&typeof args.skill==='string'&&skillName.test(args.skill)?args.skill:'(invalid)'

export function skillHttpGrantedSkills(rules:readonly TaskToolArgumentRule[]|undefined):string[]{
 const rule=rules?.find(item=>item.name===skillHttpToolName)
 if(!rule||rule.anyArguments===true)return []
 return rule.allowed.flatMap(args=>Object.keys(args).length===1&&typeof args.skill==='string'&&skillName.test(args.skill)?[args.skill]:[])
}
/** 审计身份字段：只含 sessionId 与（任务会话才有的）runId、roleId，缺省即省略。 */
const callerFields=(caller:CallerFields):CallerFields=>({sessionId:caller.sessionId,...(caller.runId===undefined?{}:{runId:caller.runId}),...(caller.roleId===undefined?{}:{roleId:caller.roleId})})
/** 任务会话调用时授权所需的运行快照（`TaskRun` 的子集）。 */
export type SkillHttpRunSnapshot={id:string;roleId:string|null;sessionId:string;skills:readonly {name:string;provider:string;managed?:{installationId:string;bundleHash:string}}[]}
export type SkillHttpAuthorizePorts={
 /** 谱系上溯读口（传 ctx）；与任务工具守卫、岗位记忆共用 `resolveSessionLineage`。 */
 agents:Parameters<typeof resolveSessionLineage<LineageSession>>[0]['agents']
 isRouting:(sessionId:string)=>boolean
 /** 与 `registerTaskToolGuard` 同一来源的运行策略（含本人勾选的技能记录）；null 表示普通会话。 */
 policy:(sessionId:string,signal:AbortSignal)=>Promise<{allowedTools:readonly string[];argumentRules?:readonly TaskToolArgumentRule[];currentArgumentRules?:readonly TaskToolArgumentRule[]}|null>
 /** 会话绑定的运行（含岗位技能快照）；普通会话 null。 */
 run:(sessionId:string,signal:AbortSignal)=>Promise<SkillHttpRunSnapshot|null>
 /** 本人普通会话且本轮有真实用户指令（原有路径）；失败抛 WorkError。 */
 ordinary:(exec:ToolExecution)=>Promise<string>
 /** 被拒即记 `skill-application.deny reason caller`（审查修复 R1 L-2）；只含技能名与已知的会话/运行/岗位标识。 */
 audit?:(event:SkillHttpAuditEvent)=>void
}
/**
 * 调用时授权（规格 2026-09-27 §5.2）：只有两条放行路径，其余一律 `teloa/forbidden`。
 * 1. 本人普通会话（运行策略为 null）→ 原有路径不变；
 * 2. 任务执行会话 → 本次运行 `allowedTools` 含本工具，且 `args.skill` 是本人在「员工 → 能力」逐项勾选的技能（审查修复 R1 M-1），
 *    并在运行岗位技能快照里固定了受管安装。调用前再按固定来源核对启停及原生可见性。
 * 子代理会话（含任务运行派生的）与群路由会话先于读策略拒绝。每次调用现读策略，撤销或取消勾选即时生效；被拒记 deny caller 审计。
 */
export function createSkillHttpAuthorizer(ports:SkillHttpAuthorizePorts):(exec:ToolExecution,args:unknown)=>Promise<SkillHttpCaller>{
 const hostRead=async<T>(read:()=>Promise<T>):Promise<T>=>{try{return await read()}catch(error){if(error instanceof WorkError)throw error;throw new WorkError('teloa/host-unavailable','技能接口授权服务暂不可用，请稍后重试。')}}
 const check=async(exec:ToolExecution,args:unknown,known:CallerFields):Promise<SkillHttpCaller>=>{
  const session=exec.agent?.session
  if(!session)return {sessionId:await ports.ordinary(exec)}
  let root:LineageSession
  try{root=resolveSessionLineage(ports,session).root}catch{throw forbidden('无法核对调用会话的来源，已拒绝。')}
  if(root.id!==session.id)throw forbidden('子 Agent 会话不能调用技能接口。')
  if(ports.isRouting(root.id))throw forbidden('群路由会话不能调用技能接口。')
  const policy=await hostRead(()=>ports.policy(root.id,exec.signal))
  if(policy===null)return {sessionId:await ports.ordinary(exec)}
  if(!policy.allowedTools.includes(skillHttpToolName))throw forbidden('本员工未获授权使用技能接口代发；需要时请在运行结论里说明，由本人到「员工 > 能力」授予。')
  const skill=isRecord(args)&&typeof args.skill==='string'?args.skill:undefined
  if(skill===undefined||!skillHttpGrantedSkills(policy.argumentRules).includes(skill))throw forbidden('本人未勾选该技能的接口代发授权；需要时请在运行结论里说明，由本人到「员工 > 能力」勾选。')
  if(policy.currentArgumentRules!==undefined&&!skillHttpGrantedSkills(policy.currentArgumentRules).includes(skill))throw forbidden('员工当前已撤销该技能的接口使用权限。')
  const run=await hostRead(()=>ports.run(root.id,exec.signal))
  if(!run||run.roleId===null||run.sessionId!==root.id)throw forbidden('无法核对本次运行，已拒绝。')
  known.runId=run.id;known.roleId=run.roleId
  const snapshot=run.skills.find(item=>item.name===skill)
  if(!snapshot)throw forbidden('该技能不在本次运行的员工技能中。')
  if(snapshot.provider!=='teloa-market'||!snapshot.managed)throw forbidden('只有市场受管安装的技能可以在员工任务中代发。')
  const source=readApplicationSkillHttpSource({skill:snapshot.name,installationId:snapshot.managed.installationId,bundleHash:snapshot.managed.bundleHash})
  return {sessionId:root.id,runId:run.id,roleId:run.roleId,source}
 }
 return async(exec,args)=>{
  const known:CallerFields={sessionId:exec.agent?.session.id??''}
  try{return await check(exec,args,known)}catch(error){
   if(error instanceof WorkError&&(error.code==='teloa/forbidden'||error.code==='teloa/not-bound'))ports.audit?.({event:'skill-application.deny',skill:rawSkillOf(args),reason:'caller',...callerFields(known)})
   throw error
  }
 }
}
