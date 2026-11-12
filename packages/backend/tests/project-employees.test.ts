import test,{before,after} from 'node:test'
import assert from 'node:assert/strict'
import {randomUUID} from 'node:crypto'
import {PostgreSqlContainer,type StartedPostgreSqlContainer} from '@testcontainers/postgresql'
import {Pool} from './postgres-test-lifecycle.ts'
import {initializeBusinessSpaces} from '../src/work/business-spaces.ts'
import {initializeRoles,RoleService} from '../src/work/roles.ts'
import {initializeProjects,ProjectService} from '../src/work/projects.ts'
import {initializeProjectContext,ProjectContextService} from '../src/work/project-context.ts'
import {initializeProjectRuntime,ProjectRuntimeService,type ProjectRuntimeActor} from '../src/work/project-runtime.ts'
import {ProjectEmployeeService,projectWorkIds,requireProjectEmployee} from '../src/work/project-employees.ts'
import {createProjectEmployeeHandler} from '../../harness-dsh/src/project-employees.ts'
import {initializeTasks,TaskService} from '../src/work/tasks.ts'
import {initializeHandoffs,HandoffService} from '../src/work/handoffs.ts'
import {initializeObjectConversations,ObjectConversationService} from '../src/work/object-conversations.ts'
import {initializeTaskRuns} from '../src/work/task-runs.ts'
import {RoleWorkEligibilityService} from '../src/work/role-work-eligibility.ts'
import {initializeResources} from '../src/capabilities/schema.ts'
import {initializeCollaboration,CollaborationService} from '../src/work/collaboration.ts'
import {initializeGroupAgentGrants,GroupAgentGrantService} from '../src/work/group-agent-grants.ts'
import {initializePlans,PlanService} from '../src/work/plans.ts'
import {initializePlanOccurrences,PlanOccurrenceService} from '../src/work/plan-occurrences.ts'
import {initializeConversationWork,ConversationWorkService} from '../src/work/conversation-work.ts'
import {readRoutingCandidates} from '../../harness-dsh/src/group-routing-dispatch.ts'
import {initializeRoleLifecycle} from '../src/work/role-lifecycle.ts'

let container:StartedPostgreSqlContainer,pool:Pool
const identity={id:randomUUID,now:()=>new Date().toISOString()}
before(async()=>{container=await new PostgreSqlContainer('postgres:17-alpine').start();pool=new Pool({connectionString:container.getConnectionUri()});await initializeBusinessSpaces(pool);await initializeRoles(pool);await initializeProjects(pool);await initializeProjectContext(pool);await initializeProjectRuntime(pool);await initializeResources(pool);await initializeCollaboration(pool);await initializeGroupAgentGrants(pool);await initializeTasks(pool);await initializeObjectConversations(pool);await initializeTaskRuns(pool);await initializeRoleLifecycle(pool);await initializeHandoffs(pool);await initializePlans(pool);await initializePlanOccurrences(pool);await initializeConversationWork(pool)},{timeout:120000})
after(async()=>{await pool?.end();await container?.stop()})
async function fixture(){
 const owner=randomUUID(),roles=new RoleService(pool,identity),projects=new ProjectService(pool,identity)
 const employee=await roles.create(owner,{requestId:randomUUID(),fields:{name:'项目调查员',kind:'employee',scopes:['general'],duty:'整理证据',dataScope:'当前允许资料',executionScope:'已授权工具',skills:[],knowledge:[],responsibility:{triggers:['收到任务'],autonomousActions:['读取资料'],confirmationPoints:['外部写入'],escalationRules:['权限不足'],deliveryChecks:['注明依据']}}})
 const project=await projects.create(owner,{requestId:randomUUID(),fields:{scope:'general',title:'事件复盘',goal:'汇总本次事件',state:'planning',dueDate:null,links:[{kind:'role',id:employee.id}],references:[]}})
 const members=new ProjectEmployeeService(pool),handler=createProjectEmployeeHandler(owner,async()=>members)
 const request=(expectedRevision:number,state:'active'|'removed'='active')=>({requestId:randomUUID(),projectId:project.id,expectedRevision,changes:[{roleId:employee.id,state}]})
 return {owner,roles,projects,project,employee,members,handler,request}
}
test('真实 PG 与专用入口：旧员工关联不授予成员；批量、分页、幂等、并发及重启保留手动名单',async()=>{
 const f=await fixture(),{owner,employee,project,members,handler,request}=f
 assert.deepEqual((await members.list(owner,{projectId:project.id})).rows,[])
 await initializeProjects(pool)
 await assert.rejects(requireProjectEmployee(pool,owner,project.id,employee.id),{code:'teloa/forbidden'})
 const add=request(0),[a,b]=await Promise.all([handler('project-employees/change',add),handler('project-employees/change',add)])
 assert.deepEqual(a,b);assert.equal(await requireProjectEmployee(pool,owner,project.id,employee.id),1)
 const restored=new ProjectEmployeeService(pool),page=await restored.list(owner,{projectId:project.id,limit:1})
 assert.equal(page.revision,1);assert.equal(page.rows[0]!.state,'active');assert.equal(page.nextCursor,null)
 await assert.rejects(handler('project-employees/change',{...add,changes:[{roleId:employee.id,state:'removed'}]}),{code:'teloa/conflict'})
 const both=await Promise.allSettled([members.change(owner,request(1,'removed')),members.change(owner,request(1,'removed'))])
 assert.equal(both.filter(row=>row.status==='fulfilled').length,1)
 assert.equal((both.find(row=>row.status==='rejected') as PromiseRejectedResult).reason.code,'teloa/version-conflict')
 await handler('project-employees/change',add)
 await assert.rejects(requireProjectEmployee(pool,owner,project.id,employee.id),{code:'teloa/forbidden'})
 assert.equal((await restored.list(owner,{projectId:project.id})).rows[0]!.state,'removed','重试旧添加只能读取原回执，不能重新加入')
 await assert.rejects(members.list(randomUUID(),{projectId:project.id}),{code:'teloa/not-found'})
 await assert.rejects(handler('project-employees/change',{...request(2),ownerId:owner}),{code:'teloa/invalid-input'})
 const controller=new AbortController();controller.abort()
 await assert.rejects(members.change(owner,request(2),controller.signal),{name:'AbortError'})
 assert.equal((await members.list(owner,{projectId:project.id})).revision,2)
})
test('真实 PG：跨本人批次整体失败，项目归档不加人且允许撤回资格',async()=>{
 const a=await fixture(),b=await fixture(),request=a.request(0)
 await assert.rejects(a.members.change(a.owner,{...request,changes:[...request.changes,{roleId:b.employee.id,state:'active'}]}),{code:'teloa/forbidden'})
 assert.equal((await a.members.list(a.owner,{projectId:a.project.id})).revision,0)
 await a.members.change(a.owner,request)
 const {id,ownerId,version,createdAt,updatedAt,...fields}=a.project
 await a.projects.edit(a.owner,{projectId:id,expectedVersion:version,fields:{...fields,state:'archived'}})
 await assert.rejects(a.members.change(a.owner,a.request(1)),{code:'teloa/conflict'})
 await a.members.change(a.owner,a.request(1,'removed'))
 assert.equal((await a.members.list(a.owner,{projectId:id})).rows[0]!.state,'removed')
})
test('真实运行上下文：非成员任务和子 Agent 不能继承项目；退出立即使准备凭据失效，旧任务不能复活资格',async t=>{
 const f=await fixture(),{owner,project,employee,members,request}=f
 const inspect=async(_owner:string,sessionId:string):Promise<ProjectRuntimeActor>=>({sessionId,title:'项目工作',scope:'general',scopes:['general'],submitted:false,running:false,kind:sessionId==='parent'?'ordinary':sessionId==='child'?'task':'subagent',...(sessionId==='parent'?{}:{roleId:employee.id,roleKind:'employee',roleVersion:1,parentSessionId:'parent',parentMessageId:'message'})})
 const runtime=new ProjectRuntimeService(pool,identity,{inspect});t.after(()=>runtime.dispose())
 await runtime.bind(owner,{requestId:randomUUID(),sessionId:'parent',projectId:project.id,expectedVersion:0,memoryMode:'off'})
 const parent=await runtime.prepare(owner,{sessionId:'parent',messageId:'message',query:'调查事件'});assert.ok(parent)
 await runtime.recordUsed(owner,{manifestId:parent.manifestId,generation:parent.binding.generation,promptHash:'a'.repeat(64),stage:'dispatched'})
 for(const sessionId of ['child','subagent'])await assert.rejects(runtime.prepare(owner,{sessionId,messageId:'work',query:'调查'}),{code:'teloa/forbidden'})
 assert.equal(await runtime.getBinding(owner,'child'),null,'拒绝后不创建可读项目的会话归属')
 assert.equal((await members.list(owner,{projectId:project.id})).rows.length,0)
 const add=request(0);await members.change(owner,add)
 const prepared=await runtime.prepare(owner,{sessionId:'child',messageId:'work',query:'调查'});assert.ok(prepared);assert.match(prepared.text,/汇总本次事件/)
 runtime.assertPreparedCurrentSync(owner,parent);runtime.assertPreparedCurrentSync(owner,prepared)
 await members.change(owner,request(1,'removed'))
 assert.throws(()=>runtime.assertPreparedCurrentSync(owner,prepared),{code:'teloa/version-conflict'})
 runtime.assertPreparedCurrentSync(owner,parent)
 await members.change(owner,add)
 await assert.rejects(runtime.prepare(owner,{sessionId:'child',messageId:'retry',query:'继续'}),{code:'teloa/forbidden'})
 await members.change(owner,request(2))
 const renewed=await runtime.prepare(owner,{sessionId:'child',messageId:'renewed',query:'重新调查'});assert.ok(renewed)
 assert.ok(renewed.binding.generation>prepared.binding.generation,'手动重新添加仍重建上下文，不复用移出前的缓存')
})

async function link(f:Awaited<ReturnType<typeof fixture>>,kind:'task'|'group'|'plan',id:string){
 const current=(await f.projects.list(f.owner,{scope:'general'})).find(row=>row.id===f.project.id)!
 const {id:projectId,ownerId,version,createdAt,updatedAt,...fields}=current
 return f.projects.edit(f.owner,{projectId,expectedVersion:version,fields:{...fields,links:[...fields.links,{kind,id}]}})
}
test('普通跨项目共享保留原项目资格：来源移出立即阻止已准备输入，重新准备移除共享正文',async t=>{
 const f=await fixture(),context=new ProjectContextService(pool,identity)
 const source=await f.projects.create(f.owner,{requestId:randomUUID(),fields:{scope:'general',title:'原始调查',goal:'整理依据',state:'planning',dueDate:null,links:[],references:[]}})
 await f.members.change(f.owner,f.request(0))
 await f.members.change(f.owner,{...f.request(0),projectId:source.id})
 await context.mutate(f.owner,{requestId:randomUUID(),projectId:source.id,expectedVersion:0,change:{kind:'save-entry',entryId:null,entryKind:'memory',topic:'原始证据',markdown:'仅限来源成员的调查结论'}})
 const saved=await context.get(f.owner,{projectId:source.id}),entry=saved.entries[0]!
 await context.mutate(f.owner,{requestId:randomUUID(),projectId:source.id,expectedVersion:saved.version,change:{kind:'share',entryId:entry.id,entryVersion:entry.version,targetProjectId:f.project.id}})
 const sessionId=randomUUID(),parentId=randomUUID(),runtime=new ProjectRuntimeService(pool,identity,{inspect:async(_owner,id)=>({sessionId:id,title:'员工复盘',scope:'general',scopes:['general'],submitted:false,running:false,kind:id===parentId?'ordinary':'task',...(id===parentId?{}:{roleId:f.employee.id,roleKind:'employee',roleVersion:1,parentSessionId:parentId,parentMessageId:'original'})})});t.after(()=>runtime.dispose())
 await runtime.bind(f.owner,{requestId:randomUUID(),sessionId:parentId,projectId:f.project.id,expectedVersion:0,memoryMode:'enabled'})
 const parent=await runtime.prepare(f.owner,{sessionId:parentId,messageId:'original',query:'原始证据'});assert.ok(parent);await runtime.recordUsed(f.owner,{manifestId:parent.manifestId,generation:parent.binding.generation,promptHash:'a'.repeat(64),stage:'dispatched'})
 const prepared=await runtime.prepare(f.owner,{sessionId,messageId:'first',query:'原始证据'});assert.ok(prepared);assert.match(prepared.text,/仅限来源成员/)
 await f.members.change(f.owner,{...f.request(1,'removed'),projectId:source.id})
 assert.throws(()=>runtime.assertPreparedCurrentSync(f.owner,prepared),{code:'teloa/version-conflict'})
 const renewed=await runtime.prepare(f.owner,{sessionId,messageId:'next',query:'原始证据'});assert.ok(renewed);assert.doesNotMatch(renewed.text,/仅限来源成员/);assert.ok(renewed.reset)
 assert.equal((await f.members.list(f.owner,{projectId:f.project.id})).rows[0]!.state,'active','来源撤权不移除目标项目资格')
})
test('真实交办与执行：项目任务只检查手动名单；移出使当前租约失效，关联移除和旧回执不能抹掉来源',async()=>{
 const f=await fixture(),tasks=new TaskService(pool,identity),handoffs=new HandoffService(pool,identity),eligibility=new RoleWorkEligibilityService(pool)
 const task=await tasks.create(f.owner,{requestId:randomUUID(),fields:{title:'核验来源',goal:'完成复盘',scope:'general'}})
 await link(f,'task',task.id)
 const assign={requestId:randomUUID(),taskId:task.id,expectedTaskVersion:1,target:{kind:'role',roleId:f.employee.id,expectedRoleVersion:1},note:'交给调查员'}
 await assert.rejects(handoffs.change(f.owner,assign),{code:'teloa/forbidden'})
 assert.equal((await tasks.list(f.owner,{}))[0]!.assigneeRoleId,null)
 await f.members.change(f.owner,f.request(0))
 await handoffs.change(f.owner,assign)
 const input={roleId:f.employee.id,expectedRoleVersion:1,scope:'general',inputSchema:'teloa.task-run-input/v2' as const,authorization:{kind:'task' as const,taskId:task.id,taskContentVersion:2},groupId:null}
 const admission=await eligibility.authorize(f.owner,input);admission.assertCurrent()
 const independent=await tasks.create(f.owner,{requestId:randomUUID(),fields:{title:'其他工作',goal:'独立目标',scope:'general'},assignee:{roleId:f.employee.id,expectedVersion:1}})
 const independentAdmission=await eligibility.authorize(f.owner,{...input,authorization:{kind:'task',taskId:independent.id,taskContentVersion:1}})
 const current=(await f.projects.list(f.owner,{scope:'general'}))[0]!,{id,ownerId,version,createdAt,updatedAt,...fields}=current
 await f.projects.edit(f.owner,{projectId:id,expectedVersion:version,fields:{...fields,links:fields.links.filter(row=>row.kind!=='task')}})
 await f.members.change(f.owner,f.request(1,'removed'))
 assert.throws(admission.assertCurrent,{code:'teloa/forbidden'});independentAdmission.assertCurrent()
 await assert.rejects(eligibility.authorize(f.owner,input),{code:'teloa/forbidden'})
 await handoffs.change(f.owner,assign)
 assert.equal((await f.members.list(f.owner,{projectId:id})).rows[0]!.state,'removed')
 await assert.rejects(eligibility.authorize(f.owner,input),{code:'teloa/forbidden'})
})
test('项目任务从真实任务关系取得唯一项目上下文；歧义不猜测，成员移出仍拒绝',async t=>{
 const f=await fixture(),tasks=new TaskService(pool,identity),task=await tasks.create(f.owner,{requestId:randomUUID(),fields:{title:'直接项目任务',goal:'按项目资料工作',scope:'general'}})
 await link(f,'task',task.id)
 const runtime=new ProjectRuntimeService(pool,identity,{inspect:async(_owner,sessionId)=>({sessionId,title:'实际任务',kind:'task',taskId:task.id,roleId:f.employee.id,roleKind:'employee',roleVersion:1,scope:'general',scopes:['general'],submitted:true,running:true})});t.after(()=>runtime.dispose())
 const prepare=(sessionId:string)=>runtime.prepare(f.owner,{sessionId,messageId:'task-message',query:'核对资料'})
 await assert.rejects(prepare('before-membership'),{code:'teloa/forbidden'})
 await f.members.change(f.owner,f.request(0))
 const prepared=await prepare('actual-task');assert.equal(prepared?.binding.projectId,f.project.id)
 const another=await f.projects.create(f.owner,{requestId:randomUUID(),fields:{scope:'general',title:'另一个项目',goal:'不同工作背景',state:'planning',dueDate:null,links:[{kind:'task',id:task.id}],references:[]}})
 await f.members.change(f.owner,{...f.request(0),projectId:another.id})
 await assert.rejects(prepare('ambiguous-task'),error=>error instanceof Error&&Reflect.get(error,'details')?.reason==='project-context-ambiguous')
 await f.members.change(f.owner,f.request(1,'removed'))
 await assert.rejects(prepare('actual-task'),{code:'teloa/forbidden'})
})
test('真实群候选与建任务：群成员和自动执行许可不能替代项目成员，移出后不再被选中或新建任务',async()=>{
 const f=await fixture(),groups=new CollaborationService(pool,identity),grants=new GroupAgentGrantService(pool,identity.now),tasks=new TaskService(pool,identity)
 const group=await groups.create(f.owner,{requestId:randomUUID(),expectedVersion:0,fields:{name:'复盘协作',scope:'general',announcement:'整理证据',rules:{historyVisibleToNewMembers:true,draftsVisibleInGroup:true,mentionAllAllowed:true},memberRoleIds:[f.employee.id]}})
 await grants.change(f.owner,{requestId:randomUUID(),groupId:group.id,roleId:f.employee.id,expectedGroupVersion:group.version,expectedRoleVersion:1,action:'save',resources:[],canPost:true,canAutoRun:true})
 await link(f,'group',group.id)
 const candidates=async()=>{const db=await pool.connect();try{await db.query('begin');const rows=await readRoutingCandidates(f.owner,group.id,db,pool);await db.query('commit');return rows}finally{await db.query('rollback');db.release()}}
 const input={requestId:randomUUID(),fields:{title:'群内调查',goal:'核验资料',scope:'general',groupId:group.id},assignee:{roleId:f.employee.id,expectedVersion:1}}
 assert.deepEqual(await candidates(),[])
 await assert.rejects(tasks.create(f.owner,input),{code:'teloa/forbidden'})
 await f.members.change(f.owner,f.request(0))
 assert.deepEqual((await candidates()).map(row=>row.roleId),[f.employee.id])
 const task=await tasks.create(f.owner,input);assert.equal(task.assigneeRoleId,f.employee.id)
 await f.members.change(f.owner,f.request(1,'removed'))
 assert.deepEqual(await candidates(),[])
 assert.equal((await tasks.create(f.owner,input)).id,task.id,'旧请求只返回原任务，不重新建任务或加入项目')
 await assert.rejects(tasks.create(f.owner,{...input,requestId:randomUUID()}),{code:'teloa/forbidden'})
 assert.equal((await f.members.list(f.owner,{projectId:f.project.id})).rows[0]!.state,'removed')
})
test('真实自动化领取与对话交办：非成员不领取、恢复与重试不入组，派发前重新检查',async t=>{
 const f=await fixture(),plans=new PlanService(pool,{...identity,now:()=>'2026-11-01T00:00:00.000Z'}),occurrences=new PlanOccurrenceService(pool,{id:randomUUID})
 const created=await plans.create(f.owner,{requestId:randomUUID(),fields:{title:'每日复盘',goal:'核验本项目',scope:'general',dataScope:'项目资料',delivery:'复盘结论',roleId:f.employee.id,expectedRoleVersion:1,trigger:{kind:'schedule',cadence:'daily',weekday:1,time:'09:00',timezone:'Asia/Singapore'},notificationPolicy:'attention'},source:{kind:'manual'}})
 const plan=await plans.change(f.owner,{planId:created.id,requestId:randomUUID(),expectedVersion:1,action:'enable'})
 await link(f,'plan',plan.id)
 const claim={planId:plan.id,now:'2026-11-01T01:00:00.000Z'}
 await assert.rejects(occurrences.recover(f.owner,{...claim,now:'2026-11-01T00:30:00.000Z'}),{code:'teloa/forbidden'})
 await assert.rejects(occurrences.claim(f.owner,claim),{code:'teloa/forbidden'})
 const sessionId='project-'+randomUUID(),runtime=new ProjectRuntimeService(pool,identity,{inspect:async()=>({sessionId,title:'项目对话',scope:'general',scopes:['general'],submitted:false,running:false,kind:'ordinary'})});t.after(()=>runtime.dispose())
 await runtime.bind(f.owner,{requestId:randomUUID(),sessionId,projectId:f.project.id,expectedVersion:0,memoryMode:'off'})
 const conversation=new ConversationWorkService(pool,identity.now,async()=>({ownerId:f.owner,sessionId,status:'ready',submitted:false}))
 const request={requestId:randomUUID(),sessionId,messageId:'first',messageSeq:2,kind:'task' as const,scope:'general',title:'项目工作',goal:'核对项目资料',roleId:f.employee.id,expectedRoleVersion:1}
 await assert.rejects(conversation.reserve(f.owner,request),{code:'teloa/forbidden'})
 assert.equal(await conversation.get(f.owner,{sessionId,requestId:request.requestId}),null)
 await f.members.change(f.owner,f.request(0))
 await conversation.reserve(f.owner,request)
 const claimed=await occurrences.claim(f.owner,claim);assert.ok(claimed.occurrence);assert.equal(claimed.dispatch,true)
 await f.members.change(f.owner,f.request(1,'removed'))
 await assert.rejects(occurrences.dispatchTask(f.owner,{claimId:claimed.occurrence.id,taskRequestId:claimed.occurrence.taskRequestId,now:'2026-11-01T01:00:01.000Z'}),{code:'teloa/forbidden'})
 await assert.rejects(conversation.reserve(f.owner,{...request,requestId:randomUUID(),messageId:'later'}),{code:'teloa/forbidden'})
 await conversation.reserve(f.owner,request)
 assert.equal((await f.members.list(f.owner,{projectId:f.project.id})).rows[0]!.state,'removed')
 assert.deepEqual(await new TaskService(pool,identity).list(f.owner,{}),[])
})
test('批量汇报沿原项目对话核验手动成员；确认名单不自动加人，原回执不消除成员撤回',async t=>{
 const f=await fixture(),sessionId='project-report-'+randomUUID(),tasks=new TaskService(pool,identity)
 const runtime=new ProjectRuntimeService(pool,identity,{inspect:async()=>({sessionId,title:'项目汇报',scope:'general',scopes:['general'],submitted:false,running:false,kind:'ordinary'})});t.after(()=>runtime.dispose())
 await runtime.bind(f.owner,{requestId:randomUUID(),sessionId,projectId:f.project.id,expectedVersion:0,memoryMode:'off'})
 const service=new ConversationWorkService(pool,identity.now,async()=>({ownerId:f.owner,sessionId,status:'ready',submitted:false}),undefined,async()=>['general'])
 const request={requestId:randomUUID(),sessionId,messageId:'fixed-report',messageSeq:1,kind:'report',scope:'general',title:'项目汇报',goal:'核对真实资料',expectedReportTargets:[{roleId:f.employee.id,roleVersion:f.employee.version,name:f.employee.name,scope:'general',unavailable:null}]}
 await service.reserve(f.owner,request)
 const parent={sessionId,requestId:request.requestId,roleId:f.employee.id}
 await assert.rejects(tasks.createForConversation(f.owner,parent),{code:'teloa/forbidden'})
 assert.equal((await f.members.list(f.owner,{projectId:f.project.id})).rows.length,0)
 assert.deepEqual(await tasks.list(f.owner,{}),[])
 await runtime.bind(f.owner,{requestId:randomUUID(),sessionId,projectId:null,expectedVersion:1,memoryMode:'off'})
 await assert.rejects(tasks.createForConversation(f.owner,parent),{code:'teloa/forbidden'})
 await f.members.change(f.owner,f.request(0))
 const task=await tasks.createForConversation(f.owner,parent)
 const eligibility=new RoleWorkEligibilityService(pool),input={roleId:f.employee.id,expectedRoleVersion:f.employee.version,scope:'general',inputSchema:'teloa.task-run-input/v2' as const,authorization:{kind:'task' as const,taskId:task.id,taskContentVersion:1},groupId:null}
 const admission=await eligibility.authorize(f.owner,input);admission.assertCurrent()
 await f.members.change(f.owner,f.request(1,'removed'))
 assert.throws(admission.assertCurrent,{code:'teloa/forbidden'})
 assert.deepEqual(await tasks.createForConversation(f.owner,parent),task)
 await assert.rejects(eligibility.authorize(f.owner,input),{code:'teloa/forbidden'})
 assert.equal((await f.members.list(f.owner,{projectId:f.project.id})).rows[0]!.state,'removed')
})

test('延迟交办沿受理时的项目，解绑、加入别的项目和原请求重试均不改写成员范围',async t=>{
 const f=await fixture(),{owner,employee,project,members}=f,sessionId=randomUUID(),independentSession=randomUUID()
 const actors=new Map<string,ProjectRuntimeActor>()
 const runtime=new ProjectRuntimeService(pool,identity,{inspect:async(_owner,id)=>actors.get(id)??{sessionId:id,title:'工作对话',scope:'general',kind:'ordinary',submitted:false,running:false}})
 t.after(()=>runtime.dispose())
 const work=new ConversationWorkService(pool,identity.now,async(_owner,id)=>({ownerId:owner,sessionId:id,status:'ready',submitted:false})),tasks=new TaskService(pool,identity)
 const request=(sessionId:string)=>({requestId:randomUUID(),sessionId,messageId:randomUUID(),messageSeq:1,kind:'task' as const,scope:'general',title:'核对固定来源',goal:'跟进本轮资料',roleId:employee.id,expectedRoleVersion:employee.version})
 const inProject=request(sessionId),independent=request(independentSession)
 await runtime.bind(owner,{requestId:randomUUID(),sessionId,projectId:project.id,expectedVersion:0,memoryMode:'off'})
 const parent=await runtime.prepare(owner,{sessionId,messageId:inProject.messageId,query:'核对固定来源'});assert.ok(parent)
 await runtime.recordUsed(owner,{manifestId:parent.manifestId,generation:parent.binding.generation,promptHash:'a'.repeat(64),stage:'dispatched'})
 const add=f.request(0);await members.change(owner,add)
 const accepted=await work.reserve(owner,inProject)
 await work.reserve(owner,independent)
 await runtime.bind(owner,{requestId:randomUUID(),sessionId,projectId:null,expectedVersion:1,memoryMode:'off'})
 await runtime.bind(owner,{requestId:randomUUID(),sessionId:independentSession,projectId:project.id,expectedVersion:0,memoryMode:'off'})
 await members.change(owner,f.request(1,'removed'))
 await members.change(owner,add)
 assert.deepEqual(await work.reserve(owner,inProject),accepted)
 await assert.rejects(work.reserve(owner,{...inProject,requestId:randomUUID()}),{code:'teloa/version-conflict'})
 const dispatch=(input:ReturnType<typeof request>)=>tasks.createForConversation(owner,{sessionId:input.sessionId,requestId:input.requestId,roleId:employee.id})
 await assert.rejects(dispatch(inProject),{code:'teloa/forbidden'})
 assert.deepEqual(await tasks.list(owner,{}),[])
 const standalone=await dispatch(independent)
 assert.deepEqual(await projectWorkIds(pool,owner,{taskId:standalone.id}),[])
 await members.change(owner,f.request(2))
 const assigned=await dispatch(inProject)
 assert.deepEqual(await projectWorkIds(pool,owner,{taskId:assigned.id}),[project.id])
 assert.deepEqual((await tasks.listForConversation(owner,sessionId)).map(task=>task.id),[standalone.id])
 assert.deepEqual(new Set((await tasks.listForConversation(owner,independentSession)).map(task=>task.id)),new Set([standalone.id,assigned.id]))
 assert.deepEqual(await dispatch(inProject),assigned)
 assert.equal((await members.list(owner,{projectId:project.id})).revision,3)
 const later=await runtime.prepare(owner,{sessionId:independentSession,messageId:independent.messageId,query:'检查后来绑定'});assert.ok(later)
 await runtime.recordUsed(owner,{manifestId:later.manifestId,generation:later.binding.generation,promptHash:'b'.repeat(64),stage:'dispatched'})
 const execution=randomUUID()
 actors.set(execution,{sessionId:execution,title:'原独立任务',scope:'general',kind:'task',submitted:false,running:false,taskId:standalone.id,roleId:employee.id,roleKind:'employee',roleVersion:employee.version,parentSessionId:independentSession,parentMessageId:independent.messageId})
 await assert.rejects(runtime.prepare(owner,{sessionId:execution,messageId:randomUUID(),query:'读取项目'}),{code:'teloa/version-conflict'})
 assert.equal(await runtime.getBinding(owner,execution),null)
 const contextSession=randomUUID(),objects=new ObjectConversationService(pool,async(_owner,sessionId)=>({id:contextSession,sessionId,ownerId:owner,status:'ready'}),identity.now)
 await objects.change(owner,{requestId:randomUUID(),kind:'task',objectId:assigned.id,expectedObjectVersion:assigned.version,sessionId:contextSession,expectedLinkVersion:0,action:'link'})
 const context={taskId:assigned.id,sessionId:contextSession,expectedTaskVersion:assigned.version}
 assert.equal((await objects.taskContext(owner,context)).role?.id,employee.id)
 await members.change(owner,f.request(3,'removed'))
 await assert.rejects(objects.taskContext(owner,context),{code:'teloa/forbidden'})
})
