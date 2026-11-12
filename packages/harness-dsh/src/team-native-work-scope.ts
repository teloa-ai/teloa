import {createHash} from 'node:crypto'
import type {TeamNativeWorkHostPorts} from './team-native-work.ts'
type Db=Parameters<TeamNativeWorkHostPorts['inspect']>[0]
import type {Agent} from '@deepseek-ai/dsh-agent'
import type {UserMessage} from '@deepseek-ai/dsh-session'
import {BusinessScopeService,readStoredRole,resolveConversationEmployeeMention,type ProjectRuntimeActor,type TeamNativeActor} from '@teloa/backend'
import {WorkError} from '@teloa/contract'

type Ports={
 owner:string
 excluded:(sessionId:string)=>boolean
 inspect:(db:Db,sessionId:string)=>Promise<ProjectRuntimeActor>
 ordinaryScope:(db:Db,sessionId:string)=>Promise<string|undefined>
 runState:(db:Db,sessionId:string)=>Promise<string|undefined>
}
/** 归属只从当前正式绑定读取；不会因登记而获得员工、项目或工具权限。 */
export function createTeamNativeScopeInspector(ports:Ports){
 return async(db:Db,agent:Agent,message:UserMessage|undefined,_producer:string):Promise<TeamNativeActor|null>=>{
  if(ports.excluded(agent.id))return null
  const actor=await ports.inspect(db,agent.id)
  if(actor.sessionId!==agent.id)throw new WorkError('teloa/forbidden','原生工作的会话归属不一致。')
  let root=actor
  const ancestors=new Set<string>([agent.id])
  while(root.kind==='subagent'){
   if(!root.parentSessionId||ancestors.has(root.parentSessionId)||ancestors.size>=32)throw new WorkError('teloa/forbidden','原生子会话的父工作无法核对。')
   ancestors.add(root.parentSessionId);root=await ports.inspect(db,root.parentSessionId)
  }
  if(root.kind==='task'){
   const state=await ports.runState(db,root.sessionId)
   if(!state)throw new WorkError('teloa/conflict','原任务执行归属暂不可核对。')
   if(state!=='ended')return null // 在途 Task Run 已在归档清单登记。
  }
  // 手动继续子会话也是新输入。工具内的真实派生输入已走父许可，不会到此重新预约。
  const business=root.kind==='ordinary'?await ports.ordinaryScope(db,root.sessionId):undefined
  const scopes=[business??actor.scope]
  let selected:{roleId:string;roleVersion:number;scope:string}|null=null
  // 只解析这条本人输入，不能沿用上一轮的 @员工 缓存。
  if(actor.kind==='ordinary'&&business===undefined&&message?.source.kind==='user'){
   const text=message.content.filter(block=>block.type==='text').map(block=>block.text).join('\n')
   const mention=await resolveConversationEmployeeMention({owner:ports.owner,
    role:async id=>{const row=(await db.query('select * from teloa_roles where owner_id=$1 and id=$2 for share',[ports.owner,id])).rows[0];return row?readStoredRole(row):null},
    context:async()=>({sessionId:agent.id,scopeId:actor.scope,eligible:true,fingerprint:JSON.stringify([agent.id,actor.scope]),availableScopes:['general',...(await new BusinessScopeService(db).authorizationLabels(ports.owner,true)).map(row=>row.scope)]}),
   },agent.id,text)
   if(mention){scopes.push(mention.scopeId);selected={roleId:mention.role.id,roleVersion:mention.role.version,scope:mention.scopeId}}
  }
  const binding={sessionId:actor.sessionId,rootId:root.sessionId,kind:actor.kind,scope:actor.scope,business:business??null,taskId:actor.taskId??null,roleId:actor.roleId??null,roleVersion:actor.roleVersion??null,authorizationVersion:actor.roleAuthorizationVersion??null,selected}
  const roleIds=[actor.roleId,root.roleId,selected?.roleId].filter((id):id is string=>id!==undefined)
  return {scopes:[...new Set(scopes)].sort(),binding:createHash('sha256').update(JSON.stringify(binding)).digest('hex'),...(roleIds.length?{roleIds:[...new Set(roleIds)].sort()}:{})}
 }
}
