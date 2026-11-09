import test,{before,after} from 'node:test'
import assert from 'node:assert/strict'
import {randomUUID} from 'node:crypto'
import {PostgreSqlContainer,type StartedPostgreSqlContainer} from '@testcontainers/postgresql'
import {Pool,stopTestContainer} from './postgres-test-lifecycle.ts'
import {initializeTeloaDatabase} from '../src/work/initialize-database.ts'
import {ProjectService} from '../src/work/projects.ts'
import {ProjectEmployeeService} from '../src/work/project-employees.ts'
import {ProjectRuntimeService,type ProjectRuntimeActor} from '../src/work/project-runtime.ts'
import {ProjectContextService} from '../src/work/project-context.ts'
import {RoleService} from '../src/work/roles.ts'
import {RoleWorkEligibilityService} from '../src/work/role-work-eligibility.ts'
import {TaskService} from '../src/work/tasks.ts'
import {PlanService} from '../src/work/plans.ts'
import {PlanOccurrenceService} from '../src/work/plan-occurrences.ts'
import {CollaborationService} from '../src/work/collaboration.ts'
import {ConversationWorkService} from '../src/work/conversation-work.ts'
import {ObjectConversationService} from '../src/work/object-conversations.ts'
import {TaskRunService} from '../src/work/task-runs.ts'
import {projectDefinition,type WorkProject} from '@teloa/contract'
import {testRoleResponsibility} from './role-test-fixture.ts'

let container:StartedPostgreSqlContainer,pool:Pool
const clock={id:randomUUID,now:()=>'2026-11-09T00:00:00.000Z'}
const fields=(project:WorkProject,state=project.state)=>projectDefinition({scope:project.scope,title:project.title,goal:project.goal,dueDate:project.dueDate,state,links:project.links,references:project.references})
const archivedError=(error:unknown)=>!!error&&typeof error==='object'&&Reflect.get(error,'code')==='teloa/conflict'&&Reflect.get(error,'details')?.reason==='project-archived'
before(async()=>{container=await new PostgreSqlContainer('postgres:17-alpine').start();pool=new Pool({connectionString:container.getConnectionUri()});await initializeTeloaDatabase(pool)},{timeout:180000})
after(async()=>{await pool?.end();await stopTestContainer(container)})

async function fixture(){
 const owner=randomUUID(),roles=new RoleService(pool,clock),projects=new ProjectService(pool,clock),tasks=new TaskService(pool,clock),plans=new PlanService(pool,clock),members=new ProjectEmployeeService(pool,clock.now),occurrences=new PlanOccurrenceService(pool,clock)
 const role=await roles.create(owner,{requestId:randomUUID(),fields:{name:'项目调查员',kind:'employee',scopes:['general'],duty:'核对项目资料',dataScope:'项目资料',executionScope:'已授权能力',skills:[],knowledge:[],responsibility:testRoleResponsibility,runtimeConfig:{agentPresetId:'reviewer'}}})
 const group=await new CollaborationService(pool,clock).create(owner,{requestId:randomUUID(),expectedVersion:0,fields:{name:'项目协作',scope:'general',announcement:'整理结论',rules:{historyVisibleToNewMembers:true,draftsVisibleInGroup:true,mentionAllAllowed:true},memberRoleIds:[]}})
 const originalTaskRequest={requestId:randomUUID(),fields:{title:'已有任务',goal:'核对本次项目资料',scope:'general',groupId:group.id},assignee:{roleId:role.id,expectedVersion:role.version}}
 const task=await tasks.create(owner,originalTaskRequest)
 const created=await plans.create(owner,{requestId:randomUUID(),source:{kind:'manual'},fields:{title:'每日核对',goal:'核对项目资料',scope:'general',dataScope:'项目资料',delivery:'核对报告',roleId:role.id,expectedRoleVersion:role.version,trigger:{kind:'schedule',cadence:'daily',weekday:1,time:'09:00',timezone:'Asia/Singapore'},notificationPolicy:'attention'}})
 const plan=await plans.change(owner,{planId:created.id,requestId:randomUUID(),expectedVersion:created.version,action:'enable'})
 const project=await projects.create(owner,{requestId:randomUUID(),fields:{scope:'general',title:'交付项目',goal:'完成本次核对',dueDate:null,state:'planning',links:[{kind:'task',id:task.id},{kind:'role',id:role.id},{kind:'group',id:group.id},{kind:'plan',id:plan.id}],references:[]}})
 await members.change(owner,{requestId:randomUUID(),projectId:project.id,expectedRevision:0,changes:[{roleId:role.id,state:'active'}]})
 const archive=(service=projects)=>service.edit(owner,{projectId:project.id,expectedVersion:project.version,fields:fields(project,'archived')})
 const trigger={planId:plan.id,requestId:randomUUID(),expectedVersion:plan.version,expectedConfigVersion:plan.configVersion,now:'2026-11-09T00:30:00.000Z'}
 return {owner,projects,tasks,plans,members,occurrences,role,group,task,plan,project,archive,trigger,originalTaskRequest}
}

test('归档保留全部关联、任务、自动化与成员；只拒绝新任务及新领取，恢复不新建对象或授权',async()=>{
 const f=await fixture(),members=await f.members.list(f.owner,{projectId:f.project.id}),before=(await f.projects.get(f.owner,{projectId:f.project.id})).items
 const archived=await f.archive()
 assert.deepEqual(archived.links,f.project.links);assert.equal(archived.id,f.project.id)
 assert.deepEqual((await f.projects.get(f.owner,{projectId:f.project.id})).items,before)
 assert.deepEqual(await f.members.list(f.owner,{projectId:f.project.id}),members)
 assert.deepEqual((await f.tasks.list(f.owner,{}))[0],f.task)
 assert.equal((await f.tasks.create(f.owner,f.originalTaskRequest)).id,f.task.id,'旧任务请求重放仍返回原任务')
 for(const assigned of [true,false])await assert.rejects(f.tasks.create(f.owner,{...f.originalTaskRequest,requestId:randomUUID(),...(assigned?{}:{assignee:undefined})}),archivedError)
 const independent=await f.tasks.create(f.owner,{requestId:randomUUID(),fields:{title:'独立个人工作',goal:'处理不属于归档项目的事项',scope:'general'}})
 assert.equal(independent.state,'ready','归档不封锁同一业务内没有项目来源的独立工作')
 await assert.rejects(f.occurrences.trigger(f.owner,f.trigger),archivedError)
 await assert.rejects(f.occurrences.claim(f.owner,{planId:f.plan.id,now:'2026-11-09T01:00:00.000Z'}),archivedError)
 assert.equal((await pool.query('select count(*)::int n from teloa_plan_occurrences where owner_id=$1',[f.owner])).rows[0].n,0)
 assert.equal((await pool.query('select state,version from teloa_plans where id=$1',[f.plan.id])).rows[0].state,'active')
 assert.equal((await pool.query('select version from teloa_roles where id=$1',[f.role.id])).rows[0].version,f.role.version)
 await f.members.change(f.owner,{requestId:randomUUID(),projectId:f.project.id,expectedRevision:1,changes:[{roleId:f.role.id,state:'removed'}]})
 const restored=await f.projects.edit(f.owner,{projectId:archived.id,expectedVersion:archived.version,fields:fields(archived,'running')})
 assert.equal(restored.id,f.project.id);assert.deepEqual(restored.links,f.project.links)
 assert.equal((await f.members.list(f.owner,{projectId:f.project.id})).rows[0]!.state,'removed')
 await assert.rejects(f.tasks.create(f.owner,{...f.originalTaskRequest,requestId:randomUUID()}),{code:'teloa/forbidden'})
 await f.members.change(f.owner,{requestId:randomUUID(),projectId:f.project.id,expectedRevision:2,changes:[{roleId:f.role.id,state:'active'}]})
 const next=await f.tasks.create(f.owner,{...f.originalTaskRequest,requestId:randomUUID()});assert.notEqual(next.id,f.task.id)
 assert.equal((await f.occurrences.trigger(f.owner,f.trigger)).dispatch,true)
})

test('已经领取的自动化在归档后继续派发原任务，手动领取重放不重复执行',async()=>{
 const f=await fixture(),accepted=await f.occurrences.trigger(f.owner,f.trigger)
 await f.archive()
 const replay=await f.occurrences.trigger(f.owner,f.trigger);assert.equal(replay.dispatch,false);assert.equal(replay.occurrence.id,accepted.occurrence.id)
 const input={claimId:accepted.occurrence.id,taskRequestId:accepted.occurrence.taskRequestId,now:'2026-11-09T00:35:00.000Z'}
 const dispatched=await f.occurrences.dispatchTask(f.owner,input)
 assert.equal(dispatched.task.state,'ready');assert.equal(dispatched.occurrence.id,accepted.occurrence.id)
 assert.equal((await f.occurrences.dispatchTask(f.owner,input)).task.id,dispatched.task.id)
 const eligibility=new RoleWorkEligibilityService(pool),permission=await eligibility.authorize(f.owner,{roleId:f.role.id,expectedRoleVersion:f.role.version,scope:'general',inputSchema:'teloa.task-run-input/v2',authorization:{kind:'task',taskId:dispatched.task.id,taskContentVersion:1},groupId:null})
 permission.assertCurrent()
 await f.members.change(f.owner,{requestId:randomUUID(),projectId:f.project.id,expectedRevision:1,changes:[{roleId:f.role.id,state:'removed'}]})
 assert.throws(permission.assertCurrent,{code:'teloa/forbidden'})
})

test('已准备的真实任务运行在项目归档后仍可领取和记录受理，不改原输入及运行身份',async()=>{
 const f=await fixture(),task=await f.tasks.create(f.owner,{requestId:randomUUID(),fields:{title:'原任务运行',goal:'核对已接受的项目资料',scope:'general'},assignee:{roleId:f.role.id,expectedVersion:f.role.version}})
 const project=await f.projects.edit(f.owner,{projectId:f.project.id,expectedVersion:f.project.version,fields:{...fields(f.project),links:[...f.project.links,{kind:'task',id:task.id}]}})
 const sessionId=randomUUID(),conversation={id:randomUUID(),sessionId,ownerId:f.owner,status:'ready'},inspect=async()=>conversation
 await new ObjectConversationService(pool,inspect,clock.now).change(f.owner,{requestId:randomUUID(),kind:'task',objectId:task.id,expectedObjectVersion:task.version,sessionId,expectedLinkVersion:0,action:'link'})
 const runs=new TaskRunService(pool,clock,inspect),run=await runs.prepare(f.owner,{requestId:randomUUID(),taskId:task.id,expectedTaskVersion:task.version,roleId:f.role.id,expectedRoleVersion:f.role.version,sessionId,expectedLinkVersion:1})
 await f.projects.edit(f.owner,{projectId:project.id,expectedVersion:project.version,fields:fields(project,'archived')})
 await runs.claim(f.owner,{runId:run.id});await runs.record(f.owner,{runId:run.id,sessionId,nativeRequestId:run.nativeRequestId,evidence:{state:'accepted'}})
 const stored=(await pool.query('select state,input_text,native_request_id from teloa_task_runs where owner_id=$1 and id=$2',[f.owner,run.id])).rows[0]
 assert.equal(stored.state,'accepted');assert.equal(stored.input_text,run.inputText);assert.equal(stored.native_request_id,run.nativeRequestId)
 assert.equal((await f.tasks.list(f.owner,{})).find(row=>row.id===task.id)!.state,'running')
})

test('归档阻止员工和本人新的会话交办；已受理请求仍可恢复原任务，来源范围保留',async t=>{
 const f=await fixture(),sessionId='project-'+randomUUID(),runtime=new ProjectRuntimeService(pool,clock,{inspect:async()=>({sessionId,title:'项目对话',scope:'general',kind:'ordinary',submitted:false,running:false})})
 t.after(()=>runtime.dispose())
 await runtime.bind(f.owner,{requestId:randomUUID(),sessionId,projectId:f.project.id,expectedVersion:0,memoryMode:'off'})
 const work=new ConversationWorkService(pool,clock.now,async()=>({ownerId:f.owner,sessionId,status:'ready',submitted:false}))
 const input={requestId:randomUUID(),sessionId,messageId:'before',messageSeq:2,kind:'task' as const,scope:'general',title:'已受理交办',goal:'继续原项目核对',roleId:f.role.id,expectedRoleVersion:f.role.version}
 const previous=await work.reserve(f.owner,input)
 const general={...input,requestId:randomUUID(),messageId:'owner-before',executor:'general' as const,roleId:undefined,expectedRoleVersion:undefined}
 await work.reserve(f.owner,general)
 await f.archive()
 assert.deepEqual(await work.reserve(f.owner,input),previous)
 for(const request of [input,general])await assert.rejects(work.reserve(f.owner,{...request,requestId:randomUUID(),messageId:'after-'+request.requestId}),archivedError)
 const employeeTask=await f.tasks.createForConversation(f.owner,{sessionId,requestId:input.requestId,roleId:f.role.id})
 const ownerTask=await f.tasks.createForConversation(f.owner,{sessionId,requestId:general.requestId,executor:'general'})
 assert.equal(employeeTask.assigneeRoleId,f.role.id);assert.equal(ownerTask.executor?.kind,'owner')
 for(const task of [employeeTask,ownerTask])assert.deepEqual((await pool.query('select project_id from teloa_project_work_contexts where owner_id=$1 and task_id=$2',[f.owner,task.id])).rows.map(row=>row.project_id),[f.project.id])
})

test('归档不撤销原工作资料与记忆；新会话输入被拒，显式撤回仍约束在途工作',async t=>{
 const f=await fixture(),context=new ProjectContextService(pool,clock)
 await context.mutate(f.owner,{requestId:randomUUID(),projectId:f.project.id,expectedVersion:0,change:{kind:'save-entry',entryId:null,entryKind:'rule',topic:'核对规则',markdown:'引用原始材料，并注明核验日期。'}})
 const actors=new Map<string,ProjectRuntimeActor>([['ordinary',{sessionId:'ordinary',title:'原项目会话',scope:'general',kind:'ordinary',submitted:false,running:false}],['task',{sessionId:'task',title:'原工作',scope:'general',kind:'task',submitted:false,running:false,taskId:f.task.id,roleId:f.role.id,roleKind:'employee',roleVersion:f.role.version}]])
 const runtime=new ProjectRuntimeService(pool,clock,{inspect:async(_owner,id)=>actors.get(id)!});t.after(()=>runtime.dispose())
 await runtime.bind(f.owner,{requestId:randomUUID(),sessionId:'ordinary',projectId:f.project.id,expectedVersion:0,memoryMode:'enabled'})
 const original=await runtime.prepare(f.owner,{sessionId:'ordinary',messageId:'accepted',query:'核对项目资料'}),task=await runtime.prepare(f.owner,{sessionId:'task',messageId:'task-input',query:'核对项目资料'})
 assert.ok(original);assert.ok(task);await runtime.recordUsed(f.owner,{manifestId:original.manifestId,generation:original.binding.generation,promptHash:'a'.repeat(64)})
 await f.archive()
 await assert.rejects(runtime.prepare(f.owner,{sessionId:'ordinary',messageId:'new',query:'开始下一项工作'}),archivedError)
 const resumed=await runtime.prepare(f.owner,{sessionId:'ordinary',messageId:'accepted',query:'核对项目资料'}),continued=await runtime.prepare(f.owner,{sessionId:'task',messageId:'next-step',query:'完成原任务核验'})
 assert.ok(resumed);assert.ok(continued);assert.equal(resumed.binding.generation,original.binding.generation);assert.equal(continued.binding.generation,task.binding.generation);assert.match(continued.text,/引用原始材料/)
 const data=await context.get(f.owner,{projectId:f.project.id})
 await context.mutate(f.owner,{requestId:randomUUID(),projectId:f.project.id,expectedVersion:data.version,change:{kind:'withdraw-entry',entryId:data.entries[0]!.id}})
 assert.throws(()=>runtime.assertPreparedCurrentSync(f.owner,continued),{code:'teloa/version-conflict'})
 const after=await runtime.prepare(f.owner,{sessionId:'task',messageId:'after-withdraw',query:'继续原任务'});assert.ok(after);assert.doesNotMatch(after.text,/引用原始材料/)
})

/** 延迟真实写入后的响应，事务与行锁仍由 PostgreSQL 执行。 */
function delayed(pattern:RegExp,observeBefore=false){
 let entered!:(pid:number)=>void,release!:()=>void
 const waiting=new Promise<number>(resolve=>{entered=resolve}),released=new Promise<void>(resolve=>{release=resolve})
 const wrapped=new Proxy(pool,{get(target,key){if(key==='connect')return async()=>{const db=await target.connect();return new Proxy(db,{get(client,key){if(key==='query')return async(...args:any[])=>{const matches=pattern.test(String(args[0])),pid=Reflect.get(client,'processID') as number;if(matches&&observeBefore)entered(pid);const result=await (client.query as any)(...args);if(matches&&!observeBefore){entered(pid);await released}return result};const value=Reflect.get(client,key);return typeof value==='function'?value.bind(client):value}})};const value=Reflect.get(target,key);return typeof value==='function'?value.bind(target):value}})
 return {pool:wrapped,waiting,release}
}
async function waitingOn(pid:number,blocker:number){
 for(let attempt=0;attempt<100;attempt++){
  if((await pool.query('select pg_blocking_pids($1) pids',[pid])).rows[0].pids.includes(blocker))return
  await new Promise(resolve=>setTimeout(resolve,10))
 }
 assert.fail('应当观察到归档与新工作在数据库锁上等待')
}

test('归档与新建真实并发：先受理的任务保存完整来源后归档，后受理的任务整笔拒绝',{timeout:30000},async()=>{
 const f=await fixture(),delay=delayed(/^insert into teloa_tasks\(/),tasks=new TaskService(delay.pool,clock)
 const creating=tasks.create(f.owner,{...f.originalTaskRequest,requestId:randomUUID()})
 const taskPid=await delay.waiting,archiveObserver=delayed(/^select pg_advisory_xact_lock\(/,true)
 const archiving=f.archive(new ProjectService(archiveObserver.pool,clock))
 try{await waitingOn(await archiveObserver.waiting,taskPid)}finally{delay.release()}
 const [task,archived]=await Promise.all([creating,archiving])
 assert.equal(archived.state,'archived');assert.deepEqual((await pool.query('select project_id from teloa_project_work_contexts where task_id=$1',[task.id])).rows.map(row=>row.project_id),[f.project.id])
 await assert.rejects(f.tasks.create(f.owner,{...f.originalTaskRequest,requestId:randomUUID()}),archivedError)
 const other=await fixture(),archiveDelay=delayed(/^update teloa_projects set definition=/),pending=other.archive(new ProjectService(archiveDelay.pool,clock))
 const archivePid=await archiveDelay.waiting,taskObserver=delayed(/^select pg_advisory_xact_lock_shared\(/,true)
 const rejected=assert.rejects(new TaskService(taskObserver.pool,clock).create(other.owner,{...other.originalTaskRequest,requestId:randomUUID()}),archivedError)
 try{await waitingOn(await taskObserver.waiting,archivePid)}finally{archiveDelay.release()}
 await Promise.all([pending,rejected])
 assert.deepEqual(await other.tasks.list(other.owner,{}),[other.task])
})

test('归档是单独的状态切换，不能顺带改写目标、移除历史关联或跨本人操作',async()=>{
 const f=await fixture()
 await assert.rejects(f.projects.edit(f.owner,{projectId:f.project.id,expectedVersion:1,fields:{...fields(f.project,'archived'),links:[]}}),{code:'teloa/conflict'})
 await assert.rejects(f.projects.edit(randomUUID(),{projectId:f.project.id,expectedVersion:1,fields:fields(f.project,'archived')}),{code:'teloa/not-found'})
 const input={projectId:f.project.id,expectedVersion:1,fields:fields(f.project,'archived')},[a,b]=await Promise.all([f.projects.edit(f.owner,input),f.projects.edit(f.owner,input)])
 assert.deepEqual(a,b);assert.equal(a.version,2)
 const restored=await f.projects.edit(f.owner,{projectId:a.id,expectedVersion:a.version,fields:fields(a,'running')})
 assert.deepEqual(await f.projects.edit(f.owner,input),a,'迟到的归档重放只返回原回执')
 assert.equal((await f.projects.get(f.owner,{projectId:f.project.id})).project.version,restored.version)
})
