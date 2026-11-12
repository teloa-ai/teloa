import {mcpToolFullName,type TaskToolArgumentRule} from '@teloa/contract'
import type {IndustryMcpConnectionReadiness,IndustryMcpConnectionService} from '@teloa/backend'
import {isNativeToolName} from './native-tool-access.ts'

/** 只观察 DSH 全局工具注册表里的完整工具名，不猜测服务器、不发起调用。 */
export function createIndustryMcpReadiness(observe:()=>readonly {name:string}[],now:()=>string):IndustryMcpConnectionReadiness{
 return {async ready(definition,signal){
  signal.throwIfAborted()
  const names=new Set(observe().map(tool=>tool.name)),missing=definition.tools.map(tool=>mcpToolFullName(definition.serverName,tool)).filter(name=>!names.has(name))
  if(missing.length)return {ready:false,reason:'缺少工具：'+missing.join('、')}
  return {ready:true,observedAt:now()}
 }}
}

type TeamMcp=Pick<IndustryMcpConnectionService,'activeToolRulesForRoleInTransaction'|'teamServerNamesInTransaction'>

/** 团队原生连接按当前采用发放候选。普通连接仍可独立授权。 */
export async function employeeMcpToolRules(service:TeamMcp,db:Parameters<TeamMcp['activeToolRulesForRoleInTransaction']>[0],
 owner:string,roleId:string,scope:string|undefined,managed:(excludedServers?:ReadonlySet<string>)=>TaskToolArgumentRule[]){
 const team=await service.activeToolRulesForRoleInTransaction(db,owner,roleId,scope)
 const independent=managed().length?managed(await service.teamServerNamesInTransaction(db,owner)):[]
 return [...team,...independent].filter(rule=>!isNativeToolName(rule.name))
}

export function narrowEmployeeMcpToolRules(rules:readonly TaskToolArgumentRule[],candidates:readonly TaskToolArgumentRule[]){
 const permitted=new Set(candidates.map(rule=>rule.name))
 return rules.filter(rule=>!rule.name.startsWith('mcp__')||isNativeToolName(rule.name)||permitted.has(rule.name))
}
