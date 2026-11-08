import test,{before,after,type TestContext} from 'node:test'
import assert from 'node:assert/strict'
import {randomUUID} from 'node:crypto'
import {Context} from '@deepseek-ai/cordis'
import {AgentRegistry} from '@deepseek-ai/dsh-agent'
import {AgentLoop} from '@deepseek-ai/dsh-agent-loop'
import {LlmRuntime,ToolCallId,createUserMessage} from '@deepseek-ai/dsh-llm'
import {SessionStore,SessionId} from '@deepseek-ai/dsh-session'
import {SessionProjectionRegistry} from '@deepseek-ai/dsh-session-projection'
import {SystemPrompt} from '@deepseek-ai/dsh-system-prompt'
import {ToolRuntime} from '@deepseek-ai/dsh-tools'
import {PostgreSqlContainer,type StartedPostgreSqlContainer} from '@testcontainers/postgresql'
import {Pool,stopTestContainer} from '../../backend/tests/postgres-test-lifecycle.ts'
import {useLocalContainerRuntime} from '../../backend/tests/testcontainers-env.ts'
import {testRoleResponsibility} from './role-test-fixture.ts'
import {RoleService,initializeRoles} from '../../backend/src/work/roles.ts'
import {PlanService,initializePlans} from '../../backend/src/work/plans.ts'
import {PageCreateDraftService,initializePageCreateDrafts,type PageCreateManagement} from '../../backend/src/work/page-create-drafts.ts'
import {PageCreatePreviewService} from '../../backend/src/work/page-create-preview.ts'
import {registerPageCreateTools} from '../src/page-create-tools.ts'
import {createCapabilityDraftApplication,registerCapabilityDraftTools} from '../src/capability-draft-tools.ts'
import {createRoleHandler} from '../src/roles.ts'
import {businessManagementFixture} from './business-management-fixture.ts'
import {businessMethodPlanDraftExample,configurePlanDraftExample} from '../src/plan-draft-guide.ts'

let pool:Pool,container:StartedPostgreSqlContainer
const identity={id:randomUUID,now:()=>new Date().toISOString()}
before(async()=>{useLocalContainerRuntime();container=await new PostgreSqlContainer('postgres:17-alpine').start();pool=new Pool({connectionString:container.getConnectionUri()});await initializeRoles(pool);await initializePlans(pool);await initializePageCreateDrafts(pool)},{timeout:120000})
after(async()=>{await pool?.end();await stopTestContainer(container)})
const fields=(scopes=['SOC'])=>({name:'业务内新员工',kind:'employee',scopes,duty:'核对固定资料',dataScope:'当前业务资料',executionScope:'只读',skills:[],knowledge:[],responsibility:testRoleResponsibility})

async function fixture(t:TestContext){
 const owner=randomUUID(),drafts=new PageCreateDraftService(pool,identity),preview=new PageCreatePreviewService(pool,identity,drafts),roles=new RoleService(pool,identity)
 const state={scope:'SOC',version:1,employee:false,requested:null as string|null,task:false,available:true,changeBeforeExecute:false,changeOnCommit:false,committingRole:false}
 const authorization=businessManagementFixture(owner,{isRoleConversation:async()=>state.employee,requestedRoleId:async()=>state.requested,isTaskConversation:async()=>state.task,context:async sessionId=>({sessionId,scopeId:state.scope,roleId:null,version:state.version,locked:true}),scopes:async()=>state.available?[{scope:'SOC',title:'安全运营'},{scope:'AppSec',title:'应用安全'}]:[]})
 const handler=createRoleHandler(owner,async check=>new RoleService(pool,identity,undefined,undefined,async role=>{
  if(role){state.committingRole=true;if(state.changeOnCommit)state.version++}
  await check?.(role)
 }))
 const unused=async()=>{throw Error('员工草案不得触达其他实体写口')}
 const application=createCapabilityDraftApplication({owner,scopeIds:async()=>['SOC','AppSec'],services:async()=>({drafts,preview}),roleHandler:(endpoint,payload,_signal,check)=>handler(endpoint,payload,check),marketContentHandler:unused,skillInstallationsHandler:unused,skillAvailabilityHandler:unused,businessSpaceHandler:unused,industryLoadsHandler:unused,industryMcpConnectionHandler:unused,industryDataSourceHandler:unused,marketPluginInstallationHandler:unused})
 const ctx=new Context();t.after(()=>ctx.fiber.dispose())
 for(const plugin of [LlmRuntime,SystemPrompt,ToolRuntime,SessionStore,SessionProjectionRegistry,AgentRegistry])await ctx.plugin(plugin)
 await ctx.plugin(AgentLoop,{agents:[]})
 const {agent}=await ctx.agents.create({sessionId:SessionId(randomUUID()),agentOptions:{provider:'fixture',model:'fixture'}})
 agent.session.append('turn/start',{turn:1});agent.session.append('user/message',createUserMessage({source:{kind:'user',rpcId:randomUUID()},content:[{type:'text',text:'保存并应用本业务的员工草案'}]}),{surfaceOp:'append'})
 // 模拟原生审核等待后业务选择改变；登记在本工具预核验之后的审核链。
 ctx.on('tools/pre-execute',async(_exec,next)=>{if(state.changeBeforeExecute){state.scope='AppSec';state.version++}return next()})
 const actor=(management:PageCreateManagement)=>({ownerId:owner,scopeIds:[management.scope],management})
 registerPageCreateTools(ctx,{...authorization,businessAuthorization:authorization,skillCreator:null,directory:async()=>({}),draftDirectory:(input,signal,management)=>{assert.ok(management);return drafts.directory(actor(management),input,signal)},preview:application.preview,draft:(input,management,signal)=>drafts.draft(actor(management),input,signal)})
 t.after(registerCapabilityDraftTools(ctx,{...authorization,businessAuthorization:authorization,...application}))
 const call=(name:string,args:Record<string,unknown>,callId=randomUUID())=>ctx.tools.execute({agent,name,arguments:args,callId:ToolCallId(callId),signal:AbortSignal.timeout(10000)})
 const create=async(scopes=['SOC'])=>{
  const result=await call('teloa_create_draft',{entity:'role',body:JSON.stringify(fields(scopes))});assert.equal(result.isError,false,JSON.stringify(result))
  return JSON.parse(result.value as string) as Awaited<ReturnType<PageCreateDraftService['draft']>>
 }
 return {owner,state,call,create,roles,drafts,preview,application,actor,authorization}
}

test('真实工具到PG员工应用仅使用固定业务，重试复用原员工与原草案',async t=>{
 const f=await fixture(t),saved=await f.create(),input={draftId:saved.id,expectedBodyHash:saved.bodyHash}
 const result=await f.call('teloa_create_apply',input);assert.equal(result.isError,false,JSON.stringify(result));assert.equal(f.state.committingRole,true)
 assert.equal((await f.roles.list(f.owner,{})).length,1)
 assert.deepEqual((await f.roles.list(f.owner,{}))[0]!.scopes,['SOC'])
 assert.equal((await f.call('teloa_create_apply',input)).isError,false)
 assert.equal((await f.roles.list(f.owner,{})).length,1)
 f.state.scope='AppSec'
 for(const name of ['teloa_create_preview','teloa_create_apply'])assert.equal((await f.call(name,name.endsWith('_apply')?input:{draftId:saved.id})).isError,true,name)
 assert.deepEqual(JSON.parse((await f.call('teloa_create_drafts',{entity:'role'})).value as string).drafts,[])
})

test('员工、预约员工、任务、通用或撤权会话不能创建或应用，跨域和共用员工正文也拒绝',async t=>{
 const f=await fixture(t),saved=await f.create(),input={draftId:saved.id,expectedBodyHash:saved.bodyHash}
 for(const mode of ['employee','requested','task','general','revoked']){
  f.state.employee=mode==='employee';f.state.requested=mode==='requested'?'employee':null;f.state.task=mode==='task';f.state.scope=mode==='general'?'general':'SOC';f.state.available=mode!=='revoked'
  for(const [name,args] of [['teloa_create_apply',input],['teloa_create_draft',{entity:'role',body:JSON.stringify(fields())}]] as const)assert.equal((await f.call(name,args)).isError,true,mode+name)
 }
 f.state.available=true
 for(const scopes of [['AppSec'],['SOC','AppSec']])assert.equal((await f.call('teloa_create_draft',{entity:'role',body:JSON.stringify(fields(scopes))})).isError,true)
 assert.equal((await f.roles.list(f.owner,{})).length,0)
})

test('审核期间切换到另一个有效业务不能重绑定旧参数，也不能回读原草案',async t=>{
 const f=await fixture(t),saved=await f.create();f.state.changeBeforeExecute=true
 const result=await f.call('teloa_create_apply',{draftId:saved.id,expectedBodyHash:saved.bodyHash})
 assert.equal(result.isError,true);assert.match(JSON.stringify(result.content),/业务范围/)
 assert.equal(f.state.committingRole,false);assert.equal((await f.roles.list(f.owner,{})).length,0)
})

test('员工已写入真实事务后授权版本改变会同时保留原稿并回滚员工，恢复后可安全重试',async t=>{
 const f=await fixture(t),saved=await f.create(),input={draftId:saved.id,expectedBodyHash:saved.bodyHash};f.state.changeOnCommit=true
 assert.equal((await f.call('teloa_create_apply',input)).isError,true)
 assert.equal(f.state.committingRole,true);assert.equal((await f.roles.list(f.owner,{})).length,0)
 assert.equal((await f.drafts.read({ownerId:f.owner,scopeIds:['SOC']},{draftId:saved.id})).status,'draft')
 f.state.changeOnCommit=false
 assert.equal((await f.call('teloa_create_apply',input)).isError,false)
 assert.equal((await f.roles.list(f.owner,{})).length,1)
})

test('新计划及现有计划配置草案按真实计划业务核对，跨业务目标与未知计划不猜归属',async t=>{
 const f=await fixture(t),management={scope:'SOC',assertCurrent:async()=>{}},actor=f.actor(management),plans=new PlanService(pool,identity)
 assert.ok('definition'in businessMethodPlanDraftExample)
 const body=businessMethodPlanDraftExample,definition=body.definition
 assert.ok(!('executor'in definition))
 const localRole=await f.roles.create(f.owner,{requestId:randomUUID(),fields:fields()}),otherRole=await f.roles.create(f.owner,{requestId:randomUUID(),fields:fields(['AppSec'])})
 const plan=await plans.create(f.owner,{requestId:randomUUID(),fields:{...definition,roleId:localRole.id},source:{kind:'manual'}}),other=await plans.create(f.owner,{requestId:randomUUID(),fields:{...definition,roleId:otherRole.id,scope:'AppSec'},source:{kind:'manual'}})
 for(const target of [other.id,randomUUID()])await assert.rejects(()=>f.drafts.draft(actor,{entity:'plan',requestId:randomUUID(),body:{...configurePlanDraftExample,planId:target}}),{code:'teloa/forbidden'})
 await assert.rejects(()=>f.drafts.draft(actor,{entity:'plan',requestId:randomUUID(),body:{...body,definition:{...definition,scope:'AppSec'}}}),{code:'teloa/forbidden'})
 const saved=await f.drafts.draft(actor,{entity:'plan',requestId:randomUUID(),body:{...configurePlanDraftExample,planId:plan.id}})
 assert.equal((await f.preview.preview(actor,{draftId:saved.id})).next.endpoint,'plans/configure-work-confirmed')
 const next=await f.drafts.draft(actor,{entity:'plan',requestId:randomUUID(),body})
 assert.equal((await f.preview.preview(actor,{draftId:next.id})).next.endpoint,'plans/create-confirmed')
})
