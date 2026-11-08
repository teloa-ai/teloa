import test,{type TestContext} from 'node:test'
import assert from 'node:assert/strict'
import {Context} from '@deepseek-ai/cordis'
import {AgentRegistry} from '@deepseek-ai/dsh-agent'
import {AgentLoop} from '@deepseek-ai/dsh-agent-loop'
import {LlmAdapter,LlmRuntime,ToolCallId,createUserMessage,type GenerateOptions,type StreamChunk} from '@deepseek-ai/dsh-llm'
import {SessionId,SessionStore} from '@deepseek-ai/dsh-session'
import {SessionProjectionRegistry} from '@deepseek-ai/dsh-session-projection'
import {SystemPrompt} from '@deepseek-ai/dsh-system-prompt'
import {ToolRuntime,defineTool} from '@deepseek-ai/dsh-tools'
import {applicationCallToolName,projectKnowledgeToolNames} from '@teloa/contract'
import {registerPlatformConfigurationGuard} from '../src/platform-configuration-guard.ts'
import {platformConfigurationToolNames} from '../src/platform-configuration-tools.ts'
import {registerTaskToolGuard} from '../src/task-tool-guard.ts'
import {businessRecordToolNames} from '../src/business-record-tools.ts'
import {businessResultToolNames} from '../src/business-result-tools.ts'
import {businessChangeSetToolNames} from '../src/business-change-set-tools.ts'
import {restrictRunTools} from '../src/task-run-dsh.ts'
import {nativePtcRuntime} from './fixtures/native-ptc-runtime.ts'
import ProjectWorkingDirectory from '../src/native-working-directory-guard.ts'

class Adapter extends LlmAdapter{
 requests:GenerateOptions[]=[]
 override async resolveModel(provider:string,model:string){return {provider,id:model,name:model,inputModalities:['text'] as const}}
 async *stream(input:GenerateOptions){this.requests.push(input);yield* [{type:'block-start',index:0,blockType:'text'},{type:'text-delta',index:0,text:'合成答复'},{type:'block-end',index:0,block:{type:'text',text:'合成答复'}},{type:'finish',reason:{kind:'stop'}}] as StreamChunk[]}
}
const workTools=[...businessRecordToolNames,...businessResultToolNames,...businessChangeSetToolNames,...projectKnowledgeToolNames,applicationCallToolName,'teloa_employee_knowledge_read','teloa_knowledge_search']
async function fixture(t:TestContext,child=false,language?:'typescript'|'python'){
 const ctx=new Context();t.after(()=>ctx.fiber.dispose())
 for(const plugin of [LlmRuntime,SystemPrompt,SessionStore,SessionProjectionRegistry,AgentRegistry])await ctx.plugin(plugin)
 if(language)ctx.provide('ptcRuntime',{language,isolation:'fixture',resolve:(request:unknown)=>request,run:async()=>{throw Error('本用例只检查模型目录')}} as never)
 await ctx.plugin(ToolRuntime,{mode:language?'ptc':'native'})
 await ctx.plugin(AgentLoop,{agents:[]})
 const adapter=new Adapter();ctx.llm.registerAdapter(['fixture'],adapter)
 const {agent}=await ctx.agents.create({sessionId:SessionId('configuration-guard'),...(child?{meta:{origin:'subagent' as const,delegationDepth:1}}:{}),agentOptions:{provider:'fixture',model:'fixture'}})
 const state={owner:'owner',ready:true,employee:false,task:false,selected:false,requested:null as string|null,policy:false,bodyChangesIdentity:false},calls:string[]=[]
 const readTaskPolicy=async()=>state.policy?{allowedTools:[...platformConfigurationToolNames,...workTools]}:null
 for(const name of [...platformConfigurationToolNames,...workTools])ctx.tools.register(defineTool({name,description:name,parameters:{},output:{schema:{type:'string'},render:(_args,value)=>[{type:'text',text:value}]},execute:async()=>{calls.push(name);if(state.bodyChangesIdentity)state.employee=true;return '平台配置的私有结果'}}))
 for(const name of ['teloa_skill_edit','teloa_create_apply',workTools[0]!]){
  ctx.systemPrompt.section({name:'tool:'+name,order:0,text:'GUIDANCE_'+name})
  ctx.systemPrompt.context({name:'tool:'+name+':details',order:0,text:'CONTEXT_'+name})
 }
 const ports={owner:'owner',conversation:async(sessionId:string)=>({ownerId:state.owner,sessionId,status:state.ready?'ready' as const:'pending' as const}),readTaskPolicy,isRoleConversation:async()=>state.employee,isTaskConversation:async()=>state.task,requestedRoleId:async()=>state.requested,employeeSelected:async()=>state.selected}
 const dispose=registerPlatformConfigurationGuard(ctx,ports)
 t.after(dispose)
 registerTaskToolGuard(ctx,readTaskPolicy)
 let seq=0
 const call=(name:string)=>ctx.tools.execute({agent,name,arguments:{},callId:ToolCallId('configuration-'+ ++seq),signal:AbortSignal.timeout(5000)})
 const send=async()=>{agent.followup(createUserMessage({source:{kind:'user'},content:[{type:'text',text:'核对当前能力'}]}));await agent.whenIdle()}
 return {ctx,agent,state,calls,call,send,adapter,dispose,ports}
}

test('登记的所有平台配置入口拒绝员工、孤立预约、任务、误授权任务、子级及当前@员工',async t=>{
 for(const mode of ['employee','requested','task','policy','child','mention','other-owner','pending']){
  const f=await fixture(t,mode==='child')
  if(mode==='employee')f.state.employee=true
  if(mode==='requested')f.state.requested='employee'
  if(mode==='task')f.state.task=true
  if(mode==='policy')f.state.policy=true
  if(mode==='mention')f.state.selected=true
  if(mode==='other-owner')f.state.owner='other'
  if(mode==='pending')f.state.ready=false
  for(const name of platformConfigurationToolNames)assert.equal((await f.call(name)).isError,true,mode+':'+name)
  assert.equal(f.calls.length,0,mode)
 }
})

test('身份闸不替代本人工具自身的范围规则，业务工作、成果与绑定资料不在配置清单中',async t=>{
 const f=await fixture(t)
 for(const name of platformConfigurationToolNames)assert.equal((await f.call(name)).isError,false,name)
 f.state.employee=true;f.state.policy=true
 for(const name of workTools){assert.ok(!platformConfigurationToolNames.includes(name));assert.equal((await f.call(name)).isError,false,name)}
})

test('正式模型只收到当前主体可见的配置工具面，授权后变成员工时发送前拒绝旧工具面',async t=>{
 const f=await fixture(t);await f.send()
 assert.equal(f.adapter.requests.length,1)
 for(const name of platformConfigurationToolNames)assert.ok(f.adapter.requests[0]!.tools?.some(tool=>tool.name===name),name)
 f.state.employee=true;await f.send();assert.equal(f.adapter.requests.length,2)
 const names=f.adapter.requests[1]!.tools?.map(tool=>tool.name)??[]
 assert.ok(names.every(name=>!platformConfigurationToolNames.includes(name)))
 for(const name of workTools)assert.ok(names.includes(name),name)
 const assembled=await f.ctx.systemPrompt.assemble({agent:f.agent,scope:f.agent})
 assert.ok(!assembled.sections.some(row=>row.name==='tool:teloa_skill_edit'))
 assert.ok(!assembled.contexts.some(row=>row.name==='tool:teloa_skill_edit:details'))
 assert.ok(assembled.sections.some(row=>row.name==='tool:'+workTools[0]))
 f.state.employee=false
 f.ctx.on('system-prompt/assemble',async(_value,_context,next)=>{const value=await next();f.state.selected=true;return value},{prepend:true})
 await f.send();assert.equal(f.adapter.requests.length,2)
})

for(const language of ['typescript','python'] as const)for(const reversed of [false,true])test('PTC '+language+' 与任务过滤交集不重引入配置工具，注册倒序='+reversed,async t=>{
 const f=await fixture(t,false,language);f.state.employee=true
 if(reversed)f.dispose()
 t.after(restrictRunTools(f.agent,['teloa_skill_edit',workTools[0]!],{group:false,digest:false}))
 if(reversed)t.after(registerPlatformConfigurationGuard(f.ctx,f.ports))
 const assembly=await f.ctx.systemPrompt.assemble({agent:f.agent,scope:f.agent})
 assert.deepEqual(assembly.tools.map(tool=>tool.name),['run_code'])
 const sdk=assembly.sections.find(row=>row.name==='tools:sdk')!.text
 assert.ok(sdk.includes(workTools[0]!))
 for(const name of platformConfigurationToolNames)assert.ok(!sdk.includes(name),name)
 assert.ok(!sdk.includes('teloa_business_result_record'),'未授权的业务工具也不能被配置投影重新加回')
 assert.ok(!assembly.sections.some(row=>row.name==='tool:teloa_skill_edit'))
 await f.send();assert.equal(f.adapter.requests.length,1)
})

test('PTC 的旧授权在发送前复核，移除原生工具schema不能跳过SDK检查',async t=>{
 const f=await fixture(t,false,'typescript');await f.send();assert.equal(f.adapter.requests.length,1)
 f.ctx.on('system-prompt/assemble',async(_value,_context,next)=>{const value=await next();f.state.employee=true;return value},{prepend:true})
 await f.send();assert.equal(f.adapter.requests.length,1)
})

for(const [language,persistent] of [['node',false],['node',true],['python',false]] as const)test('真实 '+language+' run_code 内层配置调用被拒，正常业务工具仍可通过；内存模式='+persistent,{timeout:30000},async t=>{
 const {ctx,root}=await nativePtcRuntime(t,language,persistent);let employee=false,bodies=0,work=0
 for(const plugin of [LlmRuntime,SystemPrompt,AgentRegistry])await ctx.plugin(plugin)
 await ctx.plugin(ProjectWorkingDirectory,{defaultDirectory:root})
 await ctx.plugin(ToolRuntime,{mode:'ptc'});await ctx.plugin(AgentLoop,{agents:[]})
 const {agent}=await ctx.agents.create({sessionId:SessionId('actual-ptc'),meta:{cwd:root},agentOptions:{provider:'fixture',model:'fixture'}})
 for(const name of ['teloa_skill_edit','fixture_business_read'])ctx.tools.register(defineTool({name,description:name,parameters:{},output:{schema:{type:'integer'},render:(_args,value)=>[{type:'text',text:String(value)}]},execute:async()=>name==='teloa_skill_edit'?++bodies:++work}))
 t.after(registerPlatformConfigurationGuard(ctx,{owner:'owner',conversation:async sessionId=>({ownerId:'owner',sessionId,status:'ready'}),readTaskPolicy:async()=>null,isRoleConversation:async()=>employee,isTaskConversation:async()=>false,employeeSelected:async()=>false}))
 const run=(name:string)=>ctx.tools.execute({agent,name:'run_code',arguments:{description:'真实脚本权限验证',code:language==='python'?`print(await tools.${name}({}))`:`console.log(await tools.${name}({}))`},callId:ToolCallId('real-'+name+'-'+employee),signal:AbortSignal.timeout(10000)})
 const first=await run('teloa_skill_edit');assert.notEqual(first.isError,true,JSON.stringify(first))
 employee=true;assert.equal((await run('teloa_skill_edit')).isError,true);assert.equal(bodies,1)
 const result=await run('fixture_business_read');assert.notEqual(result.isError,true,JSON.stringify(result));assert.equal(work,1)
 const assembly=await ctx.systemPrompt.assemble({agent,scope:agent}),sdk=assembly.sections.find(row=>row.name==='tools:sdk')!.text
 assert.ok(!sdk.includes('teloa_skill_edit'));assert.ok(sdk.includes('fixture_business_read'))
})

test('无法核对来源的SDK改写不会被过滤器替换为更宽的目录',async t=>{
 const f=await fixture(t,false,'typescript');f.state.employee=true
 f.ctx.on('system-prompt/assemble',async(_value,_context,next)=>{const result=await next();return {...result,sections:result.sections.map(section=>section.name==='tools:sdk'?{...section,text:'未核验的第三方SDK'}:section)}})
 await f.send();assert.equal(f.adapter.requests.length,0)
})

test('原生审批及pre-execute之后改变身份均不得进入工具体，迟到私有结果不返回模型',async t=>{
 const approved=await fixture(t)
 approved.ctx.on('tools/pre-execute',async()=>({kind:'ask',reason:'等待原生审批'}))
 approved.ctx.provide('approval',{request:async()=>{approved.state.employee=true;return 'allowed-once'}})
 assert.equal((await approved.call('teloa_mcp_save')).isError,true);assert.equal(approved.calls.length,0)
 const changed=await fixture(t)
 changed.ctx.on('tools/pre-execute',async(_exec,next)=>{const result=await next();changed.state.task=true;return result})
 assert.equal((await changed.call('teloa_skill_edit')).isError,true);assert.equal(changed.calls.length,0)
 const late=await fixture(t);late.state.bodyChangesIdentity=true
 const result=await late.call('teloa_connector_instances_list');assert.equal(result.isError,true);assert.ok(!JSON.stringify(result).includes('平台配置的私有结果'))
})

test('编排中的嵌套真实工具调用仍受全局身份闸约束，缺Agent不能借用平台身份',async t=>{
 const f=await fixture(t);f.state.employee=true
 f.ctx.tools.register(defineTool({name:'nested_fixture',description:'合成编排',parameters:{},output:{schema:{type:'string'},render:(_args,value)=>[{type:'text',text:value}]},execute:async()=>JSON.stringify(await f.call('teloa_create_apply'))}))
 const result=await f.call('nested_fixture');assert.equal(result.isError,false)
 const inner=JSON.parse(result.content.filter(row=>row.type==='text').map(row=>row.text).join('\n'));assert.equal(inner.isError,true);assert.equal(f.calls.length,0)
 const missing=await f.ctx.tools.execute({name:'teloa_create_apply',arguments:{},callId:ToolCallId('missing-agent'),signal:AbortSignal.timeout(5000)})
 assert.equal(missing.isError,true);assert.equal(f.calls.length,0)
})
