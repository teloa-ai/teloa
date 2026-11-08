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
import {testRoleResponsibility} from '../../backend/tests/role-test-fixture.ts'
import {RoleService,initializeRoles} from '../../backend/src/work/roles.ts'
import {initializeCollaboration} from '../../backend/src/work/collaboration.ts'
import {initializeGroupAgentGrants} from '../../backend/src/work/group-agent-grants.ts'
import {RoleToolGrantService,initializeRoleToolGrants} from '../../backend/src/work/role-tool-grants.ts'
import {registerCapabilityManagementTools} from '../src/capability-management-tools.ts'
import {createRoleToolGrantHandler} from '../src/role-tool-grants.ts'
import {registerPlatformConfigurationGuard} from '../src/platform-configuration-guard.ts'

let container:StartedPostgreSqlContainer,pool:Pool
const identity={id:randomUUID,now:()=>new Date().toISOString()}
before(async()=>{useLocalContainerRuntime();container=await new PostgreSqlContainer('postgres:17-alpine').start();pool=new Pool({connectionString:container.getConnectionUri()});await initializeRoles(pool);await initializeCollaboration(pool);await initializeGroupAgentGrants(pool);await initializeRoleToolGrants(pool)})
after(async()=>{await pool?.end();await stopTestContainer(container)})

async function fixture(t:TestContext){
 const owner=randomUUID(),roles=new RoleService(pool,identity)
 const create=(scopes:string[])=>roles.create(owner,{requestId:randomUUID(),fields:{name:scopes.join('/'),kind:'employee',scopes,duty:'读取固定资料',dataScope:'当前业务资料',executionScope:'只读',skills:[],knowledge:[],responsibility:testRoleResponsibility}},{state:'paused'})
 const [role,other,shared]=await Promise.all([create(['SOC']),create(['AppSec']),create(['SOC','AppSec'])])
 const ctx=new Context();t.after(()=>ctx.fiber.dispose())
 for(const plugin of [LlmRuntime,SystemPrompt,ToolRuntime,SessionStore,SessionProjectionRegistry,AgentRegistry])await ctx.plugin(plugin)
 await ctx.plugin(AgentLoop,{agents:[]})
 const {agent}=await ctx.agents.create({sessionId:SessionId(randomUUID()),agentOptions:{provider:'fixture',model:'fixture'}})
 agent.session.append('turn/start',{turn:1});agent.session.append('user/message',createUserMessage({source:{kind:'user',rpcId:randomUUID()},content:[{type:'text',text:'为本业务员工配置资料读取授权'}]}),{surfaceOp:'append'})
 const state={scope:'SOC',version:1,employee:false,task:false,moveOnCommit:false},seenVersions:number[]=[]
 const rules=[{name:'read_reference',allowed:[{id:'fixed-resource',version:'v1'}]}]
 const validate=async(_db:unknown,actor:string,_role:unknown,selected:unknown)=>{assert.equal(actor,owner);assert.deepEqual(selected,rules)}
 const handler=createRoleToolGrantHandler(owner,async check=>new RoleToolGrantService(pool,identity.now,validate,async current=>{
  seenVersions.push(current.version)
  if(state.moveOnCommit&&current.version>1)state.version++
  await check?.(current)
 }),async roleId=>({roleVersion:(await roles.get(owner,roleId))!.version,rules}))
 const authorization={owner,conversation:async(sessionId:string)=>({ownerId:owner,sessionId,status:'ready' as const}),readTaskPolicy:async()=>null,isRoleConversation:async()=>state.employee,isTaskConversation:async()=>state.task,binding:async()=>undefined,context:async(sessionId:string)=>({sessionId,scopeId:state.scope,roleId:null,version:state.version,locked:true}),scopes:async()=>[{scope:'SOC',title:'安全运营'},{scope:'AppSec',title:'应用安全'}]}
 const unused=async()=>{throw Error('不得访问其他配置服务')}
 t.after(registerCapabilityManagementTools(ctx,{...authorization,businessAuthorization:authorization,role:roleId=>roles.get(owner,roleId),roleGrants:handler,skillAvailability:unused,skillSelection:unused,extensions:unused,groupGrants:unused,dataSources:unused,mcpConnections:unused,executionTools:unused,probe:unused,describe:async()=>null,admitText:()=>{}}))
 t.after(registerPlatformConfigurationGuard(ctx,{...authorization,employeeSelected:async()=>false}))
 const call=(name:string,args:Record<string,unknown>)=>ctx.tools.execute({agent,name,arguments:args,callId:ToolCallId(randomUUID()),signal:AbortSignal.timeout(10000)})
 const candidates=async()=>{
  const result=await call('teloa_role_tools_candidates',{roleId:role.id});assert.equal(result.isError,false,JSON.stringify(result))
  return JSON.parse(result.content.flatMap(row=>row.type==='text'?[row.text]:[]).join('\n')).value as {roleVersion:number;digest:string;candidates:Array<{key:string}>}
 }
 const command=async()=>{const result=await candidates();return {roleId:role.id,expectedRoleVersion:result.roleVersion,action:'save',expectedCandidatesDigest:result.digest,selections:[{key:result.candidates[0]!.key,argumentIndices:[0]}]}}
 const read=()=>new RoleToolGrantService(pool,identity.now,validate).get(owner,{roleId:role.id})
 return {owner,roles,role,other,shared,state,seenVersions,call,command,read,handler}
}

test('真实工具、宿主handler及PG服务按选定业务保存和撤销授权，原服务回执不能复活撤权',async t=>{
 const f=await fixture(t),input=await f.command()
 const saved=await f.call('teloa_role_tools_change',input);assert.equal(saved.isError,false,JSON.stringify(saved))
 const current=await f.read();assert.equal(current.roleVersion,2);assert.equal(current.grant?.state,'active')
 assert.ok(f.seenVersions.includes(2),'事务内必须向正式宿主回调交付提升后的实际员工')
 const revoked=await f.call('teloa_role_tools_change',{...input,expectedRoleVersion:2,action:'revoke',selections:[]});assert.equal(revoked.isError,false,JSON.stringify(revoked))
 const receipt=await f.handler('role-tools/change',{roleId:f.role.id,expectedRoleVersion:1,action:'save',rules:current.grant!.rules})
 assert.deepEqual(receipt,current.grant)
 assert.equal((await f.read()).grant?.state,'revoked');assert.equal((await f.roles.get(f.owner,f.role.id))!.version,3)
})

test('同本人跨业务或共用员工、员工/任务会话均不得通过工具读取或写入授权',async t=>{
 const f=await fixture(t),input=await f.command()
 for(const target of [f.other,f.shared])for(const name of ['teloa_role_tools_get','teloa_role_tools_candidates','teloa_role_tools_change'])assert.equal((await f.call(name,name.endsWith('_change')?{...input,roleId:target.id}:{roleId:target.id})).isError,true,target.name+name)
 for(const mode of ['general','employee','task']){
  f.state.scope=mode==='general'?'general':'SOC';f.state.employee=mode==='employee';f.state.task=mode==='task'
  for(const name of ['teloa_role_tools_get','teloa_role_tools_candidates','teloa_role_tools_change'])assert.equal((await f.call(name,name.endsWith('_change')?input:{roleId:f.role.id})).isError,true,mode+name)
 }
 assert.deepEqual(await f.read(),{roleVersion:1,grant:null})
 assert.equal((await pool.query('select count(*)::int n from teloa_role_tool_grants where role_id=any($1::uuid[])',[[f.role.id,f.other.id,f.shared.id]])).rows[0].n,0)
})

test('真实授权已写入事务但业务修订改变时整笔回滚，恢复后新调用可正常保存',async t=>{
 const f=await fixture(t),input=await f.command(),before=await f.roles.get(f.owner,f.role.id)
 f.state.moveOnCommit=true
 assert.equal((await f.call('teloa_role_tools_change',input)).isError,true)
 assert.ok(f.seenVersions.includes(2));assert.deepEqual(await f.roles.get(f.owner,f.role.id),before)
 assert.deepEqual(await f.read(),{roleVersion:1,grant:null})
 f.state.moveOnCommit=false
 assert.equal((await f.call('teloa_role_tools_change',await f.command())).isError,false)
 assert.equal((await f.read()).roleVersion,2)
})
