import type {Context} from '@deepseek-ai/cordis'
import type {Agent} from '@deepseek-ai/dsh-agent'
import type {} from '@deepseek-ai/dsh-experimental-agent-team'
import type {} from '@deepseek-ai/dsh-jobs'
import type {} from '@deepseek-ai/dsh-subagent'
import type {} from '@deepseek-ai/dsh-api-session-controller'
import {Session,SessionLogOffset} from '@deepseek-ai/dsh-session'
import {readSessionEvents} from './session-events.ts'

/** 只在真实终态检查点之后排除仍挂起的工作；idle 本身不是完成证据。 */
export async function nativeWorkOutstanding(ctx:Context,root:Agent,pending:(id:string)=>boolean,externalSettled?:(parentId:string,childId:string)=>boolean):Promise<boolean>{
 const jobs=ctx.get('jobs'),teams=ctx.get('agentTeams')
 const busy=(agent:Agent,isRoot=false)=>!isRoot&&agent.status==='running'||agent.inbox.nextTurn.length>0||agent.inbox.nextStep.length>0||pending(agent.id)||!!jobs?.list(agent.id).some(job=>!['completed','failed','killed'].includes(job.status))
 if(busy(root,true))return true
 const descendants=new Set([root.id]),agents=ctx.agents.list()
 for(let changed=true;changed;){changed=false;for(const agent of agents)if(agent.session.header.parentSession&&descendants.has(agent.session.header.parentSession)&&!descendants.has(agent.id)){descendants.add(agent.id);changed=true}}
 for(const agent of agents)if(agent!==root&&descendants.has(agent.id)&&busy(agent))return true
 if(teams?.tryMembership(root)){
  if(teams.listMembers(root).some(member=>member.id!==root.id&&(member.status==='running'||member.status==='provisioning')))return true
  if(teams.listTasks(root).some(task=>task.status==='pending'||task.status==='in_progress'))return true
 }
 const subagents=ctx.get('subagents')
 if(subagents){
  // 不以“未驻留”推断结束；通过正式目录与冷日志复核，不启动子 Agent。
  for(const child of await subagents.listDescendants(root.id)){
   if(child.kind==='diagnostic')return true
   if(child.mode==='external'){if(!externalSettled?.(child.parentId,child.id))return true;continue}
   const live=ctx.agents.get(child.id)
   if(live&&busy(live))return true
   const cold=live?undefined:await ctx.sessionController.inspect(child.id)
   const session=live?.session??Session.create(child.id,cold!.events,cold!.meta,SessionLogOffset(cold!.inheritedEventCount))
   if(session.header.parentSession!==child.parentId)return true
   const inbox=ctx.sessionProjections.stateOf(session,'inbox'),events=live?readSessionEvents(session):cold!.events
   const last=[...events].reverse().find(event=>event.seq>=session.inheritedEventCount&&(event.type==='turn/start'||event.type==='turn/end'))
   if(!inbox||inbox['next-turn'].length||inbox['next-step'].length||last?.type!=='turn/end'||last.data.reason.kind==='aborted'&&last.data.reason.reason.kind==='disposed')return true
  }
 }
 return false
}
