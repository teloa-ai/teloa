import test,{after,before} from 'node:test'
import assert from 'node:assert/strict'
import {randomUUID} from 'node:crypto'
import {mkdtemp,rm,writeFile} from 'node:fs/promises'
import {tmpdir} from 'node:os'
import {join} from 'node:path'
import {Context} from '@deepseek-ai/cordis'
import {ToolRuntime} from '@deepseek-ai/dsh-tools'
import {SystemPrompt} from '@deepseek-ai/dsh-system-prompt'
import {LlmRuntime,ToolCallId,createUserMessage} from '@deepseek-ai/dsh-llm'
import {SessionStore,SessionId} from '@deepseek-ai/dsh-session'
import {AgentRegistry} from '@deepseek-ai/dsh-agent'
import {AgentLoop} from '@deepseek-ai/dsh-agent-loop'
import {SessionProjectionRegistry} from '@deepseek-ai/dsh-session-projection'
import {PostgreSqlContainer,type StartedPostgreSqlContainer} from '@testcontainers/postgresql'
import {openResourceDatabase,initializeTeloaDatabase,BusinessSpaceService,BusinessScopeService,ConversationWorkService,RoleService,PlanService,TaskRunService,ConversationService,FileConversationRepository} from '@teloa/backend'
import {testRoleResponsibility} from './role-test-fixture.ts'
import {createPlanHandler} from '../src/plans.ts'
import {registerPlanTools} from '../src/plan-tools.ts'
import {businessManagementFixture} from './business-management-fixture.ts'
import {useLocalContainerRuntime} from '../../backend/tests/testcontainers-env.ts'

let container:StartedPostgreSqlContainer,pool:TaskRunService['pool'],temporary:string
before(async()=>{
 useLocalContainerRuntime()
 container=await new PostgreSqlContainer('postgres@sha256:18cfe3ef5e6815560c98237d6216d1e5119702fb0f3894c8785dd58b8bbe5d73').withDatabase('teloa').start()
 temporary=await mkdtemp(join(tmpdir(),'teloa-plan-tools-'));const config=join(temporary,'database.json')
 await writeFile(config,JSON.stringify({connectionString:container.getConnectionUri()}),{mode:0o600})
 pool=(await openResourceDatabase(config,{id:randomUUID,now:()=>new Date().toISOString()})).pool
 await initializeTeloaDatabase(pool)
},{timeout:180_000})
after(async()=>{await pool?.end();await container?.stop();if(temporary)await rm(temporary,{recursive:true,force:true})})

test('真实 PostgreSQL 目录与计划写入保持本人、幂等回执、默认暂停和版本冲突',{timeout:30000},async t=>{
 const owner=randomUUID(),now='2026-09-12T00:00:00.000Z',identity={id:randomUUID,now:()=>now}
 const roles=new RoleService(pool,identity),role=await roles.create(owner,{requestId:randomUUID(),fields:{name:'SOC 核对岗',kind:'employee',scopes:['SOC'],duty:'核对告警',dataScope:'已授权安全资料',executionScope:'只读核对',skills:[],knowledge:[],responsibility:testRoleResponsibility,runtimeConfig:{agentPresetId:'security-analyst'}}})
 await pool.query("update teloa_roles set state='active' where id=$1",[role.id])
 const ctx=new Context();t.after(()=>ctx.fiber.dispose())
 await ctx.plugin(LlmRuntime);await ctx.plugin(SystemPrompt);await ctx.plugin(ToolRuntime);await ctx.plugin(SessionStore);await ctx.plugin(SessionProjectionRegistry);await ctx.plugin(AgentRegistry);await ctx.plugin(AgentLoop,{agents:[]})
 const {agent}=await ctx.agents.create({sessionId:SessionId('plan-tools-pg'),agentOptions:{provider:'test',model:'test'}})
 const conversations=new ConversationService(new FileConversationRepository(join(temporary,'conversations.json')),{create:async()=>{throw Error('本用例只使用已创建的原生会话')},inspect:async sessionId=>{await ctx.sessions.get(SessionId(sessionId))}},identity)
 await conversations.adopt(owner,{sessionId:agent.session.id,requestId:randomUUID(),title:'计划来源会话'})
 const space=await new BusinessSpaceService(pool,identity).ensurePersonal(owner),scopeService=new BusinessScopeService(pool)
 await BusinessScopeService.ensure(pool,owner,{scope:'AppSec',title:'应用安全',kind:'builtin',spaceId:space.id})
 const inspect=async(actor:string,sessionId:string)=>({...await conversations.bySession(actor,sessionId),submitted:false})
 const work=new ConversationWorkService(pool,identity.now,inspect)
 const selection={sessionId:agent.session.id,roleId:null}
 let context=await work.setContext(owner,{...selection,requestId:randomUUID(),scopeId:'SOC',expectedVersion:0})
 agent.session.append('turn/start',{turn:0})
 agent.session.append('user/message',createUserMessage({source:{kind:'user',rpcId:'plan-command'},content:[{type:'text',text:'请配置 SOC 告警核对计划'}]}),{surfaceOp:'append'})
 const conversation=(sessionId:string)=>conversations.bySession(owner,sessionId)
 let allowedInTransaction=true
 const authorization=businessManagementFixture(owner,{conversation,context:sessionId=>work.context(owner,{sessionId}),scopes:()=>scopeService.authorizationLabels(owner)})
 authorization.inTransaction=async value=>{
  const db=value as Parameters<ConversationWorkService['contextInTransaction']>[0]
  return {...authorization,context:sessionId=>work.contextInTransaction(db,owner,{sessionId}),scopes:()=>allowedInTransaction?new BusinessScopeService(db).authorizationLabels(owner,true):Promise.resolve([])}
 }
 const plans=new PlanService(pool,identity,undefined,undefined,(actor,sessionId)=>conversations.bySession(actor,sessionId))
 const planHandler=createPlanHandler(owner,async management=>({
  list:(actor,input)=>plans.list(actor,input,management?.scope),get:(actor,input)=>plans.get(actor,input,management?.scope),
  create:(actor,input)=>plans.create(actor,input,management),change:(actor,input)=>plans.change(actor,input,management),
 }))
 const calls=registerPlanTools(ctx,{owner,conversation,readTaskPolicy:async()=>null,authorization,planHandler:(endpoint,payload,management)=>planHandler(endpoint,payload,undefined,management),scheduleHandler:async()=>{throw Error('本用例不读取历史')},roles,now:()=>now,timezone:()=> 'Asia/Singapore'})
 t.after(calls)
 const call=(name:string,args:Record<string,unknown>,callId:string)=>ctx.tools.execute({agent,name,arguments:args,callId:ToolCallId(callId),signal:AbortSignal.timeout(5000)})
 const parse=(result:Awaited<ReturnType<typeof call>>)=>JSON.parse(result.content.filter(item=>item.type==='text').map(item=>item.text).join('\n'))
 const directory=parse(await call('teloa_plans_directory',{},'directory'))
 assert.deepEqual(directory.roles,[{id:role.id,version:1,name:'SOC 核对岗',scopes:['SOC']}])
 const input={title:'每日告警核对',goal:'核对新增告警。',scope:'SOC',dataScope:'已授权安全资料。',delivery:'变化与待核对项。',notificationPolicy:'attention',roleId:role.id,expectedRoleVersion:1,cadence:'daily',weekday:1,time:'09:30',timezone:'Asia/Singapore'}
 const first=parse(await call('teloa_plans_create',input,'same-create')),replayed=parse(await call('teloa_plans_create',input,'same-create'))
 assert.equal(first.requestId,replayed.requestId);assert.equal(first.plan.id,replayed.plan.id);assert.equal(first.plan.state,'paused')
 assert.deepEqual(first.plan.source,{kind:'manual',sessionId:agent.session.id})
 const conflictingCreate=await call('teloa_plans_create',{...input,title:'另一项计划'},'same-create')
 assert.equal(conflictingCreate.isError,true);assert.ok(JSON.stringify(conflictingCreate).includes('同一请求不能创建不同的持续计划'))
 assert.equal((await pool.query('select count(*)::int count from teloa_plans where owner_id=$1',[owner])).rows[0].count,1)
 const active=await plans.change(owner,{planId:first.plan.id,requestId:randomUUID(),expectedVersion:1,action:'enable'})
 const paused=parse(await call('teloa_plans_change',{planId:active.id,expectedVersion:active.version,action:'pause'},'same-change'))
 const pauseReplay=parse(await call('teloa_plans_change',{planId:active.id,expectedVersion:active.version,action:'pause'},'same-change'))
 assert.equal(paused.requestId,pauseReplay.requestId);assert.equal(paused.plan.version,3);assert.equal(pauseReplay.plan.version,3)
 const conflictingReplay=await call('teloa_plans_change',{planId:active.id,expectedVersion:3,action:'pause'},'same-change')
 assert.equal(conflictingReplay.isError,true);assert.ok(JSON.stringify(conflictingReplay).includes('原请求已记录其他计划操作'))
 const staleVersion=await call('teloa_plans_change',{planId:active.id,expectedVersion:2,action:'pause'},'new-stale-change')
 assert.equal(staleVersion.isError,true);assert.ok(JSON.stringify(staleVersion).includes('版本已变化'))
 const current=await plans.get(owner,{planId:active.id});assert.equal(current.state,'paused');assert.equal(current.version,3)

 // 本人页面可在其他已登记业务创建计划；当前对话不能按该 ID 查询、变更或读取历史。
 const otherRole=await roles.create(owner,{requestId:randomUUID(),fields:{name:'另一业务员工',kind:'employee',scopes:['AppSec'],duty:'核对',dataScope:'资料',executionScope:'只读',skills:[],knowledge:[],responsibility:testRoleResponsibility}})
 await pool.query("update teloa_roles set state='active' where id=$1",[otherRole.id])
 const {cadence,weekday,time,timezone,...fields}=input
 const other=await plans.create(owner,{requestId:randomUUID(),source:{kind:'manual'},fields:{...fields,title:'另一业务计划',scope:'AppSec',roleId:otherRole.id,trigger:{kind:'schedule',cadence,weekday,time,timezone}}})
 assert.deepEqual(parse(await call('teloa_plans_list',{},'scope-list')).map((plan:{id:string})=>plan.id),[current.id])
 for(const [name,args] of [
  ['teloa_plans_get',{planId:other.id}],
  ['teloa_plans_history',{planId:other.id,limit:5}],
  ['teloa_plans_change',{planId:other.id,expectedVersion:1,action:'pause'}],
  ['teloa_plans_create',{...input,scope:'AppSec',roleId:otherRole.id}],
 ] as const)assert.equal((await call(name,args,'cross-scope')).isError,true)
 allowedInTransaction=false
 assert.equal((await call('teloa_plans_create',{...input,title:'权限撤销时不保存'},'lost-admission')).isError,true)
 assert.equal((await plans.list(owner,{})).length,2)
 allowedInTransaction=true

 ctx.provide('approval',{request:async()=>{
  context=await work.setContext(owner,{...selection,requestId:randomUUID(),scopeId:'AppSec',expectedVersion:context.version})
  return 'allowed-once'
 }})
 assert.equal((await call('teloa_plans_change',{planId:current.id,expectedVersion:3,action:'enable'},'switched-scope')).isError,true)
 assert.deepEqual(await plans.get(owner,{planId:current.id}),current)
 assert.deepEqual(parse(await call('teloa_plans_list',{},'new-scope')).map((plan:{id:string})=>plan.id),[other.id])
})
