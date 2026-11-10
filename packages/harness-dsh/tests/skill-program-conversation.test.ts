import test,{type TestContext} from 'node:test'
import assert from 'node:assert/strict'
import {randomUUID} from 'node:crypto'
import {Context} from '@deepseek-ai/cordis'
import {ToolRuntime,defineTool,type ToolExecution} from '@deepseek-ai/dsh-tools'
import {SystemPrompt} from '@deepseek-ai/dsh-system-prompt'
import {LlmRuntime,LlmAdapter,createUserMessage,markAgentLoopRequest,type GenerateOptions,type StreamChunk} from '@deepseek-ai/dsh-llm'
import {SessionStore,SessionId} from '@deepseek-ai/dsh-session'
import {AgentRegistry} from '@deepseek-ai/dsh-agent'
import {AgentLoop} from '@deepseek-ai/dsh-agent-loop'
import {SessionProjectionRegistry} from '@deepseek-ai/dsh-session-projection'
import {WorkError,readSkillProgramCall,skillProgramToolName,type SkillProgramExecutionPermit} from '@teloa/contract'
import type {ApplicationAccessService,ApplicationCaller} from '@teloa/backend'
import {createOwnerApplicationCaller,ownerApplicationBoundary,type OwnerApplicationPorts} from '../src/application-conversation.ts'
import {registerOwnerSkillProgramContext} from '../src/skill-program-conversation.ts'
import {installSessionToolLoading,toolLoaderName} from '../src/tool-loading.ts'
import type {TaskToolPolicy} from '../src/task-tool-guard.ts'
import {scriptFixture} from './fixtures/skill-program.ts'

class Adapter extends LlmAdapter{async *stream(_options:GenerateOptions):AsyncIterable<StreamChunk>{yield {type:'finish',reason:{kind:'stop'}}}}
async function fixture(t:TestContext){
 const ctx=new Context();t.after(()=>ctx.fiber.dispose())
 for(const plugin of [LlmRuntime,SystemPrompt,ToolRuntime,SessionStore,SessionProjectionRegistry,AgentRegistry])await ctx.plugin(plugin)
 ctx.llm.registerAdapter(['test'],new Adapter())
 await ctx.plugin(AgentLoop,{agents:[]});const {agent}=await ctx.agents.create({sessionId:SessionId('owner-script-'+randomUUID()),agentOptions:{provider:'test',model:'test'}})
 const f=scriptFixture('export default input=>input',[]),permit:SkillProgramExecutionPermit={source:f.source,digest:f.prepared.digest,permissionVersion:1,availabilityVersion:1}
 const state:{policy:TaskToolPolicy|null;role:boolean;mention:unknown;project:{projectId:string|null;version:number}|null;visible:boolean;failPrepare:boolean}={policy:null,role:false,mention:null,project:null,visible:true,failPrepare:false}
 let prepares=0,reads=0,duringRead=async()=>{}
 const saved=new Map<string,ApplicationCaller>(),service={prepareConversation:async(_owner:string,input:Parameters<ApplicationAccessService['prepareConversation']>[1])=>{
  prepares++;if(state.failPrepare)throw new WorkError('teloa/storage-unavailable','测试不可用')
  const key=input.conversation.messageId,prior=saved.get(key);if(prior){assert.deepEqual(prior.conversation,input.conversation);return prior}
  const caller={id:randomUUID(),roleId:null,sessionId:input.sessionId,conversation:input.conversation};saved.set(key,caller);return caller
 },authorizeSkillProgram:async()=>{reads++;await duringRead();return structuredClone(permit)}} as unknown as ApplicationAccessService
 const policy=async()=>state.policy,ports:OwnerApplicationPorts={authorization:{owner:f.bundle.ownerId,conversation:async sessionId=>({ownerId:f.bundle.ownerId,sessionId,status:'ready'}),readTaskPolicy:policy,isRoleConversation:async()=>state.role,isTaskConversation:async()=>false,binding:async()=>undefined,context:async()=>null,scopes:async()=>[]},service:async()=>service,eligible:async exec=>exec.agent===agent,employeeMention:async()=>state.mention,project:async()=>state.project}
 const caller=createOwnerApplicationCaller(ports)
 ctx.tools.register(defineTool({name:skillProgramToolName,description:'Run skill program',parameters:{},output:{schema:{type:'string'},render:()=>[]},execute:async()=>''}))
 const stopLoading=installSessionToolLoading(ctx);t.after(stopLoading)
 const authorize=registerOwnerSkillProgramContext(ctx,{owner:f.bundle.ownerId,policy,boundary:exec=>ownerApplicationBoundary(ports,exec),caller,service:async()=>service,visible:async(_exec,source)=>state.visible&&source.installationId===f.source.installationId})
 const instruction=()=>{agent.session.append('turn/start',{turn:1});agent.session.append('user/message',createUserMessage({source:{kind:'user',rpcId:randomUUID()},content:[{type:'text',text:'执行已授权脚本'}]}),{surfaceOp:'append'})};instruction()
 const exec=()=>({agent,callId:'script-call',signal:new AbortController().signal,arguments:{skill:f.source.skill,script:'main',parameters:'{}'}} as ToolExecution)
 const assemble=()=>ctx.systemPrompt.assemble({agent,scope:agent}),prepare=async()=>{await assemble();for await(const _chunk of ctx.llm.stream(markAgentLoopRequest({provider:'test',model:'test',sessionId:agent.session.id,messages:[]}))){}}
 return {ctx,agent,state,permit,instruction,exec,assemble,prepare,authorize:()=>{const e=exec();return authorize(e,readSkillProgramCall(e.arguments))},get prepares(){return prepares},get reads(){return reads},onRead:(fn:()=>Promise<void>)=>{duringRead=fn}}
}
test('本人脚本必须在模型首次生成前准备；模型不能在直接工具调用时补领身份',async t=>{
 const f=await fixture(t);await assert.rejects(f.authorize(),{code:'teloa/forbidden'});assert.equal(f.prepares,0)
 await f.assemble();assert.equal(f.prepares,0,'提示词装配不能用历史消息提前准备');await f.prepare();assert.equal(f.prepares,1);await f.prepare();assert.equal(f.prepares,1,'同指令装配不反复准备')
 const result=await f.authorize();assert.equal(result.authorization.subject.kind,'owner');assert.equal(result.authorization.invocationId,'script-call');assert.deepEqual(result.source,f.permit.source)
 const loader=f.ctx.tools.get(toolLoaderName,f.agent)!,loaded=await loader.execute({names:[skillProgramToolName]},f.exec() as never);assert.match(String(loaded),/teloa_skill_run/)
 assert.ok((await f.assemble()).tools.some(tool=>tool.name===skillProgramToolName),'普通本人可按需发现并加载脚本工具')
 f.instruction();await assert.rejects(f.authorize(),{code:'teloa/forbidden'});await f.prepare();assert.notEqual((await f.authorize()).authorization.runId,result.authorization.runId)
})
test('首次准备失败不能在同条指令中自动取得后来许可；新指令可重新准备',async t=>{
 const f=await fixture(t);f.state.failPrepare=true;await f.prepare();assert.equal(f.prepares,1)
 f.state.failPrepare=false;await f.prepare();assert.equal(f.prepares,1);await assert.rejects(f.authorize(),{code:'teloa/forbidden'});assert.equal(f.reads,0)
 f.instruction();await f.prepare();assert.equal((await f.authorize()).authorization.subject.kind,'owner')
})
test('员工父会话、员工提及及已有工作策略不能获得本人程序身份或加载目录',async t=>{
 for(const change of [(f:Awaited<ReturnType<typeof fixture>>)=>{f.state.role=true},(f:Awaited<ReturnType<typeof fixture>>)=>{f.state.mention={roleId:randomUUID()}}]){
  const f=await fixture(t);change(f);await f.assemble();await assert.rejects(f.authorize(),{code:'teloa/forbidden'});assert.equal(f.reads,0)
  await assert.rejects(f.ctx.tools.get(toolLoaderName,f.agent)!.execute({names:[skillProgramToolName]},f.exec() as never))
 }
 const task=await fixture(t);task.state.policy={allowedTools:[]};await task.assemble();await assert.rejects(task.authorize(),{code:'teloa/forbidden'});assert.equal(task.prepares,0)
})
test('隐藏来源、切换指令或等待期间项目变化不返回本人许可',async t=>{
 const hidden=await fixture(t);await hidden.prepare();hidden.state.visible=false;await assert.rejects(hidden.authorize(),{code:'teloa/forbidden'})
 const changed=await fixture(t);await changed.prepare();changed.onRead(async()=>changed.instruction());await assert.rejects(changed.authorize())
 const project=await fixture(t);await project.prepare();project.onRead(async()=>{project.state.project={projectId:randomUUID(),version:1}});await assert.rejects(project.authorize())
})
