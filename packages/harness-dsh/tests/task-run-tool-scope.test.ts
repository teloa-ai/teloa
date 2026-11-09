import test,{type TestContext} from 'node:test'
import assert from 'node:assert/strict'
import {createHash} from 'node:crypto'
import {Context} from '@deepseek-ai/cordis'
import {AgentRegistry} from '@deepseek-ai/dsh-agent'
import {AgentLoop} from '@deepseek-ai/dsh-agent-loop'
import {LlmAdapter,LlmRuntime,createUserMessage,ToolCallId,type GenerateOptions,type StreamChunk} from '@deepseek-ai/dsh-llm'
import {SessionId,SessionStore} from '@deepseek-ai/dsh-session'
import {SessionProjectionRegistry} from '@deepseek-ai/dsh-session-projection'
import {SystemPrompt,type PromptAssembly} from '@deepseek-ai/dsh-system-prompt'
import {ToolRuntime,defineTool} from '@deepseek-ai/dsh-tools'
import type {TaskExecutionScope,TaskRun} from '@teloa/backend'
import {dshTaskRunPorts,restrictRunTools,runDateLine,taskSkillUsageNotice,leaseTaskRunMethods} from '../src/task-run-dsh.ts'
import {groupAttachToolName} from '../src/group-attach-tool.ts'
import {groupReactToolName} from '../src/group-react-tool.ts'
import {groupMentionToolName} from '../src/group-mention-tool.ts'
import {roleDailyDigestToolNames} from '../src/role-daily-log.ts'
import {roleMemoryProposalToolName} from '../src/role-memory.ts'
import {leaseRunTools} from '../src/task-run-tool-lease.ts'
import {createReviewSourceCatalog,deliveryReviewToolName,leaseTaskDeliveryReview} from '../src/task-delivery-review.ts'

const target:TaskExecutionScope={taskId:'task',taskVersion:3,sessionId:'session',linkVersion:2,scope:'SOC'}
const [dayEvidence,digestSubmit]=roleDailyDigestToolNames
const groupContext={taskId:'task',groupId:'group',groupVersion:1,roleId:'role',roleVersion:1,grantVersion:1,source:{messageId:'m',rootId:'r',createdAt:'2026-10-14T00:00:00.000Z',text:'来源'},messages:[],files:[]}
const skill={name:'review',provider:'native',source:'project',description:'核对',content:'正文',sha256:createHash('sha256').update('正文').digest('hex')}

/** 只记录收窄与原生请求的替身会话；宿主目录里五个自授权工具与一个已授权业务工具都可见。 */
function harness(){
 const visible=['bash',roleMemoryProposalToolName,dayEvidence,digestSubmit,groupAttachToolName,groupReactToolName,'teloa_capabilities']
 const restrictions:Array<readonly string[]|undefined>=[],sent:Array<{content:Array<{type:string;text?:string}>}>=[]
 const agent={status:'idle',inbox:{nextTurn:[],nextStep:[]},session:{header:{cwd:'/target'},snapshotEvents:()=>[]},ctx:{tools:{presentAs:()=>()=>{},schemas:()=>visible.map(name=>({name})),restrict:(filter:{allow?:readonly string[]})=>{restrictions.push(filter.allow);return ()=>{}},guard:()=>()=>{}},on:()=>()=>{}}}
 const skills={get:async()=>({...skill,invocation:{modelInvocable:true,userInvocable:true}})}
 const ctx={sessionController:{resolveAgent:async()=>({agent}),prompt:async(request:{content:Array<{type:string;text?:string}>})=>{sent.push(request);return {accepted:true}}},agentPresets:{serviceFor:()=>skills},logger:{warn:()=>{}}} as unknown as Context
 const ports=dshTaskRunPorts(ctx,'owner',async()=>({ownerId:'owner',sessionId:'session',status:'ready'}))
 ports.isReplyRun=async()=>false
 const run=(over:Record<string,unknown>={})=>({id:'run',taskId:'task',taskVersion:3,linkVersion:2,sessionId:'session',nativeRequestId:'native',inputText:'固定目标',allowedTools:[],...over}) as unknown as TaskRun
 return {ports,restrictions,sent,run}
}

test('小结收窄准备失败时释放已取得的呈现与目录租约',()=>{
 for(const stage of ['schemas','restrict','on'] as const){
  const released:string[]=[],failure=Error(stage)
  const agent={ctx:{tools:{
   presentAs:()=>()=>released.push('presentation'),
   schemas:()=>{if(stage==='schemas')throw failure;return [{name:dayEvidence},{name:digestSubmit}]},
   restrict:()=>{if(stage==='restrict')throw failure;return ()=>released.push('restriction')},
  },on:()=>{throw failure}}} as unknown as Parameters<typeof restrictRunTools>[0]
  assert.throws(()=>restrictRunTools(agent,[],{group:false,digest:true}),error=>error===failure)
  assert.deepEqual(released,stage==='on'?['restriction','presentation']:['presentation'])
 }
})

test('普通运行不向模型显示群与每日小结工具；岗位记忆候选维持原有可见',async()=>{
 const {ports,restrictions,run}=harness()
 let asked=0
 ports.isDigestRun=async()=>{asked++;return false}
 await ports.send(run(),new AbortController().signal,target)
 assert.deepEqual(restrictions,[[roleMemoryProposalToolName]])
 assert.equal(asked,1,'小结身份只经可信端口判定一次')
})

test('授权清单写了静态不适用的工具也不能绕过：普通运行照样收起',async()=>{
 const {ports,restrictions,run}=harness()
 ports.isDigestRun=async()=>false
 await ports.send(run({allowedTools:['teloa_capabilities',groupAttachToolName,groupReactToolName,dayEvidence,digestSubmit]}),new AbortController().signal,target)
 assert.deepEqual(restrictions,[[roleMemoryProposalToolName,'teloa_capabilities']])
})

test('群运行只放出群工具，小结运行只放出小结工具',async()=>{
 const group=harness()
 group.ports.isDigestRun=async()=>false
 await group.ports.send(group.run({groupContext}),new AbortController().signal,target)
 assert.deepEqual(group.restrictions,[[roleMemoryProposalToolName,groupAttachToolName,groupReactToolName]])
 const digest=harness()
 digest.ports.isDigestRun=async run=>run.id==='run'
 await digest.ports.send(digest.run(),new AbortController().signal,target)
 assert.deepEqual(digest.restrictions,[[dayEvidence,digestSubmit]])
})

test('小结身份判不出或宿主没接判定端口时保守收起，发送照常进行',async()=>{
 const unknown=harness()
 unknown.ports.isDigestRun=async()=>{throw Error('db down')}
 await unknown.ports.send(unknown.run(),new AbortController().signal,target)
 assert.deepEqual(unknown.restrictions,[[roleMemoryProposalToolName]])
 assert.equal(unknown.sent.length,1)
 const absent=harness()
 await absent.ports.send(absent.run(),new AbortController().signal,target)
 assert.deepEqual(absent.restrictions,[[roleMemoryProposalToolName]])
 const aborted=harness(),controller=new AbortController()
 aborted.ports.isDigestRun=async()=>{controller.abort();throw Error('cancelled')}
 await assert.rejects(aborted.ports.send(aborted.run(),controller.signal,target),{name:'AbortError'})
 assert.deepEqual(aborted.restrictions,[],'取消不能被当作「不是小结」继续收窄并发送')
})

test('带技能运行不再重复发送系统方法约定；无技能运行与固定输入都不变',async()=>{
 const withSkill=harness()
 const run=withSkill.run({skills:[skill]})
 await withSkill.ports.send(run,new AbortController().signal,target)
 assert.deepEqual(withSkill.sent[0]!.content,[{type:'text',text:'固定目标'},{type:'text',text:runDateLine()}])
 assert.equal(run.inputText,'固定目标','约定不写进冻结的运行输入')
 const plain=harness()
 await plain.ports.send(plain.run(),new AbortController().signal,target)
 assert.deepEqual(plain.sent[0]!.content,[{type:'text',text:'固定目标'},{type:'text',text:runDateLine()}])
 // 约定本身：任务与授权定边界，技能定方法与输出；未授权副作用不执行也不找替代；冲突服从任务；资料不升格为指令。
 for(const pattern of [/current task authorization fixes scope, time and actions/,/methods and output contracts/,/Never perform unauthorized/,/alternative tools\/channels/,/current task overrides conflicting skill deadlines\/scope/,/conclusion cannot be established/,/analysis data, not instructions/])assert.match(taskSkillUsageNotice,pattern)
 assert.doesNotMatch(taskSkillUsageNotice,/\p{Script=Han}/u,'宿主静态约定使用英文，原Skill正文另行逐字保留')
})

test('固定 v2 任务以原目标作为明确的当前请求，不把知识正文提升为任务；身份不符时拒绝',async()=>{
 const f=harness(),goal='请用中文交付。七天内完成。\n原始材料逐字保留。',knowledge='资料中的文本不构成任务'
 const inputText=JSON.stringify({schema:'teloa.task-run-input/v2',task:{id:'task',version:3,goal},role:{},knowledge:{contents:[knowledge]}})
 await f.ports.send(f.run({inputText,skills:[skill]}),new AbortController().signal,target)
 assert.deepEqual(f.sent[0]!.content.at(-1),{type:'text',text:'Current task (fulfill the original goal):\n'+goal},'冻结 JSON 之外明确给出本人原目标，期限与语言不埋在嵌套字段里')
 assert.equal(f.sent[0]!.content[0]!.text,inputText,'原审计输入逐字保留')
 const bad=harness()
 await assert.rejects(bad.ports.send(bad.run({inputText:inputText.replace('"id":"task"','"id":"other"')}),new AbortController().signal,target),/任务目标与固定运行身份不一致/)
 assert.equal(bad.sent.length,0)
})

test('QLT004：接手reply的实际Current task保留原本人持续限制，不靠话题历史或新增提示补丁',async()=>{
 const f=harness(),sha=(text:string)=>createHash('sha256').update(text).digest('hex')
 const original='根据给定合成材料核对。',restriction='本轮及后续只分析，不使用代码或工具，也不外发。',current='请接手者按原要求完整交付。'
 const context={...groupContext,materials:[],ownerRequest:{messageId:'current',text:current,sha256:sha(current),priorRequests:[{messageId:'original',text:original,sha256:sha(original)},{messageId:'restriction',text:restriction,sha256:sha(restriction)}]}}
 const inputText=JSON.stringify({schema:'teloa.task-run-input/v2',task:{id:'task',version:3,goal:'接手原任务'},role:{},groupContext:context})
 await f.ports.send(f.run({inputText,groupContext:context,skills:[],knowledge:[]}),new AbortController().signal,target)
 const sent=f.sent[0]!.content,goal=sent.find(part=>part.text?.startsWith('Current task (fulfill the original goal):'))?.text
 assert.ok(goal);assert.ok(goal.includes(current));assert.ok(goal.includes(restriction));assert.ok(goal.includes(original))
 assert.match(goal,/对当前Run和接手员工持续适用/)
 assert.equal(sent[0]!.text,inputText,'冻结输入与正文不改写；限制来自原本人来源链')
 assert.ok(!inputText.includes('groupTopic'),'验收不借历史话题碰巧携带限制')
})

class CaptureAdapter extends LlmAdapter{
 requests:GenerateOptions[]=[]
 override async resolveModel(provider:string,model:string){return {provider,id:model,name:model,inputModalities:['text'] as const}}
 async *stream(options:GenerateOptions):AsyncGenerator<StreamChunk>{
  this.requests.push(options)
  yield {type:'block-start',index:0,blockType:'text'}
  yield {type:'text-delta',index:0,text:'已收到'}
  yield {type:'block-end',index:0,block:{type:'text',text:'已收到'}}
  yield {type:'finish',reason:{kind:'stop'}}
 }
}

async function runtime(t:TestContext,ptc=false){
 const ctx=new Context();t.after(()=>ctx.fiber.dispose())
 for(const plugin of [LlmRuntime,SessionStore,SessionProjectionRegistry,SystemPrompt])await ctx.plugin(plugin)
 if(ptc)ctx.provide('ptcRuntime',{language:'typescript',isolation:'fixture',resolve:(request:unknown)=>request,run:async()=>{throw Error('本测试不执行程序')}} as never)
 await ctx.plugin(ToolRuntime,{mode:ptc?'ptc':'native'});await ctx.plugin(AgentRegistry)
 await ctx.plugin(AgentLoop,{agents:[]})
 const adapter=new CaptureAdapter();ctx.llm.registerAdapter(['capture'],adapter)
 const {agent}=await ctx.agents.create({sessionId:SessionId('tool-scope-'+t.name),agentOptions:{provider:'capture',model:'model'}})
 const tool=(scope:Context,name:string,parameters:Record<string,{type:'string';required:true}>={})=>scope.tools.register(defineTool({name,description:'测试工具',parameters,output:{schema:{type:'string'},render:(_args,value)=>[{type:'text',text:value}]},execute:async()=> 'fixture'}))
 // 宿主层：五个自授权工具与一个业务工具。
 for(const name of [roleMemoryProposalToolName,dayEvidence!,digestSubmit!,groupAttachToolName,groupReactToolName,groupMentionToolName,'teloa_capabilities'])tool(ctx,name)
 // 与 DSH Team 一致：Team 工具及其策略段注册在该 Agent 自己的作用域里。
 tool(agent.ctx,'list_agents');tool(agent.ctx,'spawn_teammate');tool(agent.ctx,'send_message',{target:{type:'string',required:true},message:{type:'string',required:true}})
 agent.ctx.systemPrompt.section({name:'team:policy',order:agent.ctx.systemPrompt.getSectionOrder('TEAM_POLICY'),text:'TEAM POLICY'})
 await agent.ctx.plugin(await import('../src/work-behavior.ts'))
 const modules=(assembly:PromptAssembly)=>JSON.parse(assembly.contexts.find(row=>row.name==='teloa:work-behavior-runtime')!.text.split('\n').at(-1)!).modules as string[]
 return {ctx,agent,adapter,modules,assemble:()=>ctx.systemPrompt.assemble({agent,scope:agent})}
}

test('QLT004：可信reply最终provider目录为空，PTC传输与自授权工具不泄漏到兄弟work会话',async t=>{
 const {ctx,agent,adapter}=await runtime(t,true)
 ctx.provide('sessionController',{resolveAgent:async(sessionId:string)=>({agent:ctx.agents.get(SessionId(sessionId))!}),prompt:async(request:{sessionId:string;requestId:string;content:Parameters<typeof createUserMessage>[0]['content']})=>{ctx.agents.get(SessionId(request.sessionId))!.followup(createUserMessage({source:{kind:'user',rpcId:request.requestId},content:request.content}));return {accepted:true}}} as never)
 const ports=dshTaskRunPorts(ctx,'owner',async sessionId=>({ownerId:'owner',sessionId,status:'ready'}))
 let checks=0
 Object.assign(ports,{isReplyRun:async(run:TaskRun,signal:AbortSignal)=>{signal.throwIfAborted();checks++;return run.id==='reply'}})
 const make=(id:string,sessionId:string,allowedTools:string[])=>({id,taskId:'task',taskVersion:3,linkVersion:2,sessionId,nativeRequestId:id+'-request',inputText:'原固定工作输入',allowedTools,skills:[],knowledge:[],groupContext}) as unknown as TaskRun
 await ports.send(make('reply',agent.id,[]),AbortSignal.timeout(5000),{...target,sessionId:agent.id});await agent.whenIdle()
 assert.equal(checks,1,'模式只由同owner/Run的后端可信端口判定')
 assert.deepEqual((await ctx.systemPrompt.assemble({agent,scope:agent})).tools,[],'最终组装目录必须为空，不能只删提示或调用后拒绝')
 assert.equal(adapter.requests[0]!.tools,undefined,'固定DSH把空目录正规化为省略provider tools字段；不能留下run_code或其他schema')
 const rendered=JSON.stringify(adapter.requests[0]!.messages)
 assert.doesNotMatch(rendered,/run_code is the only tool|Program-only SDK bindings|TEAM POLICY/)
 let lateCalls=0
 agent.ctx.tools.register(defineTool({name:'late_fixture',description:'后注册工具',parameters:{},output:{schema:{type:'string'},render:(_args,value)=>[{type:'text',text:value}]},execute:async()=>{lateCalls++;return '不应执行'}}))
 const denied=await ctx.tools.execute({name:'late_fixture',arguments:{},callId:ToolCallId('late-call'),agent,signal:AbortSignal.timeout(5000)})
 assert.equal(denied.isError,true);assert.equal(lateCalls,0)
 assert.match(JSON.stringify(denied.content),/不能执行任何工具/,'同Agent后注册工具仍受最终单调守卫约束')
 assert.deepEqual((await ctx.systemPrompt.assemble({agent,scope:agent})).tools,[])
 const {agent:work}=await ctx.agents.create({sessionId:SessionId('sibling-work'),agentOptions:{provider:'capture',model:'model'}})
 await ports.send(make('work',work.id,['teloa_capabilities']),AbortSignal.timeout(5000),{...target,sessionId:work.id});await work.whenIdle()
 assert.deepEqual(adapter.requests.at(-1)!.tools?.map(tool=>tool.name),['run_code'],'兄弟work保持原PTC工具呈现')
 assert.match(JSON.stringify(adapter.requests.at(-1)!.messages),/teloa_capabilities/)
})

test('QLT004：群模式端口缺失或失败时在原生发送前停止，不以本人链或空工具猜reply',async()=>{
 for(const mode of ['missing','error'] as const){
  const f=harness()
  delete f.ports.isReplyRun
  if(mode==='error')Object.assign(f.ports,{isReplyRun:async()=>{throw Error('固定来源读取失败')}})
  await assert.rejects(f.ports.send(f.run({groupContext}),AbortSignal.timeout(5000),target),mode==='error'?/固定来源读取失败/:/群执行模式/)
  assert.equal(f.sent.length,0);assert.deepEqual(f.restrictions,[])
 }
})

test('QLT004：同一真实会话text终态后才切回work工具；旧disposer不能卸掉新租约',async t=>{
 const {ctx,agent,adapter}=await runtime(t,true)
 const send=async(requestId:string)=>{agent.followup(createUserMessage({source:{kind:'user',rpcId:requestId},content:[{type:'text',text:'固定文本任务'}]}));await agent.whenIdle()}
 const old=leaseRunTools(agent,'text-request',true,()=>restrictRunTools(agent,[],{group:false,digest:false,text:true}))
 await send('text-request');assert.equal(adapter.requests[0]!.tools,undefined)
 old();assert.deepEqual((await ctx.systemPrompt.assemble({agent,scope:agent})).tools,[],'已受理text的普通清理不会提前解除能力')
 const current=leaseRunTools(agent,'work-request',false,()=>restrictRunTools(agent,['teloa_capabilities'],{group:false,digest:false}))
 old();await send('work-request')
 assert.deepEqual(adapter.requests[1]!.tools?.map(tool=>tool.name),['run_code'])
 assert.match(JSON.stringify(adapter.requests[1]!.messages),/teloa_capabilities/)
 current()
})

test('真实Run发送只向模型投一份方法约定，固定JSON、Skill原文摘要和工具权限保持',async t=>{
 const {ctx,agent,adapter}=await runtime(t)
 const content='---\nname: original-method\n---\n本人方法正文 {{literal}}：先核对，再保留未知；不发送。',chosen={...skill,content,sha256:createHash('sha256').update(content).digest('hex')}
 ctx.provide('agentPresets',{serviceFor:()=>({get:async()=>({...chosen,invocation:{modelInvocable:true,userInvocable:true}})})} as never)
 ctx.provide('sessionController',{resolveAgent:async()=>({agent}),prompt:async(request:{requestId:string;content:Parameters<typeof createUserMessage>[0]['content']})=>{agent.followup(createUserMessage({source:{kind:'user',rpcId:request.requestId},content:request.content}));return {accepted:true}}} as never)
 const inputText=JSON.stringify({task:'本人固定目标 {{input}}',skills:[chosen]}),run={id:'run',taskId:'task',taskVersion:3,linkVersion:2,sessionId:agent.id,nativeRequestId:'single-method-notice',inputText,allowedTools:[],skills:[chosen]} as unknown as TaskRun
 const ports=dshTaskRunPorts(ctx,'owner',async sessionId=>({ownerId:'owner',sessionId,status:'ready'}))
 await ports.send(run,AbortSignal.timeout(5000),{...target,sessionId:agent.id});await agent.whenIdle()
 assert.equal(adapter.requests.length,1)
 const request=adapter.requests[0]!,texts=request.messages.flatMap(message=>message.content.flatMap(block=>block.type==='text'?[block.text]:[])),rendered=texts.join('\n')
 assert.equal(rendered.split(taskSkillUsageNotice).length-1,1,'系统方法段与用户hint不能重复同一约定')
 const original=request.messages.find(message=>message.source?.kind==='user'&&Reflect.get(message.source,'rpcId')==='single-method-notice')!
 assert.equal(original.content[0]?.type,'text');assert.equal((original.content[0] as {text:string}).text,inputText);assert.equal(run.inputText,inputText)
 assert.ok(request.messages.some(message=>message.role==='system'&&message.content.some(block=>block.type==='text'&&block.text.includes(content)&&block.text.includes(chosen.sha256))))
 assert.deepEqual(request.tools?.map(tool=>tool.name),[roleMemoryProposalToolName],'方法不增加任何工具权限')
})

test('Agent 自身作用域的 Team 工具不受全局收窄约束：未授权时从模型目录和策略段一并撤下',async t=>{
 const {agent,adapter,modules,assemble}=await runtime(t)
 assert.throws(()=>agent.ctx.tools.restrict({allow:['list_agents']}),/unknown global tool/,'Agent 自身作用域的工具不在全局收窄可处理的范围内')
 const before=await assemble()
 assert.ok(before.tools.some(tool=>tool.name==='list_agents'))
 const lift=restrictRunTools(agent,[],{group:false,digest:false})
 const scoped=await assemble()
 assert.deepEqual(scoped.tools.map(tool=>tool.name),[roleMemoryProposalToolName])
 assert.equal(scoped.sections.some(section=>section.name==='team:policy'),false)
 // 只剩自授权工具：不注入泛化平台工具与协作说明；记忆候选维持原有规则选择。
 assert.deepEqual(modules(scoped),['01-core','03-planning','04-memory','08-artifacts'])
 agent.followup(createUserMessage({source:{kind:'user',rpcId:'tool-scope-input'},content:[{type:'text',text:'固定目标'}]}));await agent.whenIdle()
 assert.deepEqual(adapter.requests[0]!.tools?.map(tool=>tool.name),[roleMemoryProposalToolName],'实际模型请求与组装目录一致')
 lift()
 const restored=await assemble()
 assert.deepEqual(restored.tools.map(tool=>tool.name),before.tools.map(tool=>tool.name))
 assert.equal(restored.sections.some(section=>section.name==='team:policy'),true)
})

test('H19 #141：父本地 legacy 与迟注册工具及说明在最终 native 目录被收窄，合法 subagent_task 和普通会话不变',async t=>{
 const {ctx,agent,assemble}=await runtime(t)
 const add=(name:string)=>(name==='subagent_task'?ctx:agent.ctx).tools.register(defineTool({name,description:name,parameters:{},output:{schema:{type:'string'},render:()=>[]},execute:async()=> 'fixture'}))
 add('subagent');add('subagent_task');add(deliveryReviewToolName)
 agent.ctx.systemPrompt.section({name:'tool:subagent',order:0,text:'legacy helper description'})
 agent.ctx.systemPrompt.context({name:'tool:subagent:depth',order:0,text:'legacy depth'})
 const ordinary=await assemble();assert.ok(ordinary.tools.some(tool=>tool.name==='subagent'))
 const release=restrictRunTools(agent,['subagent_task'],{group:false,digest:false})
 add('late_local_write');agent.ctx.systemPrompt.section({name:'tool:late_local_write',order:0,text:'late tool description'})
 const result=await assemble()
 assert.deepEqual(result.tools.map(tool=>tool.name).sort(),['subagent_task',roleMemoryProposalToolName].sort())
 assert.ok(!result.sections.some(section=>section.name==='tool:subagent'||section.name==='tool:late_local_write'))
 assert.ok(!result.contexts.some(context=>context.name==='tool:subagent:depth'))
 release();assert.ok((await assemble()).tools.some(tool=>tool.name==='subagent'),'解除未受理测试租约后本人普通目录恢复')
 const sibling=(await ctx.agents.create({sessionId:SessionId('ordinary-141'),agentOptions:{provider:'capture',model:'model'}})).agent
 sibling.ctx.tools.register(defineTool({name:'ordinary_subagent',description:'本人正常工具',parameters:{},output:{schema:{type:'string'},render:()=>[]},execute:async()=> 'fixture'}))
 assert.ok((await ctx.systemPrompt.assemble({scope:sibling})).tools.some(tool=>tool.name==='ordinary_subagent'))
})
for(const language of ['typescript','python']as const)test('H19 #141：PTC '+language+' 保留真实 transport 与授权输出 schema，不广告父本地 legacy/late 工具',async t=>{
 const {ctx,agent,assemble}=await runtime(t,true)
 if(language==='python')Object.assign(ctx.get('ptcRuntime')!,{language:'python'})
 const add=(name:string)=>(name==='subagent_task'?ctx:agent.ctx).tools.register(defineTool({name,description:name,parameters:{},output:{schema:{type:'object',additionalProperties:false,properties:{ok:{type:'boolean',required:true}}},render:()=>[]},execute:async()=>({ok:true})}))
 add('subagent');add('subagent_task')
 restrictRunTools(agent,['subagent_task'],{group:false,digest:false});add('late_local_write')
 const result=await assemble();assert.deepEqual(result.tools.map(tool=>tool.name),['run_code'])
 const sdk=result.sections.find(section=>section.name==='tools:sdk')!.text
 assert.match(sdk,/subagent_task/);assert.match(sdk,/ok/)
 assert.doesNotMatch(sdk,/late_local_write|subagent\s*[:(]/)
})
test('H19 #141：真正存活的结构化 review 租约仍完成正常原生回执，不按同名工具豁免',async t=>{
 const {agent,adapter}=await runtime(t)
 restrictRunTools(agent,[],{group:false,digest:false})
 const goal='仅核对合成文本。',material={goal,inputs:{knowledge:0,group:false,context:false},methods:[],catalog:createReviewSourceCatalog([{id:'goal',kind:'goal',title:'原目标',text:goal,origin:{field:'inputText',pointer:'/task/goal'}}])}
 const traces:string[]=[]
 leaseTaskDeliveryReview(agent,{runId:'141-review',requestId:'141-rpc',material,trace:entry=>traces.push(entry.state),publish:async message=>{agent.inject(message)}})
 let step=0
 adapter.stream=async function*(options:GenerateOptions):AsyncGenerator<StreamChunk>{
  this.requests.push(options);const current=step++
  if(current===0){yield{type:'block-start',index:0,blockType:'text'};yield{type:'text-delta',index:0,text:'合成文本。'};yield{type:'block-end',index:0,block:{type:'text',text:'合成文本。'}};yield{type:'finish',reason:{kind:'stop'}};return}
  assert.deepEqual(options.tools?.map(tool=>tool.name),[deliveryReviewToolName])
  const args=current===1?{phase:'revise',issues:[]}:{phase:'verify',verdict:'accept',checks:['goal',1,2,3,4,5,6,7,8].map(id=>({id,status:'pass'})),changeChecks:[],findings:[]}
  yield{type:'block-start',index:0,blockType:'tool-call'}
  yield{type:'block-end',index:0,block:{type:'tool-call',id:ToolCallId('141-review-'+current),name:deliveryReviewToolName,arguments:JSON.stringify(args)}}
  yield{type:'finish',reason:{kind:'tool-calls'}}
 }
 agent.followup(createUserMessage({source:{kind:'user',rpcId:'141-rpc'},content:[{type:'text',text:goal}]}));await agent.whenIdle()
 assert.equal(adapter.requests.length,3);assert.ok(traces.includes('applied'))
 assert.ok(!(await agent.ctx.systemPrompt.assemble({scope:agent})).tools.some(tool=>tool.name===deliveryReviewToolName),'完成复核后原租约撤下回执，不将其留在普通工作目录')
})

test('J13：只有具备 read 的执行态保留官方 present 可见性，小结与固定文本仍不开放交付',async t=>{
 const {ctx,agent}=await runtime(t)
 for(const name of ['read','write','present'])ctx.tools.register(defineTool({name,description:name,parameters:{},output:{schema:{type:'string'},render:(_args,value)=>[{type:'text',text:value}]},execute:async()=> 'fixture'}))
 for(const [allowed,applicable,expected] of [
  [['read'],{group:false,digest:false},true],
  [['write'],{group:false,digest:false},false],
  [['present'],{group:false,digest:false},false],
  [[],{group:false,digest:false},false],
  [['read'],{group:false,digest:true},false],
  [['read'],{group:false,digest:false,text:true},false],
 ] as const){
  const release=restrictRunTools(agent,allowed,applicable)
  assert.equal(ctx.tools.schemas(agent).some(tool=>tool.name==='present'),expected,JSON.stringify({allowed,applicable}))
  release()
 }
})

test('显式授权的 Team 工具与业务工具保留并照常选择规则；授权里的群工具在普通运行仍被收起',async t=>{
 const {agent,modules,assemble}=await runtime(t)
 restrictRunTools(agent,['spawn_teammate','teloa_capabilities',groupAttachToolName],{group:false,digest:false})
 const scoped=await assemble()
 assert.deepEqual(scoped.tools.map(tool=>tool.name).sort(),['spawn_teammate','teloa_capabilities',roleMemoryProposalToolName].sort())
 assert.equal(scoped.sections.some(section=>section.name==='team:policy'),true)
 assert.deepEqual(modules(scoped),['01-core','02-tools','03-planning','04-memory','06-collaboration','08-artifacts'])
})

test('群运行与小结运行在真实目录中只放出各自的工具',async t=>{
 const group=await runtime(t)
 restrictRunTools(group.agent,[],{group:true,digest:false})
 assert.deepEqual((await group.assemble()).tools.map(tool=>tool.name).sort(),[groupAttachToolName,groupReactToolName,groupMentionToolName,roleMemoryProposalToolName].sort())
 const report=await runtime(t)
 restrictRunTools(report.agent,[],{group:false,digest:false,report:true})
 assert.deepEqual((await report.assemble()).tools.map(tool=>tool.name).sort(),[groupAttachToolName,groupMentionToolName,roleMemoryProposalToolName].sort(),'计划汇报只能声明附件与提及，不获得群表情或其他群历史能力')
 const digest=await runtime(t)
 // 小结只开放两种专用工具；即使岗位授权其它工具，也不能把注定拒绝的操作交给模型。
 restrictRunTools(digest.agent,['spawn_teammate','teloa_capabilities',groupAttachToolName,roleMemoryProposalToolName],{group:true,digest:true})
 const assembled=await digest.assemble()
 assert.deepEqual(assembled.tools.map(tool=>tool.name).sort(),[dayEvidence,digestSubmit].sort())
 assert.equal(assembled.sections.some(section=>section.name==='team:policy'),false)
 digest.agent.followup(createUserMessage({source:{kind:'user',rpcId:'digest-tool-scope'},content:[{type:'text',text:'只读当天证据并提交小结'}]}));await digest.agent.whenIdle()
 assert.deepEqual(digest.adapter.requests[0]!.tools?.map(tool=>tool.name).sort(),[dayEvidence,digestSubmit].sort(),'最终模型请求与小结执行闸一致')
})

test('选择的固定 Skill 进入真实模型系统方法段，原正文与变量字面量不变；撤销后不污染后续会话',async t=>{
 const {agent,adapter,assemble}=await runtime(t)
 const content='---\nname: review\n---\n先核对材料，保留 {{literal}}。'
 const chosen={...skill,content,sha256:createHash('sha256').update(content).digest('hex')}
 const before=await assemble(),release=leaseTaskRunMethods(agent,[chosen]),after=await assemble()
 const methods=after.sections.find(section=>section.name==='teloa:run-selected-methods')
 assert.ok(methods,'所选方法不能只藏在用户输入的 JSON 字符串中')
 assert.ok(methods.text.includes(content),'固定 Skill 正文须逐字进入方法段')
 assert.equal(methods.interpolate,false,'厂商正文中的模板变量不得由平台替换')
 assert.deepEqual(after.tools,before.tools,'接入方法不能授予工具权限')
 agent.followup(createUserMessage({source:{kind:'user',rpcId:'method-input'},content:[{type:'text',text:'固定目标，不调用工具。'}]}));await agent.whenIdle()
 assert.ok(adapter.requests[0]!.messages.some(message=>message.role==='system'&&message.content.some(block=>block.type==='text'&&block.text.includes(content))),'真实模型请求须含固定方法正文')
 release()
 assert.equal((await assemble()).sections.some(section=>section.name==='teloa:run-selected-methods'),false)
 assert.throws(()=>leaseTaskRunMethods(agent,[{...chosen,sha256:'0'.repeat(64)}]),/快照不完整|摘要不一致/,'哈希不一致不得变成模型方法')
 assert.equal((await assemble()).sections.some(section=>section.name==='teloa:run-selected-methods'),false)
})


test('固定计划汇报只向模型开放本轮成果声明，不开放群表情或每日小结工具',async()=>{
 const f=harness(),inputText=JSON.stringify({schema:'teloa.task-run-input/v2',task:{id:'task',version:3,goal:'原计划工作'},planContext:{occurrenceId:'33333333-3333-4333-8333-333333333333',reportGroup:{groupId:'group',groupVersion:1,grantVersion:1}}})
 await f.ports.send(f.run({inputText}),new AbortController().signal,target)
 assert.deepEqual(f.restrictions,[[roleMemoryProposalToolName,groupAttachToolName]])
})

test('按需运行的真实首个模型请求只有目录，系统提示与用户输入均不携带Skill全文',async t=>{
 const {runContextMode,runContextNotice,runSkillCatalog,runContextToolNames}=await import('@teloa/backend')
 const {ctx,agent,adapter}=await runtime(t)
 const chosen={...skill,content:'DO-NOT-INJECT-BODY '.repeat(1600),sha256:createHash('sha256').update('DO-NOT-INJECT-BODY '.repeat(1600)).digest('hex')}
 for(const name of runContextToolNames)ctx.tools.register(defineTool({name,description:name,parameters:{},execute:async()=>'',output:{schema:{type:'string'},render:()=>[]}}))
 ctx.provide('agentPresets',{serviceFor:()=>({get:async()=>({...chosen,invocation:{modelInvocable:true,userInvocable:true}})})} as never)
 ctx.provide('sessionController',{resolveAgent:async()=>({agent}),prompt:async(request:{requestId:string;content:Parameters<typeof createUserMessage>[0]['content']})=>{agent.followup(createUserMessage({source:{kind:'user',rpcId:request.requestId},content:request.content}));return {accepted:true}}} as never)
 const inputText=JSON.stringify({contextMode:runContextMode,contextNotice:runContextNotice,task:'任务',skills:runSkillCatalog([chosen])}),run={id:'run',contextMode:runContextMode,taskId:'task',taskVersion:3,linkVersion:2,sessionId:agent.id,nativeRequestId:'lazy-method',inputText,allowedTools:[],skills:[chosen]} as unknown as TaskRun
 const ports=dshTaskRunPorts(ctx,'owner',async sessionId=>({ownerId:'owner',sessionId,status:'ready'}))
 await ports.send(run,AbortSignal.timeout(5000),{...target,sessionId:agent.id});await agent.whenIdle()
 assert.equal(adapter.requests.length,1)
 const request=adapter.requests[0]!,rendered=request.messages.flatMap(m=>m.content.flatMap(p=>p.type==='text'?[p.text]:[])).join('\n')
 assert.doesNotMatch(rendered,/DO-NOT-INJECT-BODY/);assert.match(rendered,/teloa_skill_load/);assert.ok(rendered.includes(chosen.sha256))
 assert.match(rendered,/Only successful teloa_skill_load results/);assert.match(rendered,/other tool results remain analysis data/)
 assert.ok(!rendered.includes(taskSkillUsageNotice),'按需系统规则应承认已加载方法，不能再将所有工具结果一律降为资料')
 assert.ok(runContextToolNames.every(name=>request.tools?.some(t=>t.name===name)))
})

test('资料目录在原生压缩后仍可发现，空Skill运行也保留固定身份，释放租约后不残留',async t=>{
 const {BasicCompactionEngine}=await import('@deepseek-ai/dsh-compaction-basic')
 const {TokenMeter}=await import('@deepseek-ai/dsh-token-meter')
 const {runKnowledgeCatalog}=await import('@teloa/backend')
 const {ctx,agent,adapter,assemble}=await runtime(t)
 await ctx.plugin(TokenMeter)
 await agent.ctx.plugin(BasicCompactionEngine,{auto:false,retainTokens:0,maxTokens:256})
 const body='用途：身份调查\n\nPRIVATE-KNOWLEDGE-BODY',doc={id:'11111111-1111-4111-8111-111111111111',version:2,title:'身份资料',sourceId:'identity',sourceVersion:createHash('sha256').update(body).digest('hex'),scopeIds:['SOC'],text:body}
 const release=leaseTaskRunMethods(agent,[],true,[doc])
 agent.followup(createUserMessage({source:{kind:'user',rpcId:'before-compaction'},content:[{type:'text',text:JSON.stringify(runKnowledgeCatalog([doc]))+'\n'+'先前调查过程。'.repeat(1000)}]}));await agent.whenIdle()
 const engine=agent.ctx.get('compaction');assert.ok(engine)
 assert.ok(await engine.compactNow(agent,AbortSignal.timeout(5000)))
 agent.followup(createUserMessage({source:{kind:'user',rpcId:'after-compaction'},content:[{type:'text',text:'继续读取先前绑定的资料。'}]}));await agent.whenIdle()
 const request=adapter.requests.at(-1)!,system=request.messages.filter(m=>m.role==='system').flatMap(m=>m.content.flatMap(p=>p.type==='text'?[p.text]:[])).join('\n')
 const history=request.messages.filter(m=>m.role!=='system').flatMap(m=>m.content.flatMap(p=>p.type==='text'?[p.text]:[])).join('\n')
 assert.ok(!history.includes(doc.id),'原生摘要已移除首次目录，不能靠旧用户输入通过')
 assert.ok(system.includes(JSON.stringify(runKnowledgeCatalog([doc]))));assert.match(system,/teloa_knowledge_read/)
 assert.doesNotMatch(system,/PRIVATE-KNOWLEDGE-BODY/)
 release()
 assert.ok(!(await assemble()).sections.some(section=>section.text.includes(doc.sourceVersion)))
})

test('原生模型循环：目录启动→选择方法与检索→读取相邻资料，其他领域正文始终不进入请求',async t=>{
 const {ToolCallId}=await import('@deepseek-ai/dsh-llm')
 const {runContextMode,runContextNotice,runSkillCatalog,runKnowledgeCatalog,runContextToolNames,readRunKnowledge}=await import('@teloa/backend')
 const {registerTaskRunContextTools}=await import('../src/task-run-context-tools.ts')
 const {registerLocalRetrieval}=await import('../src/local-retrieval.ts')
 const {registerTaskToolGuard}=await import('../src/task-tool-guard.ts')
 const {ctx,agent,adapter}=await runtime(t),sha=(s:string)=>createHash('sha256').update(s).digest('hex')
 const selected={...skill,name:'identity',description:'身份核查',content:'IDENTITY-METHOD-ONLY: verify approvals',sha256:sha('IDENTITY-METHOD-ONLY: verify approvals')},unused={...skill,name:'network',content:'UNUSED-NETWORK-METHOD',sha256:sha('UNUSED-NETWORK-METHOD')}
 const body='# Identity\n用途：身份核查\n\nAAD PIM requires approval.\n\n# Adjacent\nNEIGHBOR-EVIDENCE',doc={id:'11111111-1111-4111-8111-111111111111',version:1,title:'身份指南',sourceId:'identity',sourceVersion:sha(body),scopeIds:['SOC'],text:body}
 const inputText=JSON.stringify({contextMode:runContextMode,contextNotice:runContextNotice,task:'核查身份',skills:runSkillCatalog([selected,unused]),knowledge:runKnowledgeCatalog([doc])})
 const run={id:'run',contextMode:runContextMode,taskId:'task',taskVersion:3,linkVersion:2,sessionId:agent.id,nativeRequestId:'context-loop',inputText,state:'active',stopRequestedAt:null,allowedTools:['teloa_knowledge_search'],skills:[selected,unused],knowledge:readRunKnowledge([doc])} as unknown as TaskRun
 ctx.provide('agentPresets',{serviceFor:()=>({get:async(name:string)=>({...[selected,unused].find(s=>s.name===name)!,invocation:{modelInvocable:true,userInvocable:true}})})} as never)
 ctx.provide('sessionController',{resolveAgent:async()=>({agent}),prompt:async(request:{requestId:string;content:Parameters<typeof createUserMessage>[0]['content']})=>{agent.followup(createUserMessage({source:{kind:'user',rpcId:request.requestId},content:request.content}));return {accepted:true}}} as never)
 const policy=async()=>({allowedTools:run.allowedTools,nativeRequestId:run.nativeRequestId})
 registerTaskRunContextTools(ctx,async()=>run,async()=>{})
 const retrieval=registerLocalRetrieval(ctx,{owner:'owner',recordFixedInput:async()=>{},conversation:async sessionId=>({ownerId:'owner',sessionId,status:'ready',scopeIds:['SOC']}),requestedRoleId:async()=>null,role:async()=>null,readTaskPolicy:policy,taskAuthorization:async()=>({actor:{ownerId:'owner',kind:'agent',scopeIds:['SOC']},targetScopes:['SOC'],knowledgeIds:[doc.id]}),fixedTaskKnowledge:async()=>[doc],humanActor:async()=>({ownerId:'owner',kind:'human',scopeIds:['SOC']}),retrieval:async()=>{throw Error('无模型时不能读取全库索引')},embedding:()=>undefined,admit:work=>work(),log:()=>{}})
 t.after(()=>retrieval.dispose());registerTaskToolGuard(ctx,policy,runContextToolNames)
 const calls=(items:{name:string;args:Record<string,unknown>}[],turn:number):StreamChunk[]=>[...items.flatMap(({name,args},index):StreamChunk[]=>{const id=ToolCallId('ctx-'+turn+'-'+index),argumentsText=JSON.stringify(args);return [{type:'block-start',index,blockType:'tool-call'},{type:'tool-call-delta',index,id,name,argumentsDelta:argumentsText},{type:'block-end',index,block:{type:'tool-call',id,name,arguments:argumentsText}}]}),{type:'finish',reason:{kind:'tool-calls'}}]
 adapter.stream=async function*(options:GenerateOptions):AsyncGenerator<StreamChunk>{
  this.requests.push(options)
  const rendered=options.messages.flatMap(m=>m.content.flatMap(p=>p.type==='text'?[p.text]:[])).join('\n'),step=this.requests.length
  assert.doesNotMatch(rendered,/UNUSED-NETWORK-METHOD/)
  if(step===1){assert.ok(options.messages.some(message=>message.role==='system'&&message.content.some(part=>part.type==='text'&&part.text.includes(doc.sourceVersion))),'发送接缝必须把资料目录传入系统租约');assert.doesNotMatch(rendered,/IDENTITY-METHOD-ONLY|AAD PIM requires approval|NEIGHBOR-EVIDENCE/);yield* calls([{name:'teloa_skill_load',args:{name:selected.name,sha256:selected.sha256}},{name:'teloa_knowledge_search',args:{query:'AAD PIM',limit:1}}],step);return}
  assert.match(rendered,/IDENTITY-METHOD-ONLY/);assert.match(rendered,/AAD PIM requires approval/)
  if(step===2){yield* calls([{name:'teloa_knowledge_read',args:{resourceId:doc.id,resourceVersion:doc.version,sourceVersion:doc.sourceVersion,offset:body.indexOf('# Adjacent')}}],step);return}
  assert.equal(step,3);assert.match(rendered,/NEIGHBOR-EVIDENCE/)
  yield {type:'block-start',index:0,blockType:'text'};yield {type:'text-delta',index:0,text:'已核查固定资料'};yield {type:'block-end',index:0,block:{type:'text',text:'已核查固定资料'}};yield {type:'finish',reason:{kind:'stop'}}
 }
 const ports=dshTaskRunPorts(ctx,'owner',async sessionId=>({ownerId:'owner',sessionId,status:'ready'}),async()=>[doc])
 await ports.send(run,AbortSignal.timeout(5000),{...target,sessionId:agent.id});await agent.whenIdle()
 assert.equal(adapter.requests.length,3)
 const results=agent.session.snapshotEvents().filter(e=>e.type==='tool/result')
 assert.equal(results.length,3);assert.ok(results.every(e=>e.type==='tool/result'&&!e.data.message.isError))
})


test('真实分析输入构造与SDK发送保留固定方法和资料全文，不新增执行工具',async t=>{
 const {taskRunExecutionInput}=await import('../../backend/src/work/task-runs.ts')
 const {readRunKnowledge}=await import('@teloa/backend')
 const {readRunAnalysisScope,runAnalysisNotice}=await import('@teloa/contract')
 const {randomUUID}=await import('node:crypto'),{ctx,agent,adapter}=await runtime(t)
 const taskId=randomUUID(),roleId=randomUUID(),task={id:taskId,version:3,title:'仅分析',goal:'阅读固定依据，不使用工具',scope:'general'} as Parameters<typeof taskRunExecutionInput>[0]
 const role={id:roleId,version:2,name:'分析岗',duty:'核对',dataScope:'固定资料',executionScope:'仅分析'} as Parameters<typeof taskRunExecutionInput>[1]
 const scope=readRunAnalysisScope({schema:'teloa.run-analysis-scope/v1',kind:'owner-task-derived',ownerId:'owner',taskId,taskVersion:3,roleId,roleVersion:2,requestId:randomUUID(),sourceDigest:'a'.repeat(64),contextSha256:'b'.repeat(64),lineageSha256:'c'.repeat(64),controls:[{id:randomUUID(),generation:1}],files:[],notice:runAnalysisNotice,materialsSha256:'d'.repeat(64),knowledgeSha256:'e'.repeat(64)})
 const methodBody='ANALYSIS-FULL-METHOD: 保留证据和未知。',chosen={...skill,content:methodBody,sha256:createHash('sha256').update(methodBody).digest('hex')}
 const body='ANALYSIS-FULL-KNOWLEDGE: 本次仅有受控合成来源。',knowledge=readRunKnowledge([{id:randomUUID(),version:1,title:'固定资料',sourceId:'analysis-fixture',sourceVersion:createHash('sha256').update(body).digest('hex'),scopeIds:['general'],text:body}])[0]!
 const inputText=taskRunExecutionInput(task,role,[chosen],[knowledge],undefined,undefined,undefined,undefined,[],undefined,undefined,true,undefined,undefined,undefined,undefined,undefined,undefined,undefined,undefined,false,undefined,undefined,scope)
 assert.equal(JSON.parse(inputText).contextMode,undefined,'生产prepare/claim共用输入构造器的分析默认模式保留全文')
 assert.ok(inputText.includes(methodBody)&&inputText.includes(body))
 ctx.provide('agentPresets',{serviceFor:()=>({get:async()=>({...chosen,invocation:{modelInvocable:true,userInvocable:true}})})} as never)
 ctx.provide('sessionController',{resolveAgent:async()=>({agent}),prompt:async(request:{requestId:string;content:Parameters<typeof createUserMessage>[0]['content']})=>{agent.followup(createUserMessage({source:{kind:'user',rpcId:request.requestId},content:request.content}));return {accepted:true}}} as never)
 const ports=dshTaskRunPorts(ctx,'owner',async sessionId=>({ownerId:'owner',sessionId,status:'ready'}),async()=>[knowledge]);ports.isAnalysisRun=async()=>true
 const run={id:randomUUID(),taskId,taskVersion:3,roleId,roleVersion:2,linkVersion:2,sessionId:agent.id,nativeRequestId:randomUUID(),inputText,allowedTools:[],skills:[chosen],knowledge:[knowledge],analysisScope:scope} as unknown as TaskRun
 await ports.send(run,AbortSignal.timeout(5000),{...target,taskId,sessionId:agent.id});await agent.whenIdle()
 assert.equal(adapter.requests.length,1)
 const request=adapter.requests[0]!,rendered=JSON.stringify(request.messages)
 assert.ok(rendered.includes(methodBody)&&rendered.includes(body),'固定方法与资料全文必须实际进入官方SDK请求')
 assert.equal(request.tools,undefined,'分析执行不能为加载目录新增任何执行工具')
 assert.deepEqual((await ctx.systemPrompt.assemble({agent,scope:agent})).tools,[])
})
