import test,{type TestContext} from 'node:test'
import assert from 'node:assert/strict'
import {mkdtemp,rm} from 'node:fs/promises'
import {join} from 'node:path'
import {tmpdir} from 'node:os'
import {Context} from '@deepseek-ai/cordis'
import {AgentRegistry} from '@deepseek-ai/dsh-agent'
import {AgentLoop} from '@deepseek-ai/dsh-agent-loop'
import {LlmAdapter,LlmRuntime,ToolCallId,createUserMessage,type GenerateOptions,type StreamChunk} from '@deepseek-ai/dsh-llm'
import {SessionId,SessionStore} from '@deepseek-ai/dsh-session'
import * as JsonlSessionPersistence from '@deepseek-ai/dsh-session-persistence-jsonl'
import {SessionProjectionRegistry} from '@deepseek-ai/dsh-session-projection'
import {SystemPrompt} from '@deepseek-ai/dsh-system-prompt'
import {ToolRuntime} from '@deepseek-ai/dsh-tools'
import {SkillRegistry} from '@deepseek-ai/dsh-skill'
import * as ToolSkill from '@deepseek-ai/dsh-tool-skill'
import {WorkError,type DigitalRole} from '@teloa/contract'
import {registerEmployeeConversationSkills} from '../src/employee-conversation-skills.ts'
import {registerRoleConversationContext} from '../src/role-conversation-context.ts'
import {registerSkillContextDedup} from '../src/skill-context.ts'
import {installNativeWorkingDirectory} from './fixtures/native-working-directory.ts'

class Adapter extends LlmAdapter{
 requests:GenerateOptions[]=[]
 loadName:string|undefined
 override async resolveModel(provider:string,model:string){return {provider,id:model,name:model,inputModalities:['text'] as const}}
 async *stream(input:GenerateOptions){
  this.requests.push(input)
  if(this.loadName){const name=this.loadName;this.loadName=undefined;const id=ToolCallId('model-method-'+this.requests.length),args=JSON.stringify({name});yield* [{type:'block-start',index:0,blockType:'tool-call'},{type:'tool-call-delta',index:0,id,name:'skill',argumentsDelta:args},{type:'block-end',index:0,block:{type:'tool-call',id,name:'skill',arguments:args}},{type:'finish',reason:{kind:'tool-calls'}}] as StreamChunk[];return}
  yield* [{type:'block-start',index:0,blockType:'text'},{type:'text-delta',index:0,text:'已读取当前方法'},{type:'block-end',index:0,block:{type:'text',text:'已读取当前方法'}},{type:'finish',reason:{kind:'stop'}}] as StreamChunk[]
 }
}
async function fixture(t:TestContext,root?:string){
 const cwd=root??await mkdtemp(join(tmpdir(),'teloa-employee-skills-')),ctx=new Context()
 t.after(async()=>{await ctx.fiber.dispose();if(!root)await rm(cwd,{recursive:true,force:true})})
 await ctx.plugin(LlmRuntime);await ctx.plugin(SessionStore);await ctx.plugin(SessionProjectionRegistry);await ctx.plugin(SystemPrompt);await ctx.plugin(ToolRuntime);await ctx.plugin(AgentRegistry);await ctx.plugin(AgentLoop,{agents:[]})
 if(root)await ctx.plugin(JsonlSessionPersistence,{root:join(root,'sessions'),compression:'none'})
 await installNativeWorkingDirectory(ctx,cwd);await ctx.plugin(SkillRegistry);await ctx.plugin(ToolSkill)
 ctx.skills.register({name:'bound-method',description:'全局同名摘要',content:'GLOBAL_WRONG_BODY',source:'runtime'})
 ctx.skills.register({name:'unbound-method',description:'未绑定的全局摘要',content:'UNBOUND_SECRET_BODY',source:'runtime'})
 const adapter=new Adapter();ctx.llm.registerAdapter(['local'],adapter)
 const state={revision:1,applies:true,enabled:true,userInvocable:true,reads:0,afterRead:()=>{}}
 const bridge=registerEmployeeConversationSkills(ctx,{select:async()=>{
  if(!state.applies)return null
  const rev=state.revision,enabled=state.enabled,user=state.userInvocable
  const check=async()=>{if(rev!==state.revision||enabled!==state.enabled||user!==state.userInvocable||!state.applies)throw new WorkError('teloa/version-conflict','来源已变化')}
  return {roleId:'role',roleVersion:1,scopeId:'team',complete:true,skills:[{name:'bound-method',description:'团队方法 '+rev,invocation:{modelInvocable:enabled,userInvocable:enabled&&user}}],assertCurrent:check,read:async name=>{state.reads++;assert.equal(name,'bound-method');state.afterRead();return {name,provider:'fixed-team',content:'TEAM_BODY_'+rev}}}
 }})
 registerSkillContextDedup(ctx)
 const role:DigitalRole={id:'role',ownerId:'owner',name:'分析员',kind:'employee',state:'active',version:1,scopes:['team'],skills:['bound-method'],knowledge:[],duty:'核对',dataScope:'本人提供',executionScope:'代拟',createdAt:'2026-11-08T00:00:00.000Z',updatedAt:'2026-11-08T00:00:00.000Z'}
 registerRoleConversationContext(ctx,{owner:'owner',conversation:async sessionId=>({id:sessionId,sessionId,ownerId:'owner',status:'ready'}),requestedRoleId:async()=>state.applies?'role':null,links:async sessionId=>state.applies?[{kind:'role',objectId:'role',conversationId:sessionId,sessionId,scopeId:'team',active:true}]:[],role:async()=>role,methods:bridge.methods})
 const create=async(sessionId='employee')=>(await ctx.agents.create({sessionId:SessionId(sessionId),agentOptions:{provider:'local',model:'local'}})).agent
 const send=async(agent:Awaited<ReturnType<typeof create>>,text:string)=>{const before=adapter.requests.length;agent.followup(createUserMessage({source:{kind:'user',rpcId:'turn-'+adapter.requests.length},content:[{type:'text',text}]}));await agent.whenIdle();assert.ok(adapter.requests.length>before,JSON.stringify(agent.session.snapshotEvents().slice(-3)))}
 const execute=(agent:Awaited<ReturnType<typeof create>>,name:string)=>ctx.tools.execute({agent,name:'skill',arguments:{name},callId:ToolCallId('skill-'+name+'-'+state.reads),signal:AbortSignal.timeout(10000)})
 return {ctx,adapter,state,bridge,create,send,execute}
}

test('实际员工会话仅显示绑定摘要，正文按需读取；强制读未绑定名也被执行入口拒绝',async t=>{
 const f=await fixture(t),agent=await f.create()
 await f.send(agent,'先讨论方法')
 const prompt=JSON.stringify(f.adapter.requests.at(-1)!.messages)
 assert.match(prompt,/团队方法/);assert.doesNotMatch(prompt,/未绑定的全局摘要|GLOBAL_WRONG_BODY|UNBOUND_SECRET_BODY|全局同名摘要|TEAM_BODY/)
 assert.equal(f.state.reads,0,'目录不提前读取正文')
 const result=await f.execute(agent,'bound-method')
 assert.equal(result.isError,false);assert.match(JSON.stringify(result),/TEAM_BODY_1/);assert.doesNotMatch(JSON.stringify(result),/GLOBAL_WRONG_BODY/)
 assert.deepEqual(result.value,{name:'bound-method',provider:'fixed-team',content:'TEAM_BODY_1'})
 assert.equal((await f.execute(agent,'unbound-method')).isError,true);assert.equal(f.state.reads,1)
})

test('原生 slash 手势不漏入全局正文；按员工采用版本注入，拒绝未绑定和禁止用户调用的技能',async t=>{
 const f=await fixture(t),agent=await f.create()
 await f.send(agent,'/bound-method /unbound-method')
 const prompt=JSON.stringify(f.adapter.requests.at(-1)!.messages)
 assert.match(prompt,/TEAM_BODY_1/);assert.doesNotMatch(prompt,/GLOBAL_WRONG_BODY|UNBOUND_SECRET_BODY/);assert.equal(f.state.reads,1)
 const repeated=await f.execute(agent,'bound-method')
 assert.equal(repeated.isError,false);assert.match(JSON.stringify(repeated.content),/已在当前上下文提供/);assert.doesNotMatch(JSON.stringify(repeated.content),/TEAM_BODY_1/)
 f.state.userInvocable=false
 await f.send(agent,'/bound-method')
 assert.doesNotMatch(JSON.stringify(f.adapter.requests.at(-1)!.messages),/TEAM_BODY_1|GLOBAL_WRONG_BODY/)
 assert.equal(f.state.reads,2)
})

test('当前轮采用修订改变立即阻止读取，A→B→A也失效；下一用户轮加载新版本并撤回旧方法正文',async t=>{
 const f=await fixture(t),agent=await f.create()
 await f.send(agent,'/bound-method')
 f.state.revision=3
 assert.equal((await f.execute(agent,'bound-method')).isError,true)
 await f.send(agent,'/bound-method')
 const prompt=JSON.stringify(f.adapter.requests.at(-1)!.messages)
 assert.match(prompt,/TEAM_BODY_3/);assert.doesNotMatch(prompt,/TEAM_BODY_1|GLOBAL_WRONG_BODY/)
 const history=JSON.stringify(agent.session.snapshotEvents())
 assert.match(history,/TEAM_BODY_1/,'旧审计事件仍保留')
})

test('读取期间撤权或变更、审批期间新用户指令均不能返回旧正文',async t=>{
 const f=await fixture(t),agent=await f.create()
 await f.send(agent,'讨论')
 f.state.afterRead=()=>{f.state.enabled=false}
 const result=await f.execute(agent,'bound-method')
 assert.equal(result.isError,true);assert.doesNotMatch(JSON.stringify(result),/TEAM_BODY/)
 f.state.afterRead=()=>{};f.state.enabled=true
 await f.send(agent,'新一轮')
 const off=f.ctx.on('tools/pre-execute',async(_exec,next)=>{const result=await next();f.state.revision++;return result})
 assert.equal((await f.execute(agent,'bound-method')).isError,true);off()
})

test('普通本人或分身仍使用原生目录；员工身份丢失不在当前轮回退为普通本人',async t=>{
 const f=await fixture(t);f.state.applies=false
 const normal=await f.create('normal');await f.send(normal,'普通讨论')
 assert.match(JSON.stringify(f.adapter.requests.at(-1)!.messages),/未绑定的全局摘要/)
 assert.match(JSON.stringify(await f.execute(normal,'unbound-method')),/UNBOUND_SECRET_BODY/)
 f.state.applies=true
 const employee=await f.create('other');await f.send(employee,'员工讨论')
 f.state.applies=false
 assert.equal((await f.execute(employee,'bound-method')).isError,true)
})

test('冷恢复原员工会话时重新核对采用版本，旧 slash 正文不进入下一次模型请求',async t=>{
 const root=await mkdtemp(join(tmpdir(),'teloa-employee-skill-resume-'));t.after(()=>rm(root,{recursive:true,force:true}))
 const first=await fixture(t,root),old=await first.create();await first.send(old,'/bound-method');await first.ctx.fiber.dispose()
 const next=await fixture(t,root);next.state.revision=2
 const {agent}=await next.ctx.agents.resume({resumeSessionId:old.session.id,agentOptions:{provider:'local',model:'local'}})
 await next.send(agent,'/bound-method')
 const prompt=JSON.stringify(next.adapter.requests.at(-1)!.messages)
 assert.match(prompt,/TEAM_BODY_2/);assert.doesNotMatch(prompt,/TEAM_BODY_1|GLOBAL_WRONG_BODY|UNBOUND_SECRET_BODY/)
})

test('实际模型工具调用的旧正文也从下一轮 surface 撤回，审计 call/result 仍配对保留',async t=>{
 const f=await fixture(t),agent=await f.create();f.adapter.loadName='bound-method'
 await f.send(agent,'用方法处理')
 assert.match(JSON.stringify(f.adapter.requests.at(-1)!.messages),/TEAM_BODY_1/)
 f.state.revision=2
 await f.send(agent,'只讨论当前方法')
 assert.doesNotMatch(JSON.stringify(f.adapter.requests.at(-1)!.messages),/TEAM_BODY_1/)
 assert.match(JSON.stringify(agent.session.snapshotEvents()),/TEAM_BODY_1/)
 f.adapter.loadName='bound-method';await f.send(agent,'加载当前方法')
 assert.match(JSON.stringify(f.adapter.requests.at(-1)!.messages),/TEAM_BODY_2/)
})

test('等待原生审核时开始新用户轮，旧工具请求不能借用新轮方法选择',async t=>{
 const f=await fixture(t),agent=await f.create();await f.send(agent,'讨论')
 const off=f.ctx.on('tools/pre-execute',async(_exec,next)=>{const result=await next();await f.send(agent,'新的用户指令');return result})
 assert.equal((await f.execute(agent,'bound-method')).isError,true);assert.equal(f.state.reads,0);off()
})

test('员工普通单聊的子级不能借继承读取器或 slash 获得全局方法，断链也拒绝',async t=>{
 const f=await fixture(t),parent=await f.create('parent');await f.send(parent,'讨论')
 const {agent:child}=await f.ctx.agents.create({sessionId:SessionId('child'),parentAgent:parent,meta:{origin:'subagent',parentSession:parent.session.id,delegationDepth:1},agentOptions:{provider:'local',model:'local'}})
 await f.send(child,'/bound-method /unbound-method')
 assert.doesNotMatch(JSON.stringify(f.adapter.requests.at(-1)!.messages),/TEAM_BODY|UNBOUND_SECRET_BODY|GLOBAL_WRONG_BODY/)
 assert.equal((await f.execute(child,'bound-method')).isError,true)
 assert.equal((await f.execute(child,'unbound-method')).isError,true)
 const {agent:broken}=await f.ctx.agents.create({sessionId:SessionId('broken'),meta:{origin:'subagent',parentSession:SessionId('offline-parent'),delegationDepth:1},agentOptions:{provider:'local',model:'local'}})
 assert.equal((await f.execute(broken,'bound-method')).isError,true)
})
