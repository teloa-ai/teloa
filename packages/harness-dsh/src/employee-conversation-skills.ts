import type {Context} from '@deepseek-ai/cordis'
import type {Agent} from '@deepseek-ai/dsh-agent'
import {defineTool,type ToolExecution,type ToolDefinition} from '@deepseek-ai/dsh-tools'
import {createUserMessage} from '@deepseek-ai/dsh-llm'
import {renderSkillContent,isSkillName,type SkillDefinition} from '@deepseek-ai/dsh-skill'
import type {} from '@deepseek-ai/dsh-tool-skill'
import {WorkError} from '@teloa/contract'
import type {RoleMethodCatalog} from './role-conversation-context.ts'
import {readSessionEvents} from './session-events.ts'
import {resolveSessionLineage} from './subagent-lineage.ts'

export type EmployeeSkillBody=Pick<SkillDefinition,'name'|'provider'|'resourceBase'|'content'>
export type EmployeeSkillSelection=Omit<RoleMethodCatalog,'skills'>&{
 roleId:string;roleVersion:number;scopeId:string|null
 skills:readonly {name:string;description:string;invocation:{modelInvocable:boolean;userInvocable:boolean}}[]
 assertCurrent:(signal:AbortSignal)=>Promise<void>
 read:(name:string,signal:AbortSignal)=>Promise<EmployeeSkillBody>
}
type Ports={select:(agent:Agent,signal:AbortSignal)=>Promise<EmployeeSkillSelection|null>}
const denied=()=>new WorkError('teloa/forbidden','当前员工未绑定此技能，或技能已停用。')
const changed=()=>new WorkError('teloa/version-conflict','员工、团队或技能采用版本已变化，请按当前配置重新发起本轮。')

/** 清除旧轮方法在模型 surface 中的正文，原审计事件不改写。工具 call/result 保持配对。 */
function retireSkillSurface(agent:Agent){
 const visible=new Set(agent.session.surface.nodes),calls=new Set<string>()
 for(const event of readSessionEvents(agent.session)){
  if(event.type==='tool/call'&&event.data.name==='skill')calls.add(event.data.callId)
  if(!visible.has(event.seq))continue
  if(event.type==='user/message'&&['skill-catalog','skill-invocation'].includes(event.data.source.kind)){
   agent.session.append('user/message',createUserMessage({source:{kind:'runtime-context',form:'notice',summary:'Earlier employee methods superseded'},content:[{type:'text',text:'Earlier skill catalog or instructions superseded. Use the current employee methods and load the current bound version.'}]}),{surfaceOp:{op:'replace',startSeq:event.seq,endSeq:event.seq},sourceEventSeqs:[event.seq]})
  }else if(event.type==='tool/result'&&calls.has(event.data.message.toolCallId)&&!event.data.message.isError){
   const content=[{type:'text' as const,text:'Earlier skill instructions superseded. Load the current bound version before using this method.'}]
   if(JSON.stringify(event.data.message.content)===JSON.stringify(content))continue
   agent.session.append('tool/result',{...event.data,message:{...event.data.message,content}},{surfaceOp:{op:'replace',startSeq:event.seq,endSeq:event.seq},sourceEventSeqs:[event.seq]})
  }
 }
}

/** 员工专属单聊的按需方法读取；不注册虚构 Run，不授予方法要求的任何执行工具。 */
export function registerEmployeeConversationSkills(ctx:Context,ports:Ports){
 type State={epoch:number;loading?:Promise<EmployeeSkillSelection|null>|undefined;selection?:EmployeeSkillSelection|null|undefined;release?:(()=>void)|undefined;definition?:ToolDefinition|undefined;retire:boolean}
 const states=new WeakMap<Agent,State>(),active=new Set<State>()
 const stateFor=(agent:Agent)=>{let state=states.get(agent);if(!state){state={epoch:0,retire:true};states.set(agent,state);active.add(state);agent.ctx.effect(()=>()=>{state!.release?.();active.delete(state!)})}return state}
 const reset=(agent:Agent)=>{const state=stateFor(agent);state.epoch++;state.loading=undefined;state.selection=undefined;state.retire=true}
 const offClaim=ctx.on('agent/inbox/claimed',({agent,message})=>{if(message.source.kind==='user')reset(agent)})
 const ensure=async(agent:Agent,signal:AbortSignal):Promise<EmployeeSkillSelection|null>=>{
  signal.throwIfAborted()
  const state=stateFor(agent),epoch=state.epoch
  if(state.selection){await state.selection.assertCurrent(signal);if(state.epoch!==epoch)throw changed();return state.selection}
  state.loading??=(async()=>{
   if(agent.session.header.origin!=='subagent')return ports.select(agent,signal)
   const root=resolveSessionLineage(ctx,agent.session).root,parent=ctx.agents.get(root.id)
   if(!parent)throw denied()
   const inherited=await ensure(parent,signal)
   // 普通员工会话没有可继承的 Run；子级不得借方法加载器得到全局目录或父级方法。
   return inherited?{...inherited,skills:[],read:async()=>{throw denied()}}:null
  })()
  const selection=await state.loading
  if(state.epoch!==epoch)throw changed()
  state.loading=undefined
  if(!selection){
   if(state.release){retireSkillSurface(agent);state.release()}
   state.release=undefined;state.definition=undefined;state.selection=null;return null
  }
  if(selection.skills.length>30||new Set(selection.skills.map(skill=>skill.name)).size!==selection.skills.length||selection.skills.some(skill=>!isSkillName(skill.name)))throw new WorkError('teloa/storage-corrupt','员工方法目录不完整。')
  await selection.assertCurrent(signal)
  if(state.epoch!==epoch)throw changed()
  state.selection=selection
  if(state.retire){retireSkillSurface(agent);state.retire=false}
  if(!state.release){
   const tool=defineTool({name:'skill',description:'按原名读取当前员工绑定的方法正文，采用当前团队的固定版本。方法不授予工具、应用或数据权限。',parameters:{name:{type:'string',required:true}},
    // 保留原生 skill 返回形状，SDK 调用和既有正文去重继续可用。
    output:{schema:{type:'object',additionalProperties:false,properties:{name:{type:'string',required:true},provider:{type:'string',required:true},content:{type:'string',required:true},resourceBase:{oneOf:[
     {type:'object',additionalProperties:false,properties:{kind:{type:'string',required:true,const:'directory'},path:{type:'string',required:true}}},
     {type:'object',additionalProperties:false,properties:{kind:{type:'string',required:true,const:'url'},url:{type:'string',required:true}}},
     {type:'object',additionalProperties:false,properties:{kind:{type:'string',required:true,const:'opaque'},description:{type:'string',required:true}}},
    ]}}},render:(_args,value)=>[{type:'text',text:renderSkillContent(value)}]},
    execute:async(args,exec)=>{
     if(exec.agent!==agent)throw denied()
     const body=await read(agent,args.name,exec.signal,'model')
     return {name:body.name,provider:body.provider,content:body.content,...(body.resourceBase?{resourceBase:{...body.resourceBase}}:{})}
    },
   })
   state.definition=tool;state.release=agent.ctx.tools.register(tool)
  }
  return selection
 }
 const read=async(agent:Agent,name:string,signal:AbortSignal,kind:'model'|'user')=>{
  const state=stateFor(agent),epoch=state.epoch,selection=await ensure(agent,signal),method=selection?.skills.find(skill=>skill.name===name)
  if(!selection||!method||!method.invocation[kind==='model'?'modelInvocable':'userInvocable'])throw denied()
  const body=await selection.read(name,signal)
  await selection.assertCurrent(signal);signal.throwIfAborted()
  if(state.epoch!==epoch||state.selection!==selection)throw changed()
  if(body.name!==name||body.provider==='teloa-builtin'||typeof body.content!=='string'||!body.content.trim())throw denied()
  return body
 }
 // 在原生工具元数据装配前安装局部 skill。原生 catalog 识别同名覆盖，不再展示全局目录。
 const offAssembly=ctx.on('system-prompt/assemble',async(_assembly,context,next)=>{if(context.agent)await ensure(context.agent,context.signal??new AbortController().signal);return next()},{prepend:true})
 // 原生 slash 手势也会读全局 SkillRegistry：丢弃它的投影，按实际用户消息重新读取本员工方法。
 const offStep=ctx.on('agent/pre-step',async({agent,messages,signal},next)=>{
  const selection=await ensure(agent,signal),decision=await next()
  if(!selection||decision.kind==='reject')return decision
  const retained=decision.messages.filter(message=>message.source.kind!=='skill-catalog'&&message.source.kind!=='skill-invocation')
  const names=new Set<string>()
  for(const message of messages)if(message.source.kind==='user')for(const block of message.content)if(block.type==='text')for(const match of block.text.matchAll(/(^|\s)\/([a-z0-9]+(?:-[a-z0-9]+)*)(?=\s|$)/g))names.add(match[2]!)
  for(const name of names){
   const method=selection.skills.find(skill=>skill.name===name)
   if(!method?.invocation.userInvocable)continue
   const body=await read(agent,name,signal,'user')
   retained.push(createUserMessage({source:{kind:'skill-invocation',name,form:'instructions'},content:[{type:'text',text:renderSkillContent(body)}]}))
  }
  await selection.assertCurrent(signal)
  return {...decision,messages:retained}
 },{prepend:true})
 const checked=new WeakMap<ToolExecution,{selection:EmployeeSkillSelection;epoch:number}>()
 const check=async(exec:ToolExecution)=>{
  if(exec.name!=='skill'||!exec.agent)return
  const selection=await ensure(exec.agent,exec.signal),before=checked.get(exec)
  if(before&&(before.selection!==selection||before.epoch!==stateFor(exec.agent).epoch))throw changed()
  if(!selection)return
  if(ctx.tools.get('skill',exec.agent)!==stateFor(exec.agent).definition)throw changed()
  const name=(exec.arguments as {name?:unknown}|null)?.name
  if(typeof name!=='string'||!selection.skills.some(skill=>skill.name===name&&skill.invocation.modelInvocable))throw denied()
  checked.set(exec,{selection,epoch:stateFor(exec.agent).epoch})
 }
 const offPre=ctx.on('tools/pre-execute',async(exec,next)=>{try{await check(exec)}catch(error){return {kind:'deny' as const,reason:error instanceof Error?error.message:'员工技能暂不可核对。'}}return next()},{global:true,prepend:true})
 const offExecute=ctx.on('tools/execute',async(exec,next)=>{await check(exec);return next()},{global:true,prepend:true})
 const offStream=ctx.on('llm/stream',async function*(options,next){const agent=options.sessionId?ctx.agents.get(options.sessionId):undefined;if(agent)await states.get(agent)?.selection?.assertCurrent(options.signal??new AbortController().signal);yield* next()},{global:true})
 return {
  methods:async(agent:Agent,role:{id:string;version:number},scopeId:string|null,signal=new AbortController().signal):Promise<RoleMethodCatalog>=>{const selection=await ensure(agent,signal);if(!selection||selection.roleId!==role.id||selection.roleVersion!==role.version||selection.scopeId!==scopeId)throw changed();return selection},
  dispose:()=>{offClaim();offAssembly();offStep();offPre();offExecute();offStream();for(const state of active)state.release?.();active.clear()},
 }
}
