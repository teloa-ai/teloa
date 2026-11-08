import test,{type TestContext} from 'node:test'
import assert from 'node:assert/strict'
import {createHash,randomUUID} from 'node:crypto'
import {Context} from '@deepseek-ai/cordis'
import {ToolRuntime} from '@deepseek-ai/dsh-tools'
import {SystemPrompt} from '@deepseek-ai/dsh-system-prompt'
import {LlmRuntime,ToolCallId,createUserMessage} from '@deepseek-ai/dsh-llm'
import {SessionStore,SessionId} from '@deepseek-ai/dsh-session'
import {AgentRegistry} from '@deepseek-ai/dsh-agent'
import {AgentLoop} from '@deepseek-ai/dsh-agent-loop'
import {SessionProjectionRegistry} from '@deepseek-ai/dsh-session-projection'
import type {DigitalRole,EmployeeKnowledgeContent,EmployeeKnowledgeRevision} from '@teloa/contract'
import type {EmployeeKnowledgeServicePort} from '../src/employee-knowledge.ts'
import {readRoleConversationIdentity} from '../src/role-conversation-context.ts'
import {registerEmployeeKnowledgeTools} from '../src/employee-knowledge-tools.ts'

const owner='local:knowledge-receipts',roleId='a0000000-0000-4000-8000-000000000001',resourceId='a0000000-0000-4000-8000-000000000002',knowledgeId='a0000000-0000-4000-8000-000000000003',headId='a0000000-0000-4000-8000-000000000004',requestId='a0000000-0000-4000-8000-000000000005'
const stamp='2026-10-29T00:00:00.000Z',largeMarkdown='知'.repeat(100*1024)
const role:DigitalRole={id:roleId,ownerId:owner,version:1,state:'active',kind:'employee',name:'值班员',scopes:['SOC'],duty:'核对资料',dataScope:'已授权资料',executionScope:'分析',skills:[],knowledge:[resourceId],createdAt:stamp,updatedAt:stamp}

async function fixture(t:TestContext,markdown:string){
 const ctx=new Context(),contentHash=createHash('sha256').update(markdown).digest('hex')
 t.after(()=>ctx.fiber.dispose())
 for(const plugin of [LlmRuntime,SystemPrompt,ToolRuntime,SessionStore,SessionProjectionRegistry,AgentRegistry])await ctx.plugin(plugin)
 await ctx.plugin(AgentLoop,{agents:[]})
 const {agent}=await ctx.agents.create({sessionId:SessionId('knowledge-receipts-'+randomUUID()),agentOptions:{provider:'test',model:'test'}})
 agent.session.append('turn/start',{turn:1})
 agent.session.append('user/message',createUserMessage({source:{kind:'user'},content:[{type:'text',text:'按我的要求编辑、恢复并核对员工知识资料。'}]}),{surfaceOp:'append'})
 const document:EmployeeKnowledgeContent={
  roleId,resourceId,documentId:'industry_source',knowledgeId,title:'值班手册',bodyVersion:2,contentHash,bytes:Buffer.byteLength(markdown),markdown,
  resource:{id:headId,ownerId:owner,version:1,status:'active',title:'值班手册',sourceId:'knowledge_'+knowledgeId,sourceVersion:contentHash,scopeIds:['SOC'],createdAt:stamp,updatedAt:stamp},
  origin:{resourceId,sourceId:'industry_source',sourceVersion:'b'.repeat(64)},editing:'employee-copy',indexState:'pending',
 }
 let changes=0
 const receipts=new Map<string,EmployeeKnowledgeRevision>([[requestId,{requestId,operation:'restore',forked:false,document}]])
 const saved=(operation:'revise'|'restore',input:unknown)=>{
  const receipt:EmployeeKnowledgeRevision={requestId:(input as {requestId:string}).requestId,operation,forked:operation==='revise',document}
  receipts.set(receipt.requestId,receipt)
  return receipt
 }
 // 仅替换数据库服务；注册、身份核验、参数与回执验证、输出渲染均运行真实组件。
 const service:EmployeeKnowledgeServicePort={
  list:async()=>[document],read:async()=>{if(state.changedDuringRead)state.bound=true;return document},versions:async()=>[],history:async()=>({roleId,resourceId,versions:[],nextCursor:null}),readArchive:async()=>{throw Error('No archive in this fixture')},
  revise:async(_actor,input,guard)=>{if(state.failCommit)state.version++;await guard?.();return saved('revise',input)},restore:async(_actor,input,guard)=>{if(state.failCommit)state.version++;await guard?.();return saved('restore',input)},
  status:async(_actor,input)=>receipts.get((input as {requestId:string}).requestId)??null,
 }
 const state={scope:'SOC',version:1,bound:false,requested:false,failCommit:false,changedDuringRead:false,serviceCalls:0},conversation=async(sessionId:string)=>({ownerId:owner,sessionId,status:'ready' as const})
 const roleConversation=(sessionId:string)=>readRoleConversationIdentity({owner,conversation:async id=>({...await conversation(id),id:'conversation'}),requestedRoleId:async()=>state.requested?roleId:null,links:async()=>state.bound?[{kind:'role',objectId:roleId,conversationId:'conversation',sessionId,scopeId:'SOC',active:true}]:[],role:async()=>role},sessionId)
 const ports={owner,conversation,readTaskPolicy:async()=>null,
  businessAuthorization:{owner,conversation,readTaskPolicy:async()=>null,isRoleConversation:async()=>state.bound,isTaskConversation:async()=>false,binding:async()=>undefined,context:async(sessionId:string)=>({sessionId,scopeId:state.scope,roleId:null,version:state.version,locked:true}),scopes:async()=>[{scope:'SOC',title:'安全运营'},{scope:'AppSec',title:'应用安全'}]},
  roleConversation,role:async()=>role,humanActor:async()=>({ownerId:owner,kind:'human' as const,scopeIds:['SOC','AppSec']}),service:async()=>{state.serviceCalls++;return service},changed:()=>{changes++}}
 registerEmployeeKnowledgeTools(ctx,ports)
 const call=(suffix:string,args:Record<string,unknown>)=>ctx.tools.execute({agent,name:'teloa_employee_knowledge_'+suffix,arguments:args,callId:ToolCallId(randomUUID()),signal:AbortSignal.timeout(5000)})
 const args=(suffix:string)=>suffix==='status'?{requestId}:{roleId,resourceId,expectedBodyVersion:1,expectedContentHash:'b'.repeat(64),...(suffix==='edit'?{markdown}:{restoreVersion:1})}
 return {ctx,agent,document,receipts,call,args,state,ports,changes:()=>changes}
}

type ToolResult=Awaited<ReturnType<Awaited<ReturnType<typeof fixture>>['call']>>
const output=(result:ToolResult)=>result.content.filter(item=>item.type==='text').map(item=>item.text).join('\n')
function envelope(result:ToolResult){
 assert.equal(result.isError,false,output(result).slice(0,1000))
 return JSON.parse(output(result))
}

for(const [suffix,operation,forked,changes] of [['status','restore',false,0],['edit','revise',true,1],['restore','restore',false,1]] as const){
 test(`真实工具 ${suffix} 的 300 KiB 正文仅省略模型输出，保留成功回执和变更通知`,async t=>{
  const f=await fixture(t,largeMarkdown),response=await f.call(suffix,f.args(suffix)),value=envelope(response)
  assert.equal(Object.hasOwn(value.result.document,'markdown'),false)
  assert.equal(value.markdownOmitted,true)
  assert.match(value.notice,/已授权.*检索/)
  assert.equal(value.schema,'teloa.employee-knowledge-result/v1')
  assert.equal(value.operation,suffix==='edit'?'revise':suffix)
  assert.equal(value.sourceSession,f.agent.session.id)
  assert.equal(value.result.operation,operation)
  assert.equal(value.result.forked,forked)
  assert.equal(value.result.document.bytes,307200)
  const {markdown:_markdown,...summary}=f.document
  assert.deepEqual(value.result.document,summary)
  assert.ok(Buffer.byteLength(output(response))<4096)
  assert.equal(f.changes(),changes)
  const saved=f.receipts.get(value.result.requestId)
  assert.ok(saved)
  assert.equal(saved.document.markdown,largeMarkdown,'工具投影不得修改服务保存的完整回执')
  if(suffix==='status')assert.equal(value.result.requestId,requestId)
  else{
   assert.equal(value.requestId,value.result.requestId)
   const checked=envelope(await f.call('status',{requestId:value.requestId}))
   assert.deepEqual(checked.result,value.result)
   assert.equal(checked.markdownOmitted,true)
   assert.equal(f.changes(),1,'查询写入回执不能再次通知变更')
  }
 })
}

for(const markdown of ['# 小文档\n\n现有正文。','x'.repeat(256*1024)]){
 test(`真实工具在 ${Buffer.byteLength(markdown)} 字节时保持完整回执与读取行为`,async t=>{
  const f=await fixture(t,markdown)
  for(const suffix of ['status','edit','restore']){
   const value=envelope(await f.call(suffix,f.args(suffix))),saved=f.receipts.get(value.result.requestId)
   assert.deepEqual(value,{schema:'teloa.employee-knowledge-result/v1',operation:suffix==='edit'?'revise':suffix,sourceSession:f.agent.session.id,...(suffix==='status'?{}:{requestId:saved!.requestId}),result:saved})
  }
  assert.deepEqual(envelope(await f.call('read',{roleId,resourceId})),{schema:'teloa.employee-knowledge-result/v1',operation:'read',sourceSession:f.agent.session.id,result:f.document})
  assert.equal(f.changes(),2)
 })
}

test('真实工具 read 仍拒绝 300 KiB 正文且不通知变更',async t=>{
 const f=await fixture(t,largeMarkdown),response=await f.call('read',{roleId,resourceId})
 assert.equal(response.isError,true)
 assert.match(output(response),/256 KiB/)
 assert.equal(output(response).includes(largeMarkdown),false)
 assert.equal(f.changes(),0)
})

test('员工真实关联只允许读自身绑定知识，编辑恢复在服务前拒绝，缺失关联不能借用本人权限',async t=>{
 const f=await fixture(t,'绑定的资料正文');f.state.bound=true;f.state.requested=true
 assert.equal(envelope(await f.call('read',{roleId,resourceId})).result.markdown,'绑定的资料正文')
 const reads=f.state.serviceCalls
 for(const suffix of ['edit','restore'])assert.equal((await f.call(suffix,f.args(suffix))).isError,true)
 assert.equal((await f.call('history',{roleId,resourceId})).isError,true)
 assert.equal((await f.call('read_archive',{roleId,resourceId,archiveId:f.document.knowledgeId!,version:2})).isError,true)
 assert.equal(f.state.serviceCalls,reads);assert.equal(f.changes(),0)
 assert.equal((await f.call('list',{roleId:randomUUID()})).isError,true)
 f.state.bound=false
 assert.equal((await f.call('read',{roleId,resourceId})).isError,true)
 assert.equal(f.state.serviceCalls,reads)
})

test('平台知识管理需要选择业务，另一个业务的员工和正文不能借本人全集读取',async t=>{
 const f=await fixture(t,'受限正文')
 for(const scope of ['general','AppSec']){
  f.state.scope=scope
  for(const suffix of ['read','edit','restore','history','read_archive'])assert.equal((await f.call(suffix,suffix==='read'||suffix==='history'?{roleId,resourceId}:suffix==='read_archive'?{roleId,resourceId,archiveId:f.document.knowledgeId!,version:2}:f.args(suffix))).isError,true)
 }
 assert.equal(f.state.serviceCalls,0);assert.equal(f.changes(),0)
})

test('原生审批及服务等待期间身份、业务修订变化拒绝旧编辑和迟到正文',async t=>{
 for(const mode of ['scope','employee','instruction']){
  const f=await fixture(t,'私密正文')
  f.ctx.on('tools/pre-execute',async()=>({kind:'ask',reason:'原生审批'}))
  f.ctx.provide('approval',{request:async()=>{
   if(mode==='scope'){f.state.scope='AppSec';f.state.version++}
   else if(mode==='employee')f.state.bound=true
   else{f.agent.session.append('turn/start',{turn:2});f.agent.session.append('user/message',createUserMessage({source:{kind:'user'},content:[{type:'text',text:'新的指令'}]}),{surfaceOp:'append'})}
   return 'allowed-once'
  }})
  assert.equal((await f.call('edit',f.args('edit'))).isError,true);assert.equal(f.state.serviceCalls,0);assert.equal(f.changes(),0)
 }
 const f=await fixture(t,'迟到的私密正文');f.state.changedDuringRead=true
 const response=await f.call('read',{roleId,resourceId});assert.equal(response.isError,true);assert.ok(!output(response).includes('迟到的私密正文'))
})

test('写服务调用提交检查时业务修订已变化，不产生成功回执或变更通知',async t=>{
 const f=await fixture(t,'尚未提交正文');f.state.failCommit=true
 for(const suffix of ['edit','restore'])assert.equal((await f.call(suffix,f.args(suffix))).isError,true)
 assert.equal(f.receipts.size,1);assert.equal(f.changes(),0)
})
