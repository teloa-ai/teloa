import {createHash} from 'node:crypto'
import type {TeamConfigurationRevisionService} from '@teloa/backend'
import {WorkError,isRecord,isBusinessScopeKey,taskInput,industryUpdateCanonical,readTeamConfigurationRevision,readTeamConfigurationHistory,readTeamConfigurationComparison,type TeamConfigurationRevision} from '@teloa/contract'

export const teamConfigurationEndpoints=['team-configuration/current','team-configuration/history','team-configuration/get','team-configuration/compare'] as const
type Ports=Pick<TeamConfigurationRevisionService,'current'|'history'|'get'|'compare'>
const bad=()=>new WorkError('teloa/invalid-host-response','团队资源组合返回的身份或摘要不一致。')
const digest=(value:unknown)=>createHash('sha256').update(industryUpdateCanonical(value)).digest('hex')
function revision(value:unknown,owner:string,scope:string):TeamConfigurationRevision{
 try{const result=readTeamConfigurationRevision(value),{hash,...body}=result;if(result.ownerId!==owner||result.scope!==scope||hash!==digest(body)||result.snapshotHash!==digest(result.snapshot))throw bad();return result}catch{throw bad()}
}
/** 只读页面接口。范围取本人的实际业务目录，未注册为员工或后台执行工具。 */
export function createTeamConfigurationHandler(owner:string,scopes:()=>Promise<readonly string[]>,get:()=>Promise<Ports>){return async(endpoint:string,payload:unknown)=>{
 if(!(teamConfigurationEndpoints as readonly string[]).includes(endpoint))throw new WorkError('teloa/not-found','未提供此团队组合接口。')
 const input=taskInput(payload,endpoint.endsWith('/history')?['scope','before','limit']:endpoint.endsWith('/get')||endpoint.endsWith('/compare')?['scope','version']:['scope'])
 if(!isBusinessScopeKey(input.scope))throw new WorkError('teloa/invalid-input','需要明确的业务范围。')
 const scope=input.scope,scopeIds=await scopes();if(!scopeIds.includes(scope))throw new WorkError('teloa/forbidden','只能读取本人已有业务的资源组合。')
 const actor={ownerId:owner,scopeIds},service=await get()
 if(endpoint.endsWith('/compare')){
  const response=await service.compare(actor,input)
  try{const result=readTeamConfigurationComparison(response),{comparisonHash,...body}=result;revision(result.target,owner,scope);if(result.target.version!==input.version||comparisonHash!==digest(body))throw bad();return result}catch{throw bad()}
 }
 if(endpoint.endsWith('/get')){const result=revision(await service.get(actor,input),owner,scope);if(result.version!==input.version)throw bad();return result}
 if(endpoint.endsWith('/history')){
  const response=await service.history(actor,input)
  let page;try{page=readTeamConfigurationHistory(response)}catch{throw bad()}
  if(page.items.some(item=>item.ownerId!==owner||item.scope!==scope||input.before!==undefined&&item.version>=Number(input.before))||page.items.length>Number(input.limit??20))throw bad();return page
 }
 const result=await service.current(actor,input)
 if(!isRecord(result)||Object.keys(result).length!==2||typeof result.matchesCurrent!=='boolean'||result.revision===null&&result.matchesCurrent)throw bad()
 return {revision:result.revision===null?null:revision(result.revision,owner,scope),matchesCurrent:result.matchesCurrent}
}}
