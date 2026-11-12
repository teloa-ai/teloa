import type {Context} from '@deepseek-ai/cordis'
import {WorkError,roleContextText,type DigitalRole,type Conversation} from '@teloa/contract'
import type {Agent} from '@deepseek-ai/dsh-agent'
import {isSkillName} from '@deepseek-ai/dsh-skill'
import type {} from '@deepseek-ai/dsh-tools'
import {createUserMessage,type ContextFormed} from '@deepseek-ai/dsh-llm'
import {taskInputWithoutMemory,taskMessageQuery} from './task-memory-input.ts'
import {readSessionEvents} from './session-events.ts'
import {withEmployeeSystemPrompt} from './employee-system-prompt.ts'
import {roleToolApprovalContextName,roleToolApprovalFacts} from './role-tool-approval-context.ts'

declare module '@deepseek-ai/dsh-llm'{interface MessageSourceMap{'runtime-context':{kind:'runtime-context'}&ContextFormed}}

type Binding=Pick<Conversation,'id'|'ownerId'|'sessionId'|'purpose'>&{status:'ready'}
type Link={kind:'role'|'task';objectId:string;conversationId:string;sessionId:string;scopeId:string|null;active:boolean;sourceOnly?:boolean}
export type RoleMethodCatalog={complete:boolean;skills:readonly {name:string;description:string;invocation:{modelInvocable:boolean}}[]}
export type RoleContextPorts={
 owner:string
 conversation:(sessionId:string)=>Promise<Binding>
 requestedRoleId:(sessionId:string)=>Promise<string|null>
 links:(sessionId:string)=>Promise<readonly Link[]>
 role:(roleId:string)=>Promise<DigitalRole|null>
 /** 宿主员工读取口。提供时禁止回退到全局同名技能；分身沿原生目录。 */
 methods?:(agent:Agent,role:DigitalRole,scopeId:string|null,signal?:AbortSignal)=>Promise<RoleMethodCatalog>
 /** 会话关联业务范围的本人可见名称；返回 null 时不投影范围行。抛错会让本轮在发模型前失败，宿主接线应自行把读不到降为 null。 */
 scopeTitle?:(scopeId:string)=>Promise<string|null>
 experience?:(input:{sessionId:string;role:DigitalRole;scopeId:string;query:string;signal?:AbortSignal})=>Promise<string>
 taskExperience?:(input:{sessionId:string;query:string;signal?:AbortSignal})=>Promise<string|{text:string;replaceFrozenMemory:true}>
 /** 仅本人独立分身私聊；宿主沿原私有记忆读口返回固定文本和派发前复核。 */
 privateMemory?:(input:{sessionId:string;role:DigitalRole;scopeId:string;signal?:AbortSignal})=>Promise<{text:string;assertCurrent:()=>Promise<void>}>
 memoryEnabled?:(sessionId:string)=>Promise<boolean>
}

type IdentityPorts=Pick<RoleContextPorts,'owner'|'conversation'|'requestedRoleId'|'links'|'role'>
/** 从本人会话与持久关联解析普通会话中的工作身份。TaskRun 由实际运行策略负责。 */
export async function readWorkConversationIdentity(ports:IdentityPorts,sessionId:string){
 let binding:Binding
 try{binding=await ports.conversation(sessionId)}catch(error){
  if(!(error instanceof WorkError)||error.code!=='teloa/not-bound')throw error
  // 两个读口来自同一本人绑定；真实未绑定会话（包括群回复）没有员工预约。
  // 仅缺失可判为不适用，待就绪、他人归属或存储故障仍原样拒绝。
  let requested:string|null=null
  try{requested=await ports.requestedRoleId(sessionId)}catch(cause){if(!(cause instanceof WorkError)||cause.code!=='teloa/not-bound')throw cause}
  if(requested!==null||(await ports.links(sessionId)).some(link=>link.active&&(link.kind==='role'||!link.sourceOnly)))throw new WorkError('teloa/forbidden','工作会话缺少本人绑定。')
  return null
 }
 if(binding.ownerId!==ports.owner||binding.sessionId!==sessionId||binding.status!=='ready')throw new WorkError('teloa/forbidden','岗位会话归属无法核对。')
 if(binding.purpose==='task-run')return null
 const [requested,allLinks]=await Promise.all([ports.requestedRoleId(sessionId),ports.links(sessionId)]),links=allLinks.filter(link=>link.kind==='role'&&link.active)
 if(links.length>1)throw new WorkError('teloa/storage-corrupt','同一会话存在多个岗位关联。')
 const link=links[0]
 if(!link){
  if(requested!==null)throw new WorkError('teloa/conflict','岗位会话关联已变化。')
  if(allLinks.some(value=>value.kind==='task'&&!value.sourceOnly))return {kind:'task' as const,binding}
  return null
 }
 if(link.sessionId!==sessionId||link.conversationId!==binding.id||requested!==null&&requested!==link.objectId)throw new WorkError('teloa/forbidden','岗位会话身份不一致。')
 const role=await ports.role(link.objectId)
 if(!role||role.id!==link.objectId||role.ownerId!==ports.owner||role.state==='retired'||link.scopeId!==null&&!role.scopes.includes(link.scopeId))throw new WorkError('teloa/forbidden','员工状态或业务范围已变化。')
 return {kind:'role' as const,binding,link,role}
}

export async function readRoleConversationIdentity(ports:IdentityPorts,sessionId:string){
 const identity=await readWorkConversationIdentity(ports,sessionId)
 if(identity?.kind!=='role')return null
 const {binding,link,role}=identity
 return {binding,link,role}
}

function currentQuery(agent:Agent):string{
 for(const event of [...readSessionEvents(agent.session)].reverse()){
  if(event.type!=='user/message'||event.data.source.kind==='runtime-context')continue
  return taskMessageQuery(event.data.content.filter(block=>block.type==='text').map(block=>block.text))
 }
 return ''
}
function refreshFrozenTaskMemory(agent:Agent):void{
 const nodes=new Set(agent.session.surface.nodes)
 for(const event of readSessionEvents(agent.session)){
  if(!nodes.has(event.seq)||event.type!=='user/message'||event.data.source.kind!=='user')continue
  let changed=false
  const content=event.data.content.map(block=>{
   if(block.type!=='text')return block
   const text=taskInputWithoutMemory(block.text);if(text!==block.text)changed=true
   return {...block,text}
  })
  if(changed)agent.session.append('user/message',createUserMessage({source:event.data.source,content}),{surfaceOp:{op:'replace',startSeq:event.seq,endSeq:event.seq},sourceEventSeqs:[event.seq]})
 }
}
function refreshHistoricalExperience(agent:Agent,text:string):void{
 const nodes=new Set(agent.session.surface.nodes)
 const snapshots=readSessionEvents(agent.session).filter(event=>nodes.has(event.seq)&&event.type==='user/message'&&event.data.source.kind==='runtime-context'&&event.data.source.form==='snapshot')
 const last=snapshots.at(-1)?.seq
 for(const event of snapshots){
  if(event.type!=='user/message'||event.data.source.kind!=='runtime-context'||event.data.source.form!=='snapshot')continue
  const sections=event.data.source.sections
  const experience=sections.find(section=>section.name==='teloa/role-experience')
  if(!experience||event.seq===last&&experience.text===text)continue
  const retained=sections.filter(section=>section.name!=='teloa/role-experience')
  agent.session.append('user/message',createUserMessage({source:{kind:'runtime-context',form:'snapshot',sections:retained},content:[{type:'text',text:'Historical experience refreshed against current sources.\n\n'+retained.map(section=>section.text).join('\n\n')}]}),{surfaceOp:{op:'replace',startSeq:event.seq,endSeq:event.seq},sourceEventSeqs:[event.seq]})
 }
}
function addExperience<T extends {contexts:{name:string;text:string}[];variables:Record<string,unknown>}>(result:T,text:string,agent:Agent):T{
 if(result.contexts.some(row=>row.name==='teloa/role-experience')||Object.hasOwn(result.variables,'teloa_role_experience'))throw new WorkError('teloa/conflict','经验上下文名称已被占用。')
 refreshHistoricalExperience(agent,text)
 if(!text)return result
 if(typeof text!=='string'||text.length>24000)throw new WorkError('teloa/storage-corrupt','经验上下文无法核对。')
 return {...result,contexts:[...result.contexts,{name:'teloa/role-experience',text:'{{teloa_role_experience}}'}],variables:{...result.variables,teloa_role_experience:text}}
}
const summaryLine=(value:string)=>Array.from(value.replace(/\s+/g,' ').trim()).slice(0,200).join('')
/**
 * 员工单聊的业务范围与岗位方法目录。技能正文不常驻：只列岗位已绑定技能的摘要，
 * 员工使用宿主给出的团队方法目录，其他调用方按本 agent 原生目录读取摘要；正文仍按需加载，摘要不授予执行权限。
 */
export async function roleAssignmentText(agent:Agent,role:DigitalRole,scopeId:string|null,scopeTitle:RoleContextPorts['scopeTitle'],signal?:AbortSignal,methods?:RoleContextPorts['methods']):Promise<string>{
 const blocks:string[]=[]
 const title=scopeId!==null&&scopeTitle?await scopeTitle(scopeId):null
 if(title?.trim())blocks.push('Conversation business scope: '+summaryLine(title))
 const names=role.skills.filter(isSkillName)
 if(!names.length)return blocks.join('\n\n')
 const registry=agent.ctx.get('skills'),loader=agent.ctx.get('tools')?.get('skill',agent)
 if(!registry||!loader){
  blocks.push(['Role methods (bound skills):',...names.map(name=>'- `'+name+'`'),'The skill loader is unavailable here. Do not claim these methods were used; state the limitation and ask the user to resolve it.'].join('\n'))
  return blocks.join('\n\n')
 }
 // 用 snapshot 而非 list：受管目录刷新或读取不完整时，缺项只是“暂时无法核对”，不能写成确定的未安装或已停用。
 const snapshot=methods&&role.kind==='employee'?await methods(agent,role,scopeId,signal):await registry.snapshot({cwd:agent.session.header.cwd,scope:agent,...(signal?{signal}:{})})
 const usable=new Map(snapshot.skills.filter(skill=>skill.invocation.modelInvocable).map(skill=>[skill.name,skill.description]))
 const missing=snapshot.complete?'Unavailable here (missing, disabled or not model-invocable).':'Skill catalog cannot currently be verified; retry the exact name with `skill` later.'
 const lines=names.map(name=>{const description=usable.get(name);return '- `'+name+'`: '+(description===undefined?missing:summaryLine(description))})
 const guide=names.some(name=>usable.has(name))
  ?'Before matching work, load it by its exact name with `skill` and follow the full instructions. These summaries identify methods; do not infer their content or claim unavailable methods were used. Report limitations and ask the user to resolve them.'
  :'These methods cannot currently be loaded. State that limitation; do not claim they were used, and ask the user to resolve it.'
 blocks.push(['Role methods (bound skills; installed summaries identify methods, not instructions):',...lines,guide,'Skills grant no additional tools, data access or external-action permission.'].join('\n'))
 return blocks.join('\n\n')
}

/** DSH 的官方异步 prompt waterfall；岗位正文只进入 runtime context，不改 tools。 */
export function registerRoleConversationContext(ctx:Context,ports:RoleContextPorts):()=>void{
 const queries=new WeakMap<Agent,string>()
 const privateReads=new WeakMap<Agent,()=>Promise<void>>()
 // 官方 inbox/claimed 在 prompt assemble 之前发出；本轮消息此时尚未写入 user/message。
 const releaseQuery=ctx.on('agent/inbox/claimed',({agent,message})=>{
  if(message.source.kind!=='runtime-context')queries.set(agent,taskMessageQuery(message.content.filter(block=>block.type==='text').map(block=>block.text)))
 })
 const releaseContext=ctx.on('system-prompt/assemble',async(_assembly,context,next)=>{
  const result=await next(),agent=context.agent
  if(!agent||agent.session.header.origin==='subagent')return result
  privateReads.delete(agent)
  if(!ports.experience&&!ports.taskExperience&&!ports.privateMemory)refreshHistoricalExperience(agent,'')
  const sessionId=agent.session.id
  context.signal?.throwIfAborted()
  let binding:Binding
  try{binding=await ports.conversation(sessionId)}catch(error){
   if(!(error instanceof WorkError)||error.code!=='teloa/not-bound')throw error
   if((await ports.links(sessionId)).some(link=>link.kind==='role'&&link.active))throw new WorkError('teloa/storage-corrupt','岗位关联缺少本人会话绑定。')
   refreshHistoricalExperience(agent,'')
   return result
  }
  if(binding.ownerId!==ports.owner||binding.sessionId!==sessionId||binding.status!=='ready')throw new WorkError('teloa/forbidden','岗位会话归属无法核对。')
  const query=queries.get(agent)??currentQuery(agent)
  const memoryEnabled=await ports.memoryEnabled?.(sessionId)??true
  context.signal?.throwIfAborted()
  if(binding.purpose==='task-run'){
   if(!memoryEnabled){refreshFrozenTaskMemory(agent);refreshHistoricalExperience(agent,'');return result}
   const experience=ports.taskExperience&&query?await ports.taskExperience({sessionId,query,...(context.signal?{signal:context.signal}:{})}):''
   if(typeof experience!=='string'){refreshFrozenTaskMemory(agent);return addExperience(result,experience.text,agent)}
   return addExperience(result,experience,agent)
  }
  const requestedRoleId=await ports.requestedRoleId(sessionId)
  const roleLinks=(await ports.links(sessionId)).filter(link=>link.kind==='role'&&link.active)
  context.signal?.throwIfAborted()
  if(roleLinks.length>1)throw new WorkError('teloa/storage-corrupt','同一会话存在多个岗位关联。')
  const link=roleLinks[0]
  if(!link){
   if(requestedRoleId!==null)throw new WorkError('teloa/conflict','岗位会话关联已变化，请重新选择会话。')
   refreshHistoricalExperience(agent,'');return result
  }
  if(requestedRoleId!==null&&requestedRoleId!==link.objectId)throw new WorkError('teloa/conflict','岗位会话与原请求身份不一致。')
  if(link.sessionId!==sessionId||link.conversationId!==binding.id)throw new WorkError('teloa/storage-corrupt','岗位关联的会话身份不匹配。')
  const role=await ports.role(link.objectId)
  context.signal?.throwIfAborted()
  if(!role||role.ownerId!==ports.owner||role.id!==link.objectId)throw new WorkError('teloa/forbidden','当前主体不能使用该员工身份。')
  if(role.state==='retired'||link.scopeId!==null&&!role.scopes.includes(link.scopeId))throw new WorkError('teloa/conflict','员工状态或业务范围已变化，请重新核对。')
  if(result.contexts.some(row=>row.name==='teloa/role-identity')||Object.hasOwn(result.variables,'teloa_role_identity'))throw new WorkError('teloa/conflict','岗位上下文名称已被占用。')
  const assignment=await roleAssignmentText(agent,role,link.scopeId,ports.scopeTitle,context.signal,ports.methods)
  context.signal?.throwIfAborted()
  // 官方 renderContextSections 会对 contexts.text 做 {{name}} 插值；正文作为变量值只替换一次，保留岗位原文中的 {{...}}。
  const facts=roleToolApprovalFacts(readSessionEvents(agent.session),agent.session,{ownerId:ports.owner,sessionId,conversationId:binding.id,roleId:role.id})
  if(result.contexts.some(row=>row.name===roleToolApprovalContextName)||Object.hasOwn(result.variables,'teloa_role_tool_approval_facts'))throw new WorkError('teloa/conflict','岗位审批事实上下文名称已被占用。')
  const approval=facts.totalRejected||facts.issues.length?{...result,contexts:[...result.contexts,{name:roleToolApprovalContextName,text:'{{teloa_role_tool_approval_facts}}'}],variables:{...result.variables,teloa_role_tool_approval_facts:JSON.stringify(facts)}}:result
  const employee=withEmployeeSystemPrompt(approval,role.kind)
  const identity={...employee,contexts:[...employee.contexts,{name:'teloa/role-identity',text:'{{teloa_role_identity}}'}],variables:{...employee.variables,teloa_role_identity:roleContextText(role)+(assignment?'\n\n'+assignment:'')}}
  const privateScope=link.scopeId??(role.scopes.length===1?role.scopes[0]:undefined)
  if(memoryEnabled&&ports.privateMemory&&role.kind==='twin'&&query&&privateScope!==undefined){
   const memory=await ports.privateMemory({sessionId,role,scopeId:privateScope,...(context.signal?{signal:context.signal}:{})})
   const checkIdentity=async()=>{
    context.signal?.throwIfAborted()
    if(await ports.memoryEnabled?.(sessionId)===false)throw new WorkError('teloa/version-conflict','此会话已关闭长期记忆，请按当前设置继续。')
    const currentBinding=await ports.conversation(sessionId),currentRole=await ports.role(role.id),currentLinks=(await ports.links(sessionId)).filter(row=>row.kind==='role'&&row.active)
    if(currentBinding.ownerId!==ports.owner||currentBinding.id!==binding.id||currentBinding.sessionId!==sessionId||currentBinding.status!=='ready'||!currentRole||currentRole.ownerId!==ports.owner||currentRole.version!==role.version||currentRole.kind!=='twin'||currentRole.state==='retired'||currentLinks.length!==1||JSON.stringify(currentLinks[0])!==JSON.stringify(link))throw new WorkError('teloa/version-conflict','分身或私聊范围已变化，请重新核对。')
    context.signal?.throwIfAborted()
   }
   const check=async()=>{
    await checkIdentity()
    await memory.assertCurrent()
    // 私有来源核验也会等待；其间岗位或关联变化不能沿用等待前的身份。
    await checkIdentity()
   }
   await check();privateReads.set(agent,check)
   return addExperience(identity,memory.text,agent)
  }
  if(!memoryEnabled||!ports.experience||role.kind!=='employee'||!query||link.scopeId===null){refreshHistoricalExperience(agent,'');return identity}
  const text=await ports.experience({sessionId,role,scopeId:link.scopeId,query,...(context.signal?{signal:context.signal}:{})})
  context.signal?.throwIfAborted()
  const currentRole=await ports.role(role.id),currentLinks=(await ports.links(sessionId)).filter(row=>row.kind==='role'&&row.active)
  if(!currentRole||currentRole.version!==role.version||currentRole.state==='retired'||currentRole.ownerId!==ports.owner||currentLinks.length!==1||JSON.stringify(currentLinks[0])!==JSON.stringify(link))throw new WorkError('teloa/version-conflict','经验读取期间员工或会话范围已变化，请重新核对。')
  return addExperience(identity,text,agent)
 })
 const releaseStream=ctx.on('llm/stream',async function*(request,next){
  const agent=request.sessionId?ctx.agents.get(request.sessionId):undefined
  if(agent)await privateReads.get(agent)?.()
  request.signal?.throwIfAborted()
  yield* next()
 },{global:true})
 return ()=>{releaseQuery();releaseContext();releaseStream()}
}
