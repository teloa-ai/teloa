import {applicationManagementToolNames} from '@teloa/contract'
import test,{type TestContext} from 'node:test'
import assert from 'node:assert/strict'
import {Context} from '@deepseek-ai/cordis'
import {AgentRegistry} from '@deepseek-ai/dsh-agent'
import {AgentLoop} from '@deepseek-ai/dsh-agent-loop'
import {LlmAdapter,LlmRuntime,createUserMessage,type GenerateOptions,type StreamChunk} from '@deepseek-ai/dsh-llm'
import {SessionId,SessionStore} from '@deepseek-ai/dsh-session'
import {SessionProjectionRegistry} from '@deepseek-ai/dsh-session-projection'
import {SystemPrompt} from '@deepseek-ai/dsh-system-prompt'
import {ToolRuntime,defineTool} from '@deepseek-ai/dsh-tools'
import {registerResourceManagementProjection} from '../src/conversation-resource-management.ts'
import {libraryToolNames} from '../src/library-tools.ts'
import {skillEditToolNames} from '../src/skill-edit-tools.ts'
import {pageCreateToolNames} from '../src/page-create-tools.ts'
import {capabilityDraftToolNames,customMcpToolNames} from '../src/capability-draft-tools.ts'
import {methodReuseToolNames} from '../src/method-reuse-tools.ts'
import {employeeToolNames} from '../src/employee-tools.ts'
import {employeeKnowledgeManagementToolNames} from '../src/employee-knowledge-tools.ts'
import {roleGrantManagementToolNames,connectorManagementToolNames} from '../src/capability-management-tools.ts'
import {industryPlanToolNames} from '../src/industry-plan-tools.ts'

class Adapter extends LlmAdapter{
 requests:GenerateOptions[]=[]
 override async resolveModel(provider:string,model:string){return {provider,id:model,name:model,inputModalities:['text'] as const}}
 async *stream(input:GenerateOptions){this.requests.push(input);yield* [{type:'block-start',index:0,blockType:'text'},{type:'text-delta',index:0,text:'工具目录已核对'},{type:'block-end',index:0,block:{type:'text',text:'工具目录已核对'}},{type:'finish',reason:{kind:'stop'}}] as StreamChunk[]}
}
async function fixture(t:TestContext,child=false,language?:'typescript'|'python'){
 const ctx=new Context();t.after(()=>ctx.fiber.dispose())
 for(const plugin of [LlmRuntime,SystemPrompt,SessionStore,SessionProjectionRegistry,AgentRegistry])await ctx.plugin(plugin)
 if(language)ctx.provide('ptcRuntime',{language,isolation:'fixture',resolve:(request:unknown)=>request,run:async()=>{throw Error('本用例只检查目录')}} as never)
 await ctx.plugin(ToolRuntime,{mode:language?'ptc':'native'})
 await ctx.plugin(AgentLoop,{agents:[]})
 const adapter=new Adapter();ctx.llm.registerAdapter(['fixture'],adapter)
 const {agent}=await ctx.agents.create({sessionId:SessionId('resource-management'),...(child?{meta:{origin:'subagent' as const,delegationDepth:1}}:{}),agentOptions:{provider:'fixture',model:'fixture'}})
 const names=[...employeeToolNames,...employeeKnowledgeManagementToolNames,...roleGrantManagementToolNames,...pageCreateToolNames,...capabilityDraftToolNames,...methodReuseToolNames,...skillEditToolNames,...connectorManagementToolNames,...applicationManagementToolNames,...customMcpToolNames,...libraryToolNames,...industryPlanToolNames,'teloa_mcp_connect'],ordinary=['teloa_employee_knowledge_read','teloa_work_status']
 for(const name of [...names,...ordinary])ctx.tools.register(defineTool({name,description:name,parameters:{},output:{schema:{type:'string'},render:(_args,value)=>[{type:'text',text:value}]},execute:async()=> 'fixture'}))
 ctx.systemPrompt.section({name:'tool:teloa_role_tools_get',order:0,text:'员工授权管理说明'})
 ctx.systemPrompt.context({name:'tool:teloa_role_tools_get:details',order:0,text:'员工授权管理上下文'})
 const state={role:false,task:false,requested:null as string|null,scope:'SOC',version:1,available:true}
 const ports={owner:'owner',conversation:async(sessionId:string)=>({ownerId:'owner',sessionId,status:'ready' as const}),readTaskPolicy:async()=>null,isRoleConversation:async()=>state.role,requestedRoleId:async()=>state.requested,isTaskConversation:async()=>state.task,binding:async()=>undefined,context:async(sessionId:string)=>({sessionId,scopeId:state.scope,roleId:null,version:state.version,locked:true}),scopes:async()=>state.available?[{scope:'SOC',title:'安全运营'}]:[]}
 const dispose=registerResourceManagementProjection(ctx,ports,names);t.after(dispose)
 const send=async()=>{agent.followup(createUserMessage({source:{kind:'user'},content:[{type:'text',text:'查看当前业务员工配置'}]}));await agent.whenIdle()}
 return {ctx,state,agent,adapter,send,names,ordinary}
}
test('真实模型工具面只在所选业务的平台会话提供员工与知识配置，员工保留只读工作工具',async t=>{
 for(const kind of ['owner','employee','task','orphan','general','revoked','child']){
  const f=await fixture(t,kind==='child')
  if(kind==='employee')f.state.role=true
  if(kind==='task')f.state.task=true
  if(kind==='orphan')f.state.requested='employee'
  if(kind==='general')f.state.scope='general'
  if(kind==='revoked')f.state.available=false
  await f.send();assert.equal(f.adapter.requests.length,1,kind)
  const names=f.adapter.requests[0]!.tools?.map(tool=>tool.name)??[]
  for(const name of f.names)assert.equal(names.includes(name),kind==='owner',kind+':'+name)
  for(const name of f.ordinary)assert.ok(names.includes(name),kind+':'+name)
 }
})

for(const language of ['typescript','python'] as const)test('所选业务管理投影同时收窄 '+language+' SDK与具名说明，保留员工只读能力',async t=>{
 const f=await fixture(t,false,language)
 const selected=await f.ctx.systemPrompt.assemble({agent:f.agent,scope:f.agent})
 assert.ok(selected.sections.find(row=>row.name==='tools:sdk')!.text.includes('teloa_role_tools_get'))
 f.state.scope='general'
 const general=await f.ctx.systemPrompt.assemble({agent:f.agent,scope:f.agent})
 const sdk=general.sections.find(row=>row.name==='tools:sdk')!.text
 for(const name of f.names)assert.ok(!sdk.includes(name),name)
 for(const name of f.ordinary)assert.ok(sdk.includes(name),name)
 assert.ok(!general.sections.some(row=>row.name==='tool:teloa_role_tools_get'))
 assert.ok(!general.contexts.some(row=>row.name==='tool:teloa_role_tools_get:details'))
 f.state.scope='SOC'
 f.ctx.on('system-prompt/assemble',async(_value,_context,next)=>{const result=await next();f.state.version++;return result},{prepend:true})
 await f.send();assert.equal(f.adapter.requests.length,0)
})
test('工具面随每次装配重新核对，发模型前范围修订变化阻止旧工具面外发',async t=>{
 const f=await fixture(t)
 await f.send();assert.equal(f.adapter.requests.length,1)
 f.state.role=true;await f.send();assert.equal(f.adapter.requests.length,2)
 assert.ok(f.adapter.requests[1]!.tools!.every(tool=>!f.names.includes(tool.name as never)))
 f.state.role=false
 f.ctx.on('system-prompt/assemble',async(_value,_context,next)=>{const result=await next();f.state.version++;return result},{prepend:true})
 await f.send();assert.equal(f.adapter.requests.length,2)
})
