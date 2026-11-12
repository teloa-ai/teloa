import test,{before,after} from 'node:test'
import assert from 'node:assert/strict'
import {randomUUID,createHash} from 'node:crypto'
import {Pool,stopTestContainer} from '../../backend/tests/postgres-test-lifecycle.ts'
import {PostgreSqlContainer,type StartedPostgreSqlContainer} from '@testcontainers/postgresql'
import {Context} from '@deepseek-ai/cordis'
import {ToolRuntime} from '@deepseek-ai/dsh-tools'
import {LlmRuntime,ToolCallId,createUserMessage,type StreamChunk} from '@deepseek-ai/dsh-llm'
import {SystemPrompt} from '@deepseek-ai/dsh-system-prompt'
import {SessionStore,SessionId} from '@deepseek-ai/dsh-session'
import type {SessionRequestId} from '@deepseek-ai/dsh-api-session-controller'
import {SessionProjectionRegistry} from '@deepseek-ai/dsh-session-projection'
import {AgentRegistry,type Agent} from '@deepseek-ai/dsh-agent'
import {AgentLoop} from '@deepseek-ai/dsh-agent-loop'
import {brandString} from '@deepseek-ai/dsh-brand'
import * as api from '@teloa/backend'
import {type TaskToolArgumentRule,type BusinessImportFilePort,type BusinessImportTablePort} from '@teloa/contract'
import {readRunGroupContext} from '../../backend/src/work/task-run-group-context.ts'
import {ProjectEmployeeService,retainProjectWorkContext} from '../../backend/src/work/project-employees.ts'
import {BusinessDefinitionSourceReader} from '../../backend/src/work/business-definition-source.ts'
import {registerBusinessRecordTools} from '../src/business-record-tools.ts'
import {registerTaskToolGuard} from '../src/task-tool-guard.ts'
import {employeeTaskRunToolRules,validateReferenceToolRules,roleGrantToolNames} from '../src/role-tool-grants.ts'
import {authorizeBusinessConversation} from '../src/business-conversation-authorization.ts'
import {ProjectRuntimeService} from '../../backend/src/work/project-runtime.ts'
import {registerProjectArtifactAccess} from '../../backend/src/work/project-artifact-access.ts'
import {captureWorkSourceProvenance} from '../../backend/src/work/artifact-provenance.ts'
import {currentVersionSubquery} from '../../backend/src/work/business-warehouse.ts'
import {loadBusinessViewSnapshots} from '../../backend/src/work/business-view-compute.ts'
import {readFixedBusinessTaskReference} from '../../backend/src/work/business-tasks.ts'
import {migrateBusinessRecordInputBackfills} from '../../backend/src/work/business-record-input-backfill.ts'
import {legacyBusinessRecordInputs} from '../../backend/tests/business-record-input-test-fixture.ts'
import {createProjectRuntimeAdapters} from '../src/project-runtime-adapters.ts'
import {parseBusinessImportCsv} from '../../backend/src/work/business-import-csv.ts'
import {taskArtifactSource} from '../../backend/src/work/artifact-task-source.ts'
import {assertTaskRunCompletedProof} from '../src/task-run-completed-proof.ts'
import {taskRunInteractionRequest} from '../src/task-run-interaction.ts'
import {observeTaskRun} from '../src/task-run-observation.ts'
import {readSessionEvents} from '../src/session-events.ts'
import {LoopWorkAdapter,loopText} from './fixtures/native-loop-work-admission.ts'

let pool:Pool,container:StartedPostgreSqlContainer
const identity={id:randomUUID,now:()=>new Date().toISOString()},read='teloa_business_records_read',write='teloa_business_records_write'
before(async()=>{container=await new PostgreSqlContainer('postgres:17-alpine').start();pool=new Pool({connectionString:container.getConnectionUri(),max:6,connectionTimeoutMillis:10000});await api.initializeTeloaDatabase(pool)},{timeout:120000})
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
 const work=async(groupWork=false,native=false)=>{
  const ctx=new Context();await ctx.plugin(LlmRuntime);await ctx.plugin(SystemPrompt);await ctx.plugin(ToolRuntime);await ctx.plugin(SessionStore);await ctx.plugin(SessionProjectionRegistry);await ctx.plugin(AgentRegistry);await ctx.plugin(AgentLoop,{agents:[]})
  const adapter=new LoopWorkAdapter();ctx.llm.registerAdapter(['test'],adapter)
  const sessionId=randomUUID(),{agent}=await ctx.agents.create({sessionId:SessionId(sessionId),agentOptions:{provider:'test',model:'test'}});sessions.set(sessionId,randomUUID())
  const tasks=new api.TaskService(pool,identity),groups=new api.CollaborationService(pool,identity),groupGrants=new api.GroupAgentGrantService(pool,identity.now)
  const group=groupWork?await groups.create(owner,{requestId:randomUUID(),expectedVersion:0,fields:{name:'工单协作',scope,announcement:'',rules:{historyVisibleToNewMembers:true,draftsVisibleInGroup:true,mentionAllAllowed:true},memberRoleIds:[role.id]}}):undefined
  if(group)await groupGrants.change(owner,{requestId:randomUUID(),groupId:group.id,roleId:role.id,expectedGroupVersion:group.version,expectedRoleVersion:role.version,action:'save',resources:[],canPost:true,canAutoRun:true})
  const message=group?await groups.send(owner,{requestId:randomUUID(),groupId:group.id,expectedVersion:group.version,text:'按授权创建工单'}):undefined
  const task=group?(await new api.GroupTaskService(pool,identity,tasks).create(owner,{requestId:randomUUID(),groupId:group.id,messageId:message!.id,expectedGroupVersion:group.version,goal:'按授权维护工单',executionMode:'work',trigger:'routed',routingAttemptVersion:1,assignee:{roleId:role.id,expectedVersion:role.version}})).task:await tasks.create(owner,{requestId:randomUUID(),fields:{title:'维护工单',goal:'按授权创建和维护记录',scope},assignee:{roleId:role.id,expectedVersion:role.version}})
  await new api.ObjectConversationService(pool,inspect,identity.now).change(owner,{requestId:randomUUID(),kind:'task',objectId:task.id,expectedObjectVersion:task.version,sessionId,expectedLinkVersion:0,action:'link'})
  const run=await runs.prepare(owner,{requestId:randomUUID(),taskId:task.id,expectedTaskVersion:task.version,roleId:role.id,expectedRoleVersion:role.version,sessionId,expectedLinkVersion:1});await runs.claim(owner,{runId:run.id});await runs.record(owner,{runId:run.id,sessionId,nativeRequestId:run.nativeRequestId,evidence:{state:'accepted'}})
  const instruction=(rpcId?:string)=>createUserMessage({source:{kind:'user',...(rpcId?{rpcId:brandString<SessionRequestId>(rpcId)}:{})},content:[{type:'text',text:'按授权维护工单'}]})
  if(!native){agent.session.append('turn/start',{turn:0} as never);agent.session.append('user/message',instruction(run.nativeRequestId),{surfaceOp:'append'})}
  let approvalCount=0;ctx.provide('approval',{request:async()=>{approvalCount++;return 'allowed-once'}})
  const authorization={owner,conversation:(sessionId:string)=>inspect(owner,sessionId),readTaskPolicy:async(id:string)=>runs.toolPolicy(owner,{sessionId:id}),isRoleConversation:async()=>true,isTaskConversation:async()=>true,binding:async()=>undefined,context:async()=>null,scopes:async()=>[{scope,title:'员工记录验收'}]}
  registerTaskToolGuard(ctx,authorization.readTaskPolicy)
  const ports={...authorization,recordTask:async(db:unknown,id:string,name:string,args:unknown,children:readonly string[])=>access.authorize(owner,id,name,args,{allowOrdinary:true,children,...(db?{transaction:db as Parameters<typeof runs.executionAdmissionInTransaction>[0]}:{})}),definitions:async()=>{const db=await pool.connect();try{return await definitions.forScopeVersioned(db,owner,scope)}finally{db.release()}},records}
  registerBusinessRecordTools(ctx,ports)
  const call=(name:string,args:Record<string,unknown>={},signal:AbortSignal=AbortSignal.timeout(10000),target=agent)=>ctx.tools.execute({agent:target,name,arguments:args,callId:ToolCallId(randomUUID()),signal})
  const send=async(rpcId:string|undefined,scripts:Array<readonly StreamChunk[]>,target=agent)=>{adapter.scripts.push(...scripts);target.followup(instruction(rpcId));await target.whenIdle();assert.equal(adapter.scripts.length,0)}
  return {ctx,agent,run,task,sessionId,call,send,authorization,ports,group,groupGrants,counts:()=>({approvalCount,modelCount:adapter.requests.length})}
 }
 const operation={operation:'create',type:'ticket',title:'待核对工单',summary:'',fields:[{name:'status',value:'待核对'}]}
 return {owner,actor,scope,role,roles,lifecycle,grants,records,runs,access,work,operation,configuration,store,inspect,definitions}
}
const body=(value:{content:readonly {type:string;text?:string}[]})=>JSON.parse(value.content.map(c=>c.text??'').join(''))
function nativeTool(name:string,args:unknown):readonly StreamChunk[]{
 const id=ToolCallId(randomUUID()),encoded=JSON.stringify(args)
 return [{type:'block-start',index:0,blockType:'tool-call'},{type:'tool-call-delta',index:0,id,name,argumentsDelta:encoded},{type:'block-end',index:0,block:{type:'tool-call',id,name,arguments:encoded}},{type:'finish',reason:{kind:'tool-calls'}}]
}
async function projectWork(f:Awaited<ReturnType<typeof fixture>>,a:Awaited<ReturnType<Awaited<ReturnType<typeof fixture>>['work']>>,t:{after:(fn:()=>unknown)=>void}){
 const project=await new api.ProjectService(pool,identity).create(f.owner,{requestId:randomUUID(),fields:{scope:f.scope,title:'受限调查',goal:'保留资料范围',state:'planning',dueDate:null,links:[],references:[]}})
 const members=new ProjectEmployeeService(pool)
 await members.change(f.owner,{requestId:randomUUID(),projectId:project.id,expectedRevision:0,changes:[{roleId:f.role.id,state:'active'}]})
 const tasks=new Map<string,string>(),ordinary=new Set<string>(),unavailable=async():Promise<never>=>{throw Error('本用例没有远程资料')}
 const resources=new api.ResourceService(pool,{list:unavailable,read:unavailable,current:unavailable},identity)
 const runtime=new ProjectRuntimeService(pool,identity,{inspect:async(_owner,sessionId)=>({sessionId,title:'项目任务',scope:f.scope,scopes:[f.scope],submitted:true,running:false,...(ordinary.has(sessionId)?{kind:'ordinary' as const}:{kind:'task' as const,roleId:f.role.id,roleKind:'employee' as const,roleVersion:f.role.version}),...(tasks.has(sessionId)?{taskId:tasks.get(sessionId)!}:{})})})
 t.after(()=>runtime.dispose());t.after(registerProjectArtifactAccess(f.owner,runtime,resources))
 const attach=async(work:typeof a)=>{
  tasks.set(work.sessionId,work.task.id)
  const db=await pool.connect();try{await retainProjectWorkContext(db,f.owner,work.task.id,[project.id])}finally{db.release()}
  const prepared=await runtime.prepare(f.owner,{sessionId:work.sessionId,messageId:randomUUID(),query:'核对项目记录'})
  assert.ok(prepared);await runtime.recordUsed(f.owner,{manifestId:prepared.manifestId,promptHash:'a'.repeat(64),generation:prepared.binding.generation,stage:'dispatched'})
 }
 await attach(a)
 const bindOrdinary=async()=>{const sessionId=randomUUID();ordinary.add(sessionId);await runtime.bind(f.owner,{requestId:randomUUID(),sessionId,projectId:project.id,expectedVersion:0,memoryMode:'enabled'});return sessionId}
 return {project,members,runtime,resources,attach,bindOrdinary}
}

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

test('真实任务结项后的独立追问按新指令维护记录，撤销写权限后只保留读取',async t=>{
 const f=await fixture(),a=await f.work(false,true);t.after(()=>a.ctx.fiber.dispose())
 const create=(title:string)=>({operations:[{...f.operation,title}]})
 await a.send(a.run.nativeRequestId,[nativeTool(write,create('原任务工单')),loopText])
 const evidence=observeTaskRun(readSessionEvents(a.agent.session),a.run.nativeRequestId)
 assert.equal(evidence.state,'ended')
 const ended=await f.runs.record(f.owner,{runId:a.run.id,sessionId:a.sessionId,nativeRequestId:a.run.nativeRequestId,evidence})
 const artifacts=new api.ArtifactService(pool,identity,async(owner,source,db)=>({source:await taskArtifactSource(db,owner,source.id,true),sessionIds:[a.sessionId]}))
 const artifact=await artifacts.create(f.owner,{requestId:randomUUID(),source:await taskArtifactSource(pool,f.owner,a.task.id,false),content:{title:'原工作成果',sections:[{id:'result',title:'结论',text:'原工单已维护'}],snapshotIds:[],note:'本人验收'}})
 const completed=await new api.TaskTransitions(pool,identity).change(f.owner,{taskId:a.task.id,requestId:randomUUID(),expectedVersion:3,action:'complete',artifact:{id:artifact.artifactId,version:1},note:'本人验收'})
 const links=new api.TaskRunRuntimeLinkService(pool),interactions=new api.TaskRunInteractionService(f.runs,async(run,db)=>assertTaskRunCompletedProof(run,readSessionEvents(a.agent.session),await links.listInTransaction(db,f.owner,{runId:run.id}),[],{binding:null,continuations:[]}))
 f.runs.enableCompletedInteractions(async(owner,id,db)=>{
  const interaction=await interactions.read(owner,id,db)
  if(!interaction)return null
  const requestId=taskRunInteractionRequest(readSessionEvents(a.agent.session),interaction.run)
  return {...interaction,...(requestId?{requestId}:{})}
 })
 assert.equal((await a.call(write,create('无新指令'))).isError,true)
 await a.send(randomUUID(),[nativeTool(write,create('独立追问工单')),loopText])
 const batches=(await pool.query('select source from teloa_business_record_batches where owner_id=$1 order by created_at',[f.owner])).rows
 assert.equal(batches.length,2)
 assert.ok(batches.every(row=>row.source.sessionId===a.sessionId))
 assert.notEqual(batches[0]!.source.messageId,batches[1]!.source.messageId)
 assert.deepEqual(await f.runs.get(f.owner,{runId:a.run.id}),ended)
 assert.equal((await pool.query('select version from teloa_tasks where id=$1',[a.task.id])).rows[0].version,completed.version)
 const paused=(await f.lifecycle.change(f.owner,{roleId:f.role.id,expectedVersion:f.role.version,action:'pause',reason:'撤销写权限'})).role
 const updated=await f.grants.change(f.owner,{roleId:f.role.id,expectedRoleVersion:paused.version,action:'save',rules:[{name:read,anyArguments:true,allowed:[]}]})
 await f.lifecycle.change(f.owner,{roleId:f.role.id,expectedVersion:updated.roleVersion,action:'resume',reason:'只读'})
 await a.send(randomUUID(),[nativeTool(write,create('未获授权的工单')),nativeTool(read,{mode:'list',type:'ticket'}),loopText])
 const results=readSessionEvents(a.agent.session).filter(event=>event.type==='tool/result'&&!event.data.message.isError&&event.data.message.content.some(part=>part.type==='text'&&part.text.includes('独立追问工单')))
 assert.ok(results.length,'保留获准的记录读取')
 assert.deepEqual((await f.records.list(f.actor,{scope:f.scope,type:'ticket',limit:10})).items.map(item=>item.title).sort(),['原任务工单','独立追问工单'].sort())
})

test('登记在真实 Run 下的子 Agent 可维护记录并继承父项目来源，结束或未登记均拒绝',async t=>{
 const f=await fixture(),a=await f.work();t.after(()=>a.ctx.fiber.dispose())
 const p=await projectWork(f,a,t)
 const adapters=createProjectRuntimeAdapters(a.ctx,{
  owner:f.owner,pool,runs:async()=>f.runs,
  conversations:{
   snapshotBySession:async(owner,id)=>({...await f.inspect(owner,id),title:'项目任务',purpose:'task-run',requestedSessionId:id,scopeIds:['general'],version:1,createdAt:identity.now()}),
   repository:{read:async()=>[],write:async()=>{throw Error('本用例不写入会话目录')}},
  },
  links:new api.ObjectConversationService(pool,f.inspect,identity.now),resources:p.resources,roleMemories:async()=>new api.RoleMemoryService(pool,identity),
 })
 p.runtime.ports.inspect=adapters.inspect;p.runtime.ports.inspectInTransaction=adapters.inspectInTransaction
 const child=async(parent:Agent)=>{
  const id=SessionId(randomUUID())
  return (await a.ctx.agents.create({sessionId:id,parentAgent:parent,meta:{origin:'subagent',parentSession:parent.id,delegationDepth:(parent.session.header.delegationDepth??0)+1},agentOptions:{provider:'test',model:'test'}})).agent
 }
 const children=new api.TaskRunSubagentService(pool,identity),worker=await child(a.agent),reservationId=randomUUID()
 await children.reserve(f.owner,{runId:a.run.id,reservationId,limit:3})
 await children.bind(f.owner,{reservationId,childSessionId:worker.id,depth:1})
 const prepared=await p.runtime.prepare(f.owner,{sessionId:worker.id,messageId:randomUUID(),query:'核对项目工单'})
 assert.ok(prepared)
 await a.send(undefined,[nativeTool(write,{operations:[f.operation]}),loopText],worker)
 const [saved]=(await f.records.list(f.actor,{scope:f.scope,type:'ticket',limit:10})).items
 assert.ok(saved)
 const savedSource=(await pool.query('select source from teloa_business_record_batches where owner_id=$1',[f.owner])).rows[0].source
 assert.equal(savedSource.sessionId,worker.id)
 assert.equal((await pool.query('select source_restricted from teloa_business_object_snapshots where owner_id=$1 and object_id=$2',[f.owner,saved.id])).rows[0].source_restricted,true,'即使子 Agent 未读取项目资料，父级实际用过的来源仍保留')
 const other=await f.work();t.after(()=>other.ctx.fiber.dispose())
 assert.equal((await other.call(read,{mode:'get',type:'ticket',id:saved.id})).isError,true)
 await children.settle(f.owner,{childSessionId:worker.id,stopReason:'completed'})
 assert.equal((await a.call(read,{mode:'list',type:'ticket'},undefined,worker)).isError,true)
 const unregistered=await child(a.agent)
 await a.send(undefined,[nativeTool(write,{operations:[{...f.operation,title:'未登记写入'}]}),loopText],unregistered)
 assert.equal((await f.records.list(f.actor,{scope:f.scope,type:'ticket',limit:10})).items.length,1)
})

test('六连接池并发工作完成写入，不在提交事务内另借连接核验本人目录',async t=>{
 const f=await fixture(),works=await Promise.all(Array.from({length:7},()=>f.work()));for(const w of works)t.after(()=>w.ctx.fiber.dispose())
 const results=await Promise.all(works.map((w,i)=>w.call(write,{operations:[{...f.operation,title:'并发'+i}]})))
 assert.ok(results.every(r=>!r.isError),JSON.stringify(results.filter(r=>r.isError)));assert.equal((await f.records.list(f.actor,{scope:f.scope,type:'ticket',limit:10})).items.length,7)
})

test('六连接池同时保存七项项目工作，正式项目身份适配器复用记录事务',async t=>{
 const f=await fixture(),works=await Promise.all(Array.from({length:7},()=>f.work()));for(const w of works)t.after(()=>w.ctx.fiber.dispose())
 const p=await projectWork(f,works[0]!,t);for(const w of works.slice(1))await p.attach(w)
 const nested=()=>{throw Error('事务内身份核验不应再次借连接')}
 const adapters=createProjectRuntimeAdapters({agents:{get:(id:string)=>works.find(w=>w.sessionId===id)?.agent}} as never,{
  owner:f.owner,pool:{query:nested,connect:nested},runs:async()=>f.runs,
  conversations:{snapshotBySession:async(owner:string,id:string)=>({...await f.inspect(owner,id),title:'项目任务',purpose:'task-run'}),repository:{read:nested}},
  links:new api.ObjectConversationService(pool,f.inspect,identity.now),resources:p.resources,roleMemories:nested,
 } as never)
 p.runtime.ports.inspectInTransaction=adapters.inspectInTransaction
 const results=await Promise.all(works.map((w,i)=>w.call(write,{operations:[{...f.operation,title:'项目并发'+i}]})))
 assert.ok(results.every(r=>!r.isError),JSON.stringify(results.filter(r=>r.isError)))
 assert.equal((await pool.query('select count(*)::int n from teloa_business_object_snapshots where owner_id=$1 and source_restricted',[f.owner])).rows[0].n,7)
})

test('项目工作保存受限记录，普通团队任务不可读取或复制，成员退出后原记录不可继续使用',async t=>{
 const f=await fixture(),a=await f.work();t.after(()=>a.ctx.fiber.dispose())
 const p=await projectWork(f,a,t)
 assert.equal((await a.call(read,{mode:'type',type:'ticket'})).isError,false)
 const result=await a.call(write,{operations:[f.operation]});assert.equal(result.isError,false,JSON.stringify(result))
 const saved=body(result).items[0],query={mode:'get',type:'ticket',id:saved.id}
 assert.equal((await a.call(read,query)).isError,false)
 assert.equal((await f.records.list(f.actor,{scope:f.scope,type:'ticket',limit:10})).items.length,1)
 const db=await pool.connect();try{
  assert.equal((await db.query('select count(*)::int n from '+currentVersionSubquery(false)+' s',[f.owner,f.scope,'ticket'])).rows[0].n,0)
  assert.equal((await loadBusinessViewSnapshots(db,f.owner,f.scope,'ticket')).length,0)
  await assert.rejects(readFixedBusinessTaskReference(db,f.owner,{...saved,scope:f.scope,type:'ticket'},false),{code:'teloa/forbidden'})
 }finally{db.release()}
 const source={kind:'task' as const,id:a.task.id,scope:f.scope,title:'项目资料派生成果',version:a.run.taskVersion+' · 工作'}
 const artifact=await new api.ArtifactService(pool,identity,async()=>({source,sessionIds:[a.sessionId]})).create(f.owner,{requestId:randomUUID(),source,content:{title:'受限报告',sections:[{id:'body',title:'正文',text:'合成项目材料'}],snapshotIds:[],note:'保留来源'}})
 const b=await f.work();t.after(()=>b.ctx.fiber.dispose())
 assert.equal((await b.call(read,query)).isError,true)
 assert.equal(body(await b.call(read,{mode:'list',type:'ticket'})).items.length,0)
 // 固定历史输入已记录受限成果；即便目标任务没有项目关联，也不能丢失原件限制。
 await pool.query('insert into teloa_artifact_input_versions(owner_id,session_id,artifact_id,version,created_at) values($1,$2,$3,$4,now())',[f.owner,b.sessionId,artifact.artifactId,artifact.number])
 const copied=await b.call(write,{operations:[f.operation]});assert.equal(copied.isError,true);assert.match(JSON.stringify(copied),/项目|来源/)
 await p.members.change(f.owner,{requestId:randomUUID(),projectId:p.project.id,expectedRevision:1,changes:[{roleId:f.role.id,state:'removed'}]})
 assert.equal((await a.call(read,query)).isError,true)
 assert.equal((await f.records.list(f.actor,{scope:f.scope,type:'ticket',limit:10})).items.length,1,'本人历史查看保留')
})

test('读取完成后再次检查真实运行，停止后的结果不返回模型；跨本人及跨会话不能借用记录权限',async t=>{
 const f=await fixture(),a=await f.work();t.after(()=>a.ctx.fiber.dispose())
 const {operation:_,...record}=f.operation;await f.records.create(f.actor,{...record,scope:f.scope,requestId:randomUUID()})
 await assert.rejects(f.access.authorize(randomUUID(),a.sessionId,read,{}),{code:'teloa/forbidden'})
 await assert.rejects(f.access.authorize(f.owner,randomUUID(),read,{}),{code:'teloa/forbidden'})
 const list=f.records.list.bind(f.records);f.records.list=async(...args)=>{const result=await list(...args);await f.runs.requestStop(f.owner,{runId:a.run.id});return result}
 const result=await a.call(read,{mode:'list',type:'ticket'});assert.equal(result.isError,true);assert.doesNotMatch(JSON.stringify(result),/待核对工单/)
})

test('分页只登记实际返回的受限记录，复制及成果摘要继承来源，归档不能解除限制',async t=>{
 const f=await fixture(),a=await f.work();t.after(()=>a.ctx.fiber.dispose());const p=await projectWork(f,a,t)
 const actor={...f.actor,sessionId:a.sessionId},{operation:_,...input}=f.operation
 const first=await f.records.create(actor,{...input,scope:f.scope,requestId:randomUUID()})
 await f.records.create(actor,{...input,title:'第二条受限记录',scope:f.scope,requestId:randomUUID()})
 const sessionId=await p.bindOrdinary(),reader={...f.actor,sessionId}
 let inspections=0;const inspect=p.runtime.ports.inspect;p.runtime.ports.inspect=async(...args)=>{inspections++;return inspect(...args)}
 const page=await f.records.list(reader,{scope:f.scope,type:'ticket',limit:1});assert.equal(page.items.length,1);assert.ok(page.nextCursor)
 assert.equal(inspections,2,'相同来源一页只核验一次执行主体，包含核验结束后的复查')
 assert.equal((await pool.query('select count(*)::int n from teloa_business_record_input_sources where owner_id=$1 and session_id=$2',[f.owner,sessionId])).rows[0].n,1)
 assert.equal((await pool.query('select 1 from teloa_project_context_uses where owner_id=$1 and session_id=$2',[f.owner,sessionId])).rowCount,0,'尚未派发项目上下文，来源只能来自实际记录输入')
 const source={kind:'session' as const,id:sessionId,scope:f.scope,title:'记录摘要',version:'会话'}
 const db=await pool.connect();try{assert.ok((await captureWorkSourceProvenance(db,f.owner,source,[sessionId])).projects.some(s=>s.projectId===p.project.id))}finally{db.release()}
 const copy=await f.records.create(reader,{...input,title:'记录普通副本',scope:f.scope,requestId:randomUUID()})
 const artifact=await new api.ArtifactService(pool,identity,async()=>({source,sessionIds:[sessionId]})).create(f.owner,{requestId:randomUUID(),source,content:{title:'受限摘要',sections:[{id:'body',title:'正文',text:'来自已读记录'}],snapshotIds:[],note:'普通摘要保留来源'}})
 const provenance=(await pool.query('select provenance from teloa_artifact_source_snapshots where owner_id=$1 and artifact_id=$2 and number=$3',[f.owner,artifact.artifactId,artifact.number])).rows[0].provenance
 assert.ok(provenance.projects.some((s:{projectId:string})=>s.projectId===p.project.id))
 await f.records.archive(reader,{requestId:randomUUID(),scope:f.scope,type:'ticket',id:copy.id,expectedVersion:1})
 const archived=(await f.records.list(reader,{scope:f.scope,type:'ticket',archived:true,limit:10})).items;assert.equal(archived.length,1)
 assert.equal((await pool.query('select bool_and(source_restricted) value from teloa_business_object_snapshots where owner_id=$1 and object_id=$2',[f.owner,copy.id])).rows[0].value,true)
 await assert.rejects(pool.query('update teloa_business_object_snapshots set source_restricted=false where owner_id=$1 and object_id=$2',[f.owner,copy.id]),/cannot become public/)
 await assert.rejects(pool.query('delete from teloa_business_record_source_snapshots where owner_id=$1 and object_id=$2',[f.owner,first.id]),/immutable/)
})

test('员工从明确发布版保存业务记录沿发布目标授权，源撤回不影响，单独撤回发布后记录与再次复制失效',async t=>{
 const f=await fixture(),a=await f.work();t.after(()=>a.ctx.fiber.dispose());const p=await projectWork(f,a,t)
 const source={kind:'session' as const,id:a.sessionId,scope:f.scope,title:'项目成果',version:'固定版本'},artifacts=new api.ArtifactService(pool,identity,async()=>({source,sessionIds:[a.sessionId]}))
 const original=await artifacts.create(f.owner,{requestId:randomUUID(),source,content:{title:'项目调查结论',sections:[{id:'body',title:'结论',text:'只发布这一版核对结论'}],snapshotIds:[],note:'原成果'}})
 const publications=new api.ArtifactPublicationService(pool,identity),preview=await publications.preview(f.owner,{artifactId:original.artifactId,version:1})
 const publication=await publications.publish(f.owner,{requestId:randomUUID(),source:preview.source,contentHash:preview.contentHash,target:{kind:'team',scope:f.scope}})
 await artifacts.withdraw(f.owner,{requestId:randomUUID(),artifactId:original.artifactId,expectedVersion:1,source})
 await p.members.change(f.owner,{requestId:randomUUID(),projectId:p.project.id,expectedRevision:1,changes:[{roleId:f.role.id,state:'removed'}]})
 const b=await f.work();t.after(()=>b.ctx.fiber.dispose())
 const admission=await new api.ArtifactAvailabilityService(pool,identity.now).admitInput(f.owner,{sessionId:b.sessionId,references:[{artifactId:publication.artifactId,version:1}]});await admission.release()
 const created=await b.call(write,{operations:[{...f.operation,title:'发布版生成的工单'}]});assert.equal(created.isError,false,JSON.stringify(created));const id=body(created).items[0].id
 const stored=(await pool.query('select provenance from teloa_business_record_source_snapshots where owner_id=$1 and object_id=$2',[f.owner,id])).rows[0].provenance
 assert.deepEqual(stored,{projects:[],parents:[{artifactId:publication.artifactId,version:1}]})
 const c=await f.work();t.after(()=>c.ctx.fiber.dispose());assert.equal((await c.call(read,{mode:'get',type:'ticket',id})).isError,false)
 const published=(await artifacts.list(f.owner,{artifactId:publication.artifactId}))[0]!
 await artifacts.withdraw(f.owner,{requestId:randomUUID(),artifactId:publication.artifactId,expectedVersion:1,source:published.source})
 assert.equal((await c.call(read,{mode:'get',type:'ticket',id})).isError,true)
 assert.equal((await c.call(write,{operations:[{...f.operation,title:'撤回后的再次摘要'}]})).isError,true)
 assert.equal((await f.records.get(f.actor,{scope:f.scope,type:'ticket',id})).title,'发布版生成的工单','本人历史查看保留')
})

test('公共记录变为受限版本后 SQL 和台账不会退回旧版本，修改草稿同样校验实际项目上下文',async t=>{
 const f=await fixture(),a=await f.work();t.after(()=>a.ctx.fiber.dispose());const p=await projectWork(f,a,t)
 const {operation:_,...input}=f.operation,first=await f.records.create(f.actor,{...input,scope:f.scope,requestId:randomUUID()})
 const actor={...f.actor,sessionId:a.sessionId}
 const publicToArchive=await f.records.create(f.actor,{...input,title:'项目内归档公共记录',scope:f.scope,requestId:randomUUID()})
 await f.records.archive(actor,{scope:f.scope,type:'ticket',id:publicToArchive.id,expectedVersion:1,requestId:randomUUID()})
 assert.equal((await pool.query('select source_restricted from teloa_business_object_snapshots where owner_id=$1 and object_id=$2 and object_version=2',[f.owner,publicToArchive.id])).rows[0].source_restricted,true)
 await f.records.edit(actor,{scope:f.scope,type:'ticket',id:first.id,expectedVersion:1,requestId:randomUUID(),title:'已加入项目资料',fields:input.fields})
 const db=await pool.connect();try{
  assert.equal((await db.query('select count(*)::int n from '+currentVersionSubquery(true)+' s',[f.owner,f.scope,'ticket'])).rows[0].n,0)
  assert.equal((await loadBusinessViewSnapshots(db,f.owner,f.scope,'ticket')).length,0)
 }finally{db.release()}
 const outside=await f.work();t.after(()=>outside.ctx.fiber.dispose())
 assert.equal((await f.records.get({...f.actor,sessionId:outside.sessionId},{scope:f.scope,type:'ticket',id:first.id,version:1})).title,first.title,'显式旧版本保留原来源，不绑定未返回的新版本')
 const drafts=new api.BusinessChangeSetService(pool,identity,f.records)
 const draft=await drafts.prepare(actor,{scope:f.scope,requestId:randomUUID(),operations:[f.operation]},{sessionId:a.sessionId,messageId:randomUUID(),seq:1,fingerprint:'trusted'})
 await assert.rejects(drafts.get({...f.actor,sessionId:outside.sessionId},{changeSetId:draft.id}),{code:'teloa/forbidden'})
 const sessionId=await p.bindOrdinary()
 assert.equal((await drafts.get({...f.actor,sessionId},{changeSetId:draft.id})).id,draft.id)
 const sourceDb=await pool.connect();try{assert.ok((await captureWorkSourceProvenance(sourceDb,f.owner,{kind:'session',id:sessionId,scope:f.scope,title:'草稿读取',version:'会话'},[sessionId])).projects.some(s=>s.projectId===p.project.id))}finally{sourceDb.release()}
 const revised=await drafts.prepare(f.actor,{scope:f.scope,requestId:randomUUID(),changeSetId:draft.id,expectedRevision:draft.revision,operations:[{...f.operation,title:'本人修改后的草稿'}]},{sessionId:outside.sessionId,messageId:randomUUID(),seq:1,fingerprint:'revised'})
 await assert.rejects(drafts.get({...f.actor,sessionId:outside.sessionId},{changeSetId:revised.id}),{code:'teloa/forbidden'})
 const applied=await drafts.apply(f.actor,{changeSetId:revised.id,expectedRevision:revised.revision,expectedDigest:revised.digest},async()=>'revised')
 assert.equal((await pool.query('select source_restricted from teloa_business_object_snapshots where owner_id=$1 and object_id=$2',[f.owner,applied.receipt!.items[0]!.id])).rows[0].source_restricted,true,'本人修改和采用仍保留旧草稿来源，不等于公开发布')
})

test('历史项目批次追加来源，无法核验的后续编辑保留历史但不继续输入，重复启动不重写来源',async t=>{
 const f=await fixture(),a=await f.work();t.after(()=>a.ctx.fiber.dispose());await projectWork(f,a,t)
 const requestId=randomUUID(),batch=await f.records.batch(f.actor,{requestId,scope:f.scope,operations:[f.operation]}),first=batch.items[0]!
 await f.records.edit(f.actor,{requestId:randomUUID(),scope:f.scope,type:'ticket',id:first.id,expectedVersion:1,fields:f.operation.fields})
 await pool.query('update teloa_business_record_batches set source=$3,created_at=now() where owner_id=$1 and request_id=$2',[f.owner,requestId,JSON.stringify({sessionId:a.sessionId,messageId:randomUUID(),seq:1})])
 await legacyBusinessRecordInputs(pool,f.owner,[first.id])
 await migrateBusinessRecordInputBackfills(pool)
 const rows=(await pool.query('select object_version,source_restricted from teloa_business_object_snapshots where owner_id=$1 and object_id=$2 order by object_version',[f.owner,first.id])).rows
 assert.deepEqual(rows,[{object_version:1,source_restricted:true},{object_version:2,source_restricted:true}])
 const migrated=(await pool.query('select object_version,provenance from teloa_business_record_input_backfills where owner_id=$1 order by object_version',[f.owner])).rows
 assert.ok(migrated[0].provenance.projects.length);assert.equal(migrated[1].provenance,null)
 await migrateBusinessRecordInputBackfills(pool)
 assert.deepEqual((await pool.query('select object_version,provenance from teloa_business_record_input_backfills where owner_id=$1 order by object_version',[f.owner])).rows,migrated)
 assert.equal((await pool.query('select count(*)::int n from teloa_business_record_source_snapshots where owner_id=$1',[f.owner])).rows[0].n,0,'原缺失快照不伪装为当时已捕获')
 assert.equal((await f.records.get(f.actor,{scope:f.scope,type:'ticket',id:first.id})).version,2)
 await assert.rejects(f.records.get({...f.actor,sessionId:a.sessionId},{scope:f.scope,type:'ticket',id:first.id}),{code:'teloa/source-unavailable'})
})

test('来源条目撤回后记录列表跳过不可用内容，相同失效来源只核验一次，本人历史仍在',async t=>{
 const f=await fixture(),a=await f.work();t.after(()=>a.ctx.fiber.dispose());const p=await projectWork(f,a,t)
 const context=new api.ProjectContextService(pool,identity)
 const changed=await context.mutate(f.owner,{requestId:randomUUID(),projectId:p.project.id,expectedVersion:0,change:{kind:'save-entry',entryId:null,entryKind:'rule',topic:'项目规则',markdown:'只在本项目使用的事实'}})
 await p.attach(a)
 const {operation:_,...input}=f.operation,actor={...f.actor,sessionId:a.sessionId}
 const one=await f.records.create(actor,{...input,scope:f.scope,requestId:randomUUID()});await f.records.create(actor,{...input,scope:f.scope,requestId:randomUUID()})
 const shared=await f.records.create(f.actor,{...input,title:'团队普通记录',scope:f.scope,requestId:randomUUID()})
 const entry=(await context.get(f.owner,{projectId:p.project.id})).entries[0]!
 await context.mutate(f.owner,{requestId:randomUUID(),projectId:p.project.id,expectedVersion:changed.version,change:{kind:'withdraw-entry',entryId:entry.id}})
 let inspections=0;const inspect=p.runtime.ports.inspect;p.runtime.ports.inspect=async(...args)=>{inspections++;return inspect(...args)}
 const page=await f.records.list(actor,{scope:f.scope,type:'ticket',limit:1});assert.deepEqual(page.items.map(row=>row.id),[shared.id]);assert.equal(page.nextCursor,undefined)
 assert.equal(inspections,1,'失效来源在同一次分页事务中不逐条重复查询')
 await assert.rejects(f.records.get(actor,{scope:f.scope,type:'ticket',id:one.id}),{code:'teloa/source-unavailable'})
 assert.equal((await f.records.get(f.actor,{scope:f.scope,type:'ticket',id:one.id})).id,one.id)
})

test('项目内表格采用和回执继承记录来源，新会话须有原项目上下文才能恢复回执',async t=>{
 const f=await fixture(),a=await f.work();t.after(()=>a.ctx.fiber.dispose());const p=await projectWork(f,a,t),sessionId=await p.bindOrdinary(),actor={...f.actor,sessionId}
 const prepared=await p.runtime.prepare(f.owner,{sessionId,messageId:randomUUID(),query:'整理项目表格'});assert.ok(prepared)
 await p.runtime.recordUsed(f.owner,{manifestId:prepared.manifestId,promptHash:'b'.repeat(64),generation:prepared.binding.generation,stage:'dispatched'})
 const saved=new Map<string,Buffer>(),files:BusinessImportFilePort={save:async input=>{const bytes=Buffer.from(input.dataBase64,'base64'),attachmentId=randomUUID();saved.set(attachmentId,bytes);return {attachmentId,name:input.name,bytes:bytes.length,sha256:createHash('sha256').update(bytes).digest('hex')}},read:async file=>saved.get(file.attachmentId)!},tables:BusinessImportTablePort={parse:async(bytes,input,signal)=>parseBusinessImportCsv(bytes,input.delimiter,signal)}
 const imports=new api.BusinessRecordImportService(pool,identity,{definitions:f.definitions,store:f.store,records:f.records,references:new api.BusinessSnapshotReferenceService(pool,identity),files,tables})
 const csv='编号,标题,状态\n1,项目记录,待核对',staged=await imports.stage(actor,{requestId:randomUUID(),scope:f.scope,type:'ticket',name:'project.csv',bytes:Buffer.byteLength(csv),dataBase64:Buffer.from(csv).toString('base64')})
 const draft=await imports.preview(actor,{draftId:staged.id,expectedRevision:staged.revision,mapping:{delimiter:',',headerRow:1,primaryKey:[{column:0,trim:false}],title:{column:1,trim:false},fields:[{field:'status',value:{column:2,trim:false}}]}})
 const requestId=randomUUID(),receipt=await imports.apply(actor,{requestId,draftId:draft.id,previewRevision:draft.preview!.revision,previewDigest:draft.preview!.digest})
 assert.equal(receipt.created,1)
 assert.equal((await imports.receipt({...f.actor,sessionId:await p.bindOrdinary()},{scope:f.scope,requestId}))?.requestId,requestId)
 await assert.rejects(imports.receipt({...f.actor,sessionId:randomUUID()},{scope:f.scope,requestId}),{code:'teloa/forbidden'})
 await assert.rejects(imports.get({...f.actor,sessionId:randomUUID()},{draftId:draft.id}),{code:'teloa/forbidden'})
 assert.equal((await imports.receipt(f.actor,{scope:f.scope,requestId}))?.requestId,requestId)
})

test('群明确工作使用同一记录授权，撤回群许可后不能通过原请求或读取继续使用',async t=>{
 const f=await fixture(),a=await f.work(true);t.after(()=>a.ctx.fiber.dispose())
 assert.ok(a.run.groupContext);const created=await a.call(write,{operations:[f.operation]});assert.equal(created.isError,false,JSON.stringify(created))
 await a.groupGrants.change(f.owner,{requestId:randomUUID(),groupId:a.group!.id,roleId:f.role.id,expectedGroupVersion:a.group!.version,expectedRoleVersion:f.role.version,action:'revoke',resources:[],canPost:false,canAutoRun:false})
 assert.equal((await a.call(write,{operations:[f.operation]})).isError,true)
 assert.equal((await a.call(read,{mode:'list',type:'ticket'})).isError,true)
 assert.equal((await f.records.list(f.actor,{scope:f.scope,type:'ticket',limit:10})).items.length,1)
})
