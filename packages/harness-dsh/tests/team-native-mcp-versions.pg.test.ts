import test,{after,before} from 'node:test'
import assert from 'node:assert/strict'
import {randomUUID} from 'node:crypto'
import {PostgreSqlContainer,type StartedPostgreSqlContainer} from '@testcontainers/postgresql'
import {AgentRegistry} from '@deepseek-ai/dsh-agent'
import {AgentLoop} from '@deepseek-ai/dsh-agent-loop'
import {LlmRuntime,ToolCallId,createUserMessage} from '@deepseek-ai/dsh-llm'
import {brandString} from '@deepseek-ai/dsh-brand'
import type {SessionRequestId} from '@deepseek-ai/dsh-api-session-controller'
import {SessionId,SessionStore} from '@deepseek-ai/dsh-session'
import {SessionProjectionRegistry} from '@deepseek-ai/dsh-session-projection'
import {mcpToolFullName,type DigitalRole} from '@teloa/contract'
import {
 BusinessDefinitionSourceReader,BusinessSpaceService,IndustryLoadService,IndustryMcpConnectionService,IndustryMcpConnectionSource,IndustryRoleService,IndustryRoleSource,ManagedMcpUsageService,MarketContentStore,
 ObjectConversationService,RoleLifecycleService,RoleService,RoleToolGrantService,TaskRunService,TaskService,createIndustryLoadSource,initializeTeloaDatabase,
 type IndustryLoadRecord,
} from '@teloa/backend'
import {Pool,stopTestContainer} from '../../backend/tests/postgres-test-lifecycle.ts'
import {useLocalContainerRuntime} from '../../backend/tests/testcontainers-env.ts'
import {createIndustryMcpReadiness,employeeMcpToolRules,narrowEmployeeMcpToolRules} from '../src/industry-mcp-readiness.ts'
import {validateReferenceToolRules} from '../src/role-tool-grants.ts'
import {registerTaskToolGuard} from '../src/task-tool-guard.ts'
import {customMcpAuthorizationFixture} from './fixtures/custom-mcp-authorization.ts'
import {testRoleResponsibility} from './role-test-fixture.ts'

let container:StartedPostgreSqlContainer,pool:Pool
const identity={id:randomUUID,now:()=>new Date().toISOString()}
const file=(path:string,value:unknown)=>({path,bytes:new TextEncoder().encode(JSON.stringify(value))})
before(async()=>{
 useLocalContainerRuntime()
 container=await new PostgreSqlContainer('postgres:17-alpine').start()
 pool=new Pool({connectionString:container.getConnectionUri()})
 await initializeTeloaDatabase(pool)
},{timeout:120000})
after(async()=>{await pool?.end();await stopTestContainer(container)})

test('两个团队的实际任务调用各自采用的原生 MCP，升级沿用员工并收回旧服务的工具',async t=>{
 const {ctx,managed,definition,calls}=await customMcpAuthorizationFixture(t,'none')
 const latest={...definition,serverName:'reuse_latest',url:new URL('/latest',definition.url).href}
 const preview=await managed.handler('mcp-connections/preview-custom',{definition:latest}) as {definitionHash:string}
 const saved=await managed.handler('mcp-connections/save-custom',{requestId:randomUUID(),definition:latest,expectedDefinitionHash:preview.definitionHash}) as {id:string}
 await managed.handler('mcp-connections/authorize-custom',{id:saved.id,expectedDefinitionHash:preview.definitionHash,credentials:{},readOnlyTools:['read_a','read_b']})
 await managed.handler('mcp-connections/connect',{id:saved.id})
 for(const plugin of [LlmRuntime,SessionStore,SessionProjectionRegistry,AgentRegistry])await ctx.plugin(plugin)
 await ctx.plugin(AgentLoop,{agents:[]})

 const owner=randomUUID(),actor={ownerId:owner,kind:'human'} as const
 const market=new MarketContentStore(pool,identity),loads=new IndustryLoadService(pool,identity,createIndustryLoadSource(market)),spaces=new BusinessSpaceService(pool,identity)
 await spaces.ensurePersonal(owner)
 const roles=new RoleService(pool,identity),lifecycle=new RoleLifecycleService(pool,identity)
 const industryRoles=new IndustryRoleService(pool,identity,loads,new IndustryRoleSource(market,loads),{get:async()=>assert.fail('无资料依赖')},roles)
 const source=new IndustryMcpConnectionSource(market,loads),mcp=new IndustryMcpConnectionService(pool,identity,loads,source,createIndustryMcpReadiness(()=>ctx.tools.schemas(),identity.now))
 const usage=new ManagedMcpUsageService(pool,source,new BusinessDefinitionSourceReader(market,loads,{activeSourceIds:async()=>new Set()}))
 const oldName=mcpToolFullName(definition.serverName,'read_a'),newName=mcpToolFullName(latest.serverName,'read_b')
 async function release(scope:string,version:string){
  const current=version==='1.0.0',id=scope.toLowerCase(),ns='example.'+id
  const manifest={format:'teloa.business-package/v5',purpose:'team',id,identity:{namespace:ns,name:'team'},title:scope,version,scope,domain:scope,description:'验证原生连接版本',
   resources:[
    {id:'reader',identity:{namespace:ns,name:'reader'},kind:'role',title:'日志员工',version:'1.0.0',required:true,source:{kind:'local',path:'role.json'}},
    {id:'logs',identity:{namespace:'example.native',name:'logs'},kind:'mcp',title:'日志连接',version,required:false,source:{kind:'local',path:'mcp.json'}},
   ],relations:[{kind:'role-connection',from:'reader',to:'logs'}],entrypoints:[]}
  return (await market.import(actor,{kind:'industry-template',requestId:randomUUID(),source:{kind:'upload',name:scope},manifestPath:'teloa.json',files:[
   file('teloa.json',manifest),
   file('role.json',{format:'teloa.role/v1',name:'日志员工',kind:'employee',duty:'查询日志',dataScope:'本团队',executionScope:'只读',responsibility:testRoleResponsibility}),
   file('mcp.json',{format:'teloa.mcp-connection/v1',serverName:current?definition.serverName:latest.serverName,tools:[current?'read_a':'read_b']}),
  ]})).content
 }
 async function connect(load:IndustryLoadRecord){
  const item=load.items.find(item=>item.kind==='mcp')!
  const entry=await mcp.instantiate(owner,{requestId:randomUUID(),loadId:load.id,itemInstanceId:item.instanceId})
  return mcp.connect(owner,{requestId:randomUUID(),instanceId:entry.id,expectedRevision:entry.revision},AbortSignal.timeout(5000))
 }
 const candidates=(db:Parameters<typeof mcp.activeToolRulesForRoleInTransaction>[0],roleId:string,scope?:string)=>
  employeeMcpToolRules(mcp,db,owner,roleId,scope,managed.getManagedMcpToolRules)
 const grants=new RoleToolGrantService(pool,identity.now,async(db,principal,role,rules)=>{
  assert.equal(principal,owner)
  validateReferenceToolRules(rules,await candidates(db,role.id))
 })
 async function allow(role:DigitalRole,name:string){
  await grants.change(owner,{roleId:role.id,expectedRoleVersion:role.version,action:'save',rules:[{name,anyArguments:true,allowed:[]}]})
  return (await roles.get(owner,role.id))!
 }
 async function team(scope:string,version:string,name:string){
  const content=await release(scope,version),space=await spaces.current(owner)
  const load=await loads.create(owner,{requestId:randomUUID(),contentId:content.id,contentHash:content.hash,target:{kind:'existing',spaceId:space.id,expectedVersion:space.version}})
  const item=load.items.find(item=>item.kind==='role')!
  const role=(await industryRoles.instantiate(owner,{requestId:randomUUID(),loadId:load.id,itemInstanceId:item.instanceId})).role!
  const connection=await connect(load)
  assert.ok((await usage.list(owner,[connection.binding!.serverName])).some(use=>use.kind==='employee'&&use.id===role.id&&use.scope===scope))
  const granted=await allow(role,name)
  const active=await lifecycle.change(owner,{roleId:granted.id,expectedVersion:granted.version,action:'resume',reason:'核对后启用'})
  return {load,role:active.role,connection}
 }
 const a=await team('OpsA','1.0.0',oldName),b=await team('OpsB','2.0.0',newName)
 const db=await pool.connect()
 try{
  await db.query('begin')
  assert.deepEqual((await candidates(db,a.role.id,a.load.scope)).map(rule=>rule.name),[oldName])
  assert.deepEqual(await candidates(db,a.role.id,b.load.scope),[])
  await db.query('commit')
 }finally{db.release()}
 assert.deepEqual(calls,[],'目录准备不调用业务工具')

 const inspect=async(actor:string,sessionId:string)=>({id:sessionId,sessionId,ownerId:actor,status:'ready'})
 const runs=new TaskRunService(pool,identity,inspect,{allowedTools:[],roleGrants:{
  narrow:async(rules,_knowledge,context)=>narrowEmployeeMcpToolRules(rules,await candidates(context.db,context.role.id,context.scope)),
  validate:async(rules,_knowledge,context)=>validateReferenceToolRules(rules,await candidates(context.db,context.role.id,context.scope)),
  recheck:async(run,target,context)=>validateReferenceToolRules(run.argumentRules??[],await candidates(context.db,context.role.id,target.scope)),
 }})
 registerTaskToolGuard(ctx,async(sessionId,signal)=>{signal.throwIfAborted();return runs.toolPolicy(owner,{sessionId})})
 let sequence=0
 async function work(scope:string,role:DigitalRole){
  const task=await new TaskService(pool,identity).create(owner,{requestId:randomUUID(),fields:{title:'核对日志',goal:'使用获准版本查询',scope},assignee:{roleId:role.id,expectedVersion:role.version}})
  const sessionId=randomUUID()
  await new ObjectConversationService(pool,inspect,identity.now).change(owner,{requestId:randomUUID(),kind:'task',objectId:task.id,expectedObjectVersion:task.version,sessionId,expectedLinkVersion:0,action:'link'})
  const run=await runs.prepare(owner,{requestId:randomUUID(),taskId:task.id,expectedTaskVersion:task.version,roleId:role.id,expectedRoleVersion:role.version,sessionId,expectedLinkVersion:1},undefined,undefined,undefined,async()=>'test')
  assert.equal((await runs.claim(owner,{runId:run.id})).dispatch,true)
  const {agent}=await ctx.agents.create({sessionId:SessionId(sessionId),agentOptions:{provider:'test',model:'test'}})
  agent.session.append('turn/start',{turn:0})
  agent.session.append('user/message',createUserMessage({content:[],source:{kind:'user',rpcId:brandString<SessionRequestId>(run.nativeRequestId)}}),{surfaceOp:'append'})
  return {run,call:(name:string)=>ctx.tools.execute({agent,name,arguments:{},callId:ToolCallId('mcp-version-'+ ++sequence),signal:AbortSignal.timeout(5000)})}
 }
 const first=await work(a.load.scope,a.role),other=await work(b.load.scope,b.role)
 assert.deepEqual(first.run.allowedTools,[oldName])
 assert.deepEqual(other.run.allowedTools,[newName])
 assert.equal((await first.call(oldName)).isError,false)
 assert.equal((await other.call(newName)).isError,false)
 assert.equal((await first.call(newName)).isError,true)
 assert.equal((await other.call(oldName)).isError,true)
 assert.deepEqual(calls,[{path:'/mcp',tool:'read_a'},{path:'/latest',tool:'read_b'}])

 const candidate=await release(a.load.scope,'2.0.0'),choices={resources:{logs:'candidate'},relations:'candidate',entrypoints:'candidate',positioning:'candidate',roles:{}}
 const upgrade={requestId:randomUUID(),loadId:a.load.id,candidateContentId:candidate.id,expectedMappingHash:a.load.mappingHash,choices}
 await assert.rejects(loads.upgrade(owner,upgrade),error=>error instanceof Error&&error.message.includes('不能与这些工作的固定版本同时使用'))
 assert.equal((await loads.get(owner,{loadId:a.load.id})).status,'active')
 const {id:runId,sessionId,nativeRequestId}=first.run
 await runs.record(owner,{runId,sessionId,nativeRequestId,evidence:{state:'ended',turn:0,messageSeq:1,endSeq:2,reason:'completed'}})
 const {successor}=await loads.upgrade(owner,upgrade)
 const updated=await connect(successor)
 assert.equal(managed.isConnected(definition.serverName),true)
 assert.equal((await other.call(newName)).isError,false)
 const current=(await roles.get(owner,a.role.id))!
 const paused=current.state==='paused'?current:(await lifecycle.change(owner,{roleId:current.id,expectedVersion:current.version,action:'pause',reason:'配置新版本工具'})).role
 await assert.rejects(allow(paused,oldName),{code:'teloa/forbidden'})
 const adopted=await allow(paused,newName)
 const resumed=(await lifecycle.change(owner,{roleId:adopted.id,expectedVersion:adopted.version,action:'resume',reason:'核对新版本'})).role
 const replacement=await work(successor.scope,resumed)
 assert.deepEqual(replacement.run.allowedTools,[newName])
 assert.equal((await replacement.call(newName)).isError,false)
 assert.equal((await replacement.call(oldName)).isError,true)
 assert.deepEqual(calls.slice(2),[{path:'/latest',tool:'read_b'},{path:'/latest',tool:'read_b'}])

 const later=await release(b.load.scope,'3.0.0'),kept=await loads.upgrade(owner,{requestId:randomUUID(),loadId:b.load.id,candidateContentId:later.id,expectedMappingHash:b.load.mappingHash,
  choices:{...choices,resources:{logs:'keep'}}})
 assert.equal(kept.successor.items.find(item=>item.kind==='mcp')?.carriedFrom,b.connection.itemInstanceId)
 const sharedUses=(await usage.list(owner,[latest.serverName])).filter(use=>use.kind==='team')
 assert.deepEqual(sharedUses.map(use=>[use.scope,use.id]).sort(),[[successor.scope,updated.id],[b.load.scope,b.connection.id]])
 assert.equal((await other.call(newName)).isError,false)
 assert.deepEqual(calls.at(-1),{path:'/latest',tool:'read_b'})
})
