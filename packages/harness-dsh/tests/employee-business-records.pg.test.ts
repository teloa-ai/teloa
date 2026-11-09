import test,{before,after} from 'node:test'
import assert from 'node:assert/strict'
import {randomUUID} from 'node:crypto'
import {Pool,stopTestContainer} from '../../backend/tests/postgres-test-lifecycle.ts'
import {PostgreSqlContainer,type StartedPostgreSqlContainer} from '@testcontainers/postgresql'
import {Context} from '@deepseek-ai/cordis'
import {ToolRuntime} from '@deepseek-ai/dsh-tools'
import {LlmRuntime,ToolCallId,createUserMessage} from '@deepseek-ai/dsh-llm'
import {SystemPrompt} from '@deepseek-ai/dsh-system-prompt'
import {SessionStore,SessionId} from '@deepseek-ai/dsh-session'
import type {SessionRequestId} from '@deepseek-ai/dsh-api-session-controller'
import {SessionProjectionRegistry} from '@deepseek-ai/dsh-session-projection'
import {AgentRegistry} from '@deepseek-ai/dsh-agent'
import {AgentLoop} from '@deepseek-ai/dsh-agent-loop'
import {brandString} from '@deepseek-ai/dsh-brand'
import * as api from '@teloa/backend'
import {type TaskToolArgumentRule} from '@teloa/contract'
import {readRunGroupContext} from '../../backend/src/work/task-run-group-context.ts'
import {ProjectEmployeeService,retainProjectWorkContext} from '../../backend/src/work/project-employees.ts'
import {BusinessDefinitionSourceReader} from '../../backend/src/work/business-definition-source.ts'
import {registerBusinessRecordTools} from '../src/business-record-tools.ts'
import {registerTaskToolGuard} from '../src/task-tool-guard.ts'
import {employeeTaskRunToolRules,validateReferenceToolRules,roleGrantToolNames} from '../src/role-tool-grants.ts'
import {authorizeBusinessConversation} from '../src/business-conversation-authorization.ts'

let pool:Pool,container:StartedPostgreSqlContainer
const identity={id:randomUUID,now:()=>new Date().toISOString()},read='teloa_business_records_read',write='teloa_business_records_write'
before(async()=>{container=await new PostgreSqlContainer('postgres:17-alpine').start();pool=new Pool({connectionString:container.getConnectionUri(),max:6});await api.initializeTeloaDatabase(pool)},{timeout:120000})
after(async()=>{await pool?.end();await stopTestContainer(container)})
async function fixture(rules:TaskToolArgumentRule[]=[{name:read,anyArguments:true,allowed:[]},{name:write,anyArguments:true,allowed:[]}]){
 const owner=randomUUID(),actor={ownerId:owner,scopeIds:[] as string[]},unavailable=async():Promise<never>=>{throw Error('本用例不调用外部来源')}
 const drafts=new api.BusinessConfigurationDraftService(pool,identity),store=new api.BusinessConfigurationStore(pool),definitions=new BusinessDefinitionSourceReader({get:unavailable,getInTransaction:unavailable},{get:unavailable,getInTransaction:unavailable,listInTransaction:async()=>({items:[],hasMore:false})},{activeSourceIds:unavailable},undefined,store)
 const configuration=new api.BusinessConfigurationService(pool,identity,{drafts,store,definitions,runtime:new api.BusinessRuntimeService(pool,identity),spaces:new api.BusinessSpaceService(pool,identity)}),preview=new api.BusinessConfigurationPreviewService(pool,drafts,definitions,identity)
 let setup=await drafts.begin(actor,{requestId:randomUUID(),title:'员工记录验收'})
 const scope=setup.scope,definition={format:'teloa.business-object-type/v1',id:'ticket',version:'1.0.0',domain:scope,title:'工单',unit:'条',lead:'工单',sourceId:setup.candidate.sources[0]!.sourceId,fields:[{name:'status',label:'状态',from:'状态',type:'text',required:true}]}
 setup=await drafts.revise(actor,{requestId:randomUUID(),draftId:setup.id,expectedRevision:setup.revision,patch:{upsertDefinitions:[{kind:'object-type',definition}],upsertPages:[{id:'home',title:'工单',kind:'records',objectType:'ticket',fields:['status'],allowCreate:true,allowEdit:true,allowArchive:true}],homePageId:'home'}})
 await configuration.apply(actor,{requestId:randomUUID(),draftId:setup.id,expectedRevision:setup.revision,expectedBaseVersion:0,previewReceipt:(await preview.preview(actor,{draftId:setup.id,expectedRevision:setup.revision})).receipt});actor.scopeIds=[scope]
 const roles=new api.RoleService(pool,identity),lifecycle=new api.RoleLifecycleService(pool,identity),grants=new api.RoleToolGrantService(pool,identity.now,async(_db,_owner,_role,rules)=>validateReferenceToolRules(rules,employeeTaskRunToolRules([])))
 let role=await roles.create(owner,{requestId:randomUUID(),fields:{name:'工单员工',kind:'employee',scopes:[scope],duty:'按许可维护工单',dataScope:'本业务记录',executionScope:'本地记录',skills:[],knowledge:[],runtimeConfig:{agentPresetId:'security-analyst'},responsibility:{triggers:[],autonomousActions:[],confirmationPoints:[],escalationRules:[],deliveryChecks:[]}}})
 role=(await lifecycle.change(owner,{roleId:role.id,expectedVersion:role.version,action:'pause',reason:'配置工具'})).role
 const granted=await grants.change(owner,{roleId:role.id,expectedRoleVersion:role.version,action:'save',rules});role=(await lifecycle.change(owner,{roleId:role.id,expectedVersion:granted.roleVersion,action:'resume',reason:'配置完成'})).role
 const records=new api.BusinessRecordService(pool,identity,{definitions,warehouse:new api.BusinessWarehouseService(pool,identity),references:new api.BusinessSnapshotReferenceService(pool,identity)})
 const sessions=new Map<string,string>(),inspect=async(_owner:string,sessionId:string)=>({id:sessions.get(sessionId)!,ownerId:owner,sessionId,status:'ready' as const})
 const runs=new api.TaskRunService(pool,identity,inspect,{allowedTools:[],groupContext:(db,owner,task,role)=>readRunGroupContext(db,owner,task,role,undefined,pool),roleGrants:{validate:async rules=>validateReferenceToolRules(rules,employeeTaskRunToolRules([])),recheck:async run=>validateReferenceToolRules(run.argumentRules??[],employeeTaskRunToolRules([]))}}),access=new api.BusinessRecordTaskAccess(pool,runs)
 const work=async(groupWork=false)=>{
  const ctx=new Context();await ctx.plugin(LlmRuntime);await ctx.plugin(SystemPrompt);await ctx.plugin(ToolRuntime);await ctx.plugin(SessionStore);await ctx.plugin(SessionProjectionRegistry);await ctx.plugin(AgentRegistry);await ctx.plugin(AgentLoop,{agents:[]})
  const sessionId=randomUUID(),{agent}=await ctx.agents.create({sessionId:SessionId(sessionId),agentOptions:{provider:'test',model:'test'}});sessions.set(sessionId,randomUUID())
  const tasks=new api.TaskService(pool,identity),groups=new api.CollaborationService(pool,identity),groupGrants=new api.GroupAgentGrantService(pool,identity.now)
  const group=groupWork?await groups.create(owner,{requestId:randomUUID(),expectedVersion:0,fields:{name:'工单协作',scope,announcement:'',rules:{historyVisibleToNewMembers:true,draftsVisibleInGroup:true,mentionAllAllowed:true},memberRoleIds:[role.id]}}):undefined
  if(group)await groupGrants.change(owner,{requestId:randomUUID(),groupId:group.id,roleId:role.id,expectedGroupVersion:group.version,expectedRoleVersion:role.version,action:'save',resources:[],canPost:true,canAutoRun:true})
  const message=group?await groups.send(owner,{requestId:randomUUID(),groupId:group.id,expectedVersion:group.version,text:'按授权创建工单'}):undefined
  const task=group?(await new api.GroupTaskService(pool,identity,tasks).create(owner,{requestId:randomUUID(),groupId:group.id,messageId:message!.id,expectedGroupVersion:group.version,goal:'按授权维护工单',executionMode:'work',trigger:'routed',routingAttemptVersion:1,assignee:{roleId:role.id,expectedVersion:role.version}})).task:await tasks.create(owner,{requestId:randomUUID(),fields:{title:'维护工单',goal:'按授权创建和维护记录',scope},assignee:{roleId:role.id,expectedVersion:role.version}})
  await new api.ObjectConversationService(pool,inspect,identity.now).change(owner,{requestId:randomUUID(),kind:'task',objectId:task.id,expectedObjectVersion:task.version,sessionId,expectedLinkVersion:0,action:'link'})
  const run=await runs.prepare(owner,{requestId:randomUUID(),taskId:task.id,expectedTaskVersion:task.version,roleId:role.id,expectedRoleVersion:role.version,sessionId,expectedLinkVersion:1});await runs.claim(owner,{runId:run.id});await runs.record(owner,{runId:run.id,sessionId,nativeRequestId:run.nativeRequestId,evidence:{state:'accepted'}})
  agent.session.append('turn/start',{turn:0} as never);agent.session.append('user/message',createUserMessage({source:{kind:'user',rpcId:brandString<SessionRequestId>(run.nativeRequestId)},content:[{type:'text',text:'按授权维护工单'}]}),{surfaceOp:'append'})
  let approvalCount=0,modelCount=0;ctx.provide('approval',{request:async()=>{approvalCount++;return 'allowed-once'}});ctx.on('llm/stream',async function*(){modelCount++;throw Error('本用例不发模型')})
  const authorization={owner,conversation:(sessionId:string)=>inspect(owner,sessionId),readTaskPolicy:async(id:string)=>runs.toolPolicy(owner,{sessionId:id}),isRoleConversation:async()=>true,isTaskConversation:async()=>true,binding:async()=>undefined,context:async()=>null,scopes:async()=>[{scope,title:'员工记录验收'}]}
  registerTaskToolGuard(ctx,authorization.readTaskPolicy)
  const ports={...authorization,readTaskPolicyInTransaction:async(db:unknown,id:string)=>runs.toolPolicy(owner,{sessionId:id},db as Parameters<typeof runs.executionAdmissionInTransaction>[0]),recordTask:async(db:unknown,id:string,name:string,args:unknown)=>access.authorize(owner,id,name,args,db?db as Parameters<typeof runs.executionAdmissionInTransaction>[0]:undefined),definitions:async()=>{const db=await pool.connect();try{return await definitions.forScopeVersioned(db,owner,scope)}finally{db.release()}},records}
  registerBusinessRecordTools(ctx,ports)
  const call=(name:string,args:Record<string,unknown>={},signal:AbortSignal=AbortSignal.timeout(10000))=>ctx.tools.execute({agent,name,arguments:args,callId:ToolCallId(randomUUID()),signal})
  return {ctx,agent,run,task,sessionId,call,authorization,ports,group,groupGrants,counts:()=>({approvalCount,modelCount})}
 }
 const operation={operation:'create',type:'ticket',title:'待核对工单',summary:'',fields:[{name:'status',value:'待核对'}]}
 return {owner,actor,scope,role,roles,lifecycle,grants,records,runs,access,work,operation,configuration,store}
}
const body=(value:{content:readonly {type:string;text?:string}[]})=>JSON.parse(value.content.map(c=>c.text??'').join(''))

test('真实员工授权和原生工具可创建、读取、修改及归档记录，不能进入管理会话',async t=>{
 const f=await fixture(),a=await f.work();t.after(()=>a.ctx.fiber.dispose())
 assert.ok(roleGrantToolNames.includes(read));assert.ok(roleGrantToolNames.includes(write))
 const created=await a.call(write,{operations:[f.operation]});assert.equal(created.isError,false,JSON.stringify(created));const id=body(created).items[0].id
 assert.equal((await a.call(read,{mode:'get',type:'ticket',id})).isError,false)
 assert.deepEqual(a.counts(),{approvalCount:0,modelCount:0})
 assert.equal((await a.call(write,{operations:[f.operation]})).isError,false);assert.equal((await f.records.list(f.actor,{scope:f.scope,type:'ticket',limit:10})).items.length,1)
 const b=await f.work();t.after(()=>b.ctx.fiber.dispose());const edited=await b.call(write,{operations:[{operation:'edit',type:'ticket',id,expectedVersion:1,fields:[{name:'status',value:'已核对'}]}]});assert.equal(edited.isError,false,JSON.stringify(edited))
 const c=await f.work();t.after(()=>c.ctx.fiber.dispose());assert.equal((await c.call(write,{operations:[{operation:'archive',type:'ticket',id,expectedVersion:2}]})).isError,false)
 assert.ok((await f.records.get(f.actor,{scope:f.scope,type:'ticket',id})).deletedAt)
 await assert.rejects(authorizeBusinessConversation(a.authorization,{agent:a.agent,signal:new AbortController().signal},'对象定义'),{code:'teloa/forbidden'})
 for(const name of ['teloa_employee_update','teloa_employee_tool_grants','teloa_business_builder_revise'])assert.ok(!roleGrantToolNames.includes(name))
})

test('未授予写工具、参数超范围、外部目标和伪造业务均不能落库',async t=>{
 const onlyRead=await fixture([{name:read,anyArguments:true,allowed:[]}]),a=await onlyRead.work();t.after(()=>a.ctx.fiber.dispose())
 assert.equal((await a.call(write,{operations:[onlyRead.operation]})).isError,true)
 await assert.rejects(onlyRead.access.authorize(onlyRead.owner,a.sessionId,write,{operations:[onlyRead.operation]}),{code:'teloa/forbidden'})
 const f=await fixture(),b=await f.work();t.after(()=>b.ctx.fiber.dispose())
 assert.equal((await b.call(read,{mode:'type',type:'ticket'})).isError,false)
 assert.equal((await b.call(write,{operations:[{...f.operation,type:'external'}]})).isError,true)
 await assert.rejects(f.access.authorize(f.owner,b.sessionId,'teloa_employee_update',{}),{code:'teloa/forbidden'})
 assert.equal((await b.call(read,{mode:'list',type:'ticket',scope:'SOC'})).isError,true)
 assert.equal((await f.records.list(f.actor,{scope:f.scope,type:'ticket',limit:10})).items.length,0)
})

test('执行期间停止会回滚已经写入的整批记录和回执；旧运行不能重放',async t=>{
 const f=await fixture(),a=await f.work();t.after(()=>a.ctx.fiber.dispose())
 const original=f.records.batchInTransaction.bind(f.records),controller=new AbortController()
 f.records.batchInTransaction=async(...args)=>{const result=await original(...args);controller.abort();return result}
 await a.call(write,{operations:[f.operation]},controller.signal).catch(()=>undefined)
 await f.runs.requestStop(f.owner,{runId:a.run.id})
 assert.equal((await f.records.list(f.actor,{scope:f.scope,type:'ticket',limit:10})).items.length,0)
 assert.equal((await pool.query('select 1 from teloa_business_record_batches where owner_id=$1',[f.owner])).rowCount,0)
 assert.equal((await a.call(write,{operations:[f.operation]})).isError,true)
})

test('六连接池并发工作完成写入，不在提交事务内另借连接核验本人目录',async t=>{
 const f=await fixture(),works=await Promise.all(Array.from({length:7},()=>f.work()));for(const w of works)t.after(()=>w.ctx.fiber.dispose())
 const results=await Promise.all(works.map((w,i)=>w.call(write,{operations:[{...f.operation,title:'并发'+i}]})))
 assert.ok(results.every(r=>!r.isError),JSON.stringify(results.filter(r=>r.isError)));assert.equal((await f.records.list(f.actor,{scope:f.scope,type:'ticket',limit:10})).items.length,7)
})

test('项目成员有记录工具也不能把受限项目工作保存成无来源限制的团队记录',async t=>{
 const f=await fixture(),a=await f.work();t.after(()=>a.ctx.fiber.dispose())
 const project=await new api.ProjectService(pool,identity).create(f.owner,{requestId:randomUUID(),fields:{scope:f.scope,title:'受限调查',goal:'保留资料范围',state:'planning',dueDate:null,links:[],references:[]}})
 await new ProjectEmployeeService(pool).change(f.owner,{requestId:randomUUID(),projectId:project.id,expectedRevision:0,changes:[{roleId:f.role.id,state:'active'}]})
 const db=await pool.connect();try{await retainProjectWorkContext(db,f.owner,a.task.id,[project.id])}finally{db.release()}
 assert.equal((await a.call(read,{mode:'type',type:'ticket'})).isError,false)
 const result=await a.call(write,{operations:[f.operation]});assert.equal(result.isError,true);assert.match(JSON.stringify(result),/项目成果|项目限制/)
 assert.equal((await f.records.list(f.actor,{scope:f.scope,type:'ticket',limit:10})).items.length,0)
 const source={kind:'task' as const,id:a.task.id,scope:f.scope,title:'项目资料派生成果',version:a.run.taskVersion+' · 工作'}
 const artifact=await new api.ArtifactService(pool,identity,async()=>({source,sessionIds:[a.sessionId]})).create(f.owner,{requestId:randomUUID(),source,content:{title:'受限报告',sections:[{id:'body',title:'正文',text:'合成项目材料'}],snapshotIds:[],note:'保留来源'}})
 const b=await f.work();t.after(()=>b.ctx.fiber.dispose())
 // 固定历史输入已记录受限成果；即便目标任务没有项目关联，也不能丢失原件限制。
 await pool.query('insert into teloa_artifact_input_versions(owner_id,session_id,artifact_id,version,created_at) values($1,$2,$3,$4,now())',[f.owner,b.sessionId,artifact.artifactId,artifact.number])
 const copied=await b.call(write,{operations:[f.operation]});assert.equal(copied.isError,true);assert.match(JSON.stringify(copied),/项目成果|项目限制/)
})

test('读取完成后再次检查真实运行，停止后的结果不返回模型；跨本人及跨会话不能借用记录权限',async t=>{
 const f=await fixture(),a=await f.work();t.after(()=>a.ctx.fiber.dispose())
 const {operation:_,...record}=f.operation;await f.records.create(f.actor,{...record,scope:f.scope,requestId:randomUUID()})
 await assert.rejects(f.access.authorize(randomUUID(),a.sessionId,read,{}),{code:'teloa/forbidden'})
 await assert.rejects(f.access.authorize(f.owner,randomUUID(),read,{}),{code:'teloa/forbidden'})
 const list=f.records.list.bind(f.records);f.records.list=async(...args)=>{const result=await list(...args);await f.runs.requestStop(f.owner,{runId:a.run.id});return result}
 const result=await a.call(read,{mode:'list',type:'ticket'});assert.equal(result.isError,true);assert.doesNotMatch(JSON.stringify(result),/待核对工单/)
})

test('群明确工作使用同一记录授权，撤回群许可后不能通过原请求或读取继续使用',async t=>{
 const f=await fixture(),a=await f.work(true);t.after(()=>a.ctx.fiber.dispose())
 assert.ok(a.run.groupContext);const created=await a.call(write,{operations:[f.operation]});assert.equal(created.isError,false,JSON.stringify(created))
 await a.groupGrants.change(f.owner,{requestId:randomUUID(),groupId:a.group!.id,roleId:f.role.id,expectedGroupVersion:a.group!.version,expectedRoleVersion:f.role.version,action:'revoke',resources:[],canPost:false,canAutoRun:false})
 assert.equal((await a.call(write,{operations:[f.operation]})).isError,true)
 assert.equal((await a.call(read,{mode:'list',type:'ticket'})).isError,true)
 assert.equal((await f.records.list(f.actor,{scope:f.scope,type:'ticket',limit:10})).items.length,1)
})
