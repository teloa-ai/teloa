import {encodeEmployeeMention} from '@teloa/contract'
import {resolveConversationEmployeeMention} from '../src/work/conversation-work-employee-mention.ts'
import {BusinessScopeService} from '../src/work/business-scopes.ts'
import {readGroupTaskBusinessGrant} from '../src/work/group-task-business-grant.ts'
import {initializeBusinessSpaces,BusinessSpaceService} from '../src/work/business-spaces.ts'
import {initializeProjects,ProjectService} from '../src/work/projects.ts'
import {initializeProjectContext,ProjectContextService} from '../src/work/project-context.ts'
import {initializeProjectRuntime,ProjectRuntimeService} from '../src/work/project-runtime.ts'
import {ProjectEmployeeService} from '../src/work/project-employees.ts'
import {initializeGroupRoutingDecisions} from '../src/work/group-routing-decisions.ts'
import {initializeGroupRoutingOutbox} from '../src/work/group-routing-outbox.ts'
import {initializeGroupWorkInputs} from '../src/work/group-work-inputs.ts'
import test,{before,after} from 'node:test'
import assert from 'node:assert/strict'
import {randomUUID} from 'node:crypto'
import {type DigitalRole,type RoleDefinition,isGroupAgentGrantRead} from '@teloa/contract'
import {setupRoleWork,roleFixture,identity,insertRoleRun} from './role-work-test-fixture.ts'
import {RoleService} from '../src/work/roles.ts'
import {TaskService} from '../src/work/tasks.ts'
import {TaskRunService} from '../src/work/task-runs.ts'
import {ObjectConversationService} from '../src/work/object-conversations.ts'
import {RoleWorkEligibilityService} from '../src/work/role-work-eligibility.ts'
import {fixedRoleConfiguration,compatibleRoleVersion,roleAuthorizationVersion} from '../src/work/role-configuration-revisions.ts'
import {RoleLifecycleService,initializeRoleLifecycle} from '../src/work/role-lifecycle.ts'
import {CollaborationService} from '../src/work/collaboration.ts'
import {GroupAgentGrantService} from '../src/work/group-agent-grants.ts'
import {initializeGroupTasks,GroupTaskService} from '../src/work/group-tasks.ts'
import {readRunGroupContext} from '../src/work/task-run-group-context.ts'
let env:Awaited<ReturnType<typeof setupRoleWork>>
before(async()=>{env=await setupRoleWork();await initializeRoleLifecycle(env.pool);await initializeGroupTasks(env.pool);await initializeGroupWorkInputs(env.pool);await initializeGroupRoutingDecisions(env.pool);await initializeGroupRoutingOutbox(env.pool);await initializeBusinessSpaces(env.pool);await initializeProjects(env.pool);await initializeProjectContext(env.pool);await initializeProjectRuntime(env.pool)})
after(async()=>{await env?.close()})
function definition(role:DigitalRole):RoleDefinition{const {id,ownerId,version,state,createdAt,updatedAt,...fields}=role;return fields}
function edit(role:DigitalRole,patch:Partial<RoleDefinition>){return {roleId:role.id,expectedVersion:role.version,expectedProfile:{name:role.name,...role.avatarKey?{avatarKey:role.avatarKey}:{}},fields:{...definition(role),...patch}}}
async function attach(owner:string,taskId:string,role:DigitalRole){
 const sessionId=randomUUID(),conversationId=randomUUID(),inspect=async()=>({ownerId:owner,id:conversationId,sessionId,status:'ready'})
 await new ObjectConversationService(env.pool,inspect,identity.now).change(owner,{requestId:randomUUID(),kind:'task',objectId:taskId,expectedObjectVersion:1,sessionId,expectedLinkVersion:0,action:'link'})
 return {inspect,command:{requestId:randomUUID(),taskId,expectedTaskVersion:1,roleId:role.id,expectedRoleVersion:role.version,sessionId,expectedLinkVersion:1}}
}
test('真实PG：普通配置升级保留在途输入、模型和许可，新工作采用新配置且不重写任务负责人版本',async()=>{
 const f=await workFixture(),roles=new RoleService(env.pool,identity),link=await attach(f.owner,f.taskId,f.role),runs=new TaskRunService(env.pool,identity,link.inspect)
 const run=await runs.prepare(f.owner,link.command,undefined,undefined,undefined,async()=>'original-preset'),lease=await runs.executionAdmission(f.owner,run.id)
 const pending=await new TaskService(env.pool,identity).create(f.owner,{requestId:randomUUID(),fields:{title:'下一项',goal:'新配置',scope:'general'},assignee:{roleId:f.role.id,expectedVersion:1}})
 const change=edit(f.role,{duty:'改为先核对再总结',responsibility:{...f.role.responsibility!,deliveryChecks:['附上来源']},runtimeConfig:{agentPresetId:'new-preset'}})
 const v2=await roles.edit(f.owner,change);assert.equal(v2.version,2);lease.assertCurrent()
 assert.deepEqual(await roles.edit(f.owner,change),v2,'超时重试不生成第二条修订')
 const claimed=await runs.claim(f.owner,{runId:run.id});assert.equal(claimed.dispatch,true);assert.equal(claimed.run.inputText,run.inputText);assert.equal(claimed.run.agentPresetId,run.agentPresetId)
 await runs.record(f.owner,{runId:run.id,sessionId:run.sessionId,nativeRequestId:run.nativeRequestId,evidence:{state:'accepted'}})
 const v3=await roles.edit(f.owner,edit(v2,{duty:'再一次更新说明'}));lease.assertCurrent()
 assert.equal((await runs.executionScope(f.owner,{runId:run.id})).taskId,f.taskId)
 ;(await runs.executionAdmission(f.owner,run.id)).assertCurrent()
 assert.equal((await runs.get(f.owner,{runId:run.id})).inputText,run.inputText)
 const fixed=await fixedRoleConfiguration(env.pool,v3,1);assert.equal(fixed.duty,f.role.duty);assert.deepEqual(fixed.runtimeConfig,f.role.runtimeConfig);assert.equal(await roleAuthorizationVersion(env.pool,v3),1)
 const second=await attach(f.owner,pending.id,v3),nextRuns=new TaskRunService(env.pool,identity,second.inspect)
 assert.equal((await nextRuns.preparationTarget(f.owner,{taskId:pending.id,expectedTaskVersion:1})).roleVersion,3)
 const next=await nextRuns.prepare(f.owner,second.command);assert.equal(next.roleVersion,3);assert.equal(next.roleSnapshot?.duty,v3.duty);assert.equal(next.agentPresetId,'new-preset')
 assert.equal((await env.pool.query('select assignee_role_version from teloa_tasks where id=$1',[pending.id])).rows[0].assignee_role_version,1)
 await assert.rejects(roles.edit(f.owner,edit(v3,{dataScope:'扩大到所有资料'})),{code:'teloa/conflict'})
 assert.equal((await roles.get(f.owner,f.role.id))!.version,3)
})
test('真实PG：群原授权回执和原运行哈希跨普通修订保持，新群工作采用新版本，撤权立即拒绝',async()=>{
 const f=await roleFixture(env.pool,'employee'),roles=new RoleService(env.pool,identity),groups=new CollaborationService(env.pool,identity),grants=new GroupAgentGrantService(env.pool,identity.now)
 const space=await new BusinessSpaceService(env.pool,identity).ensurePersonal(f.owner)
 await BusinessScopeService.ensure(env.pool,f.owner,{scope:'research',title:'研究',kind:'domain',spaceId:space.id})
 const group=await groups.create(f.owner,{requestId:randomUUID(),expectedVersion:0,fields:{name:'兼容工作群',scope:'research',announcement:'',rules:{historyVisibleToNewMembers:true,draftsVisibleInGroup:true,mentionAllAllowed:true},memberRoleIds:[f.role.id]}})
 const grant=await grants.change(f.owner,{requestId:randomUUID(),groupId:group.id,roleId:f.role.id,expectedGroupVersion:group.version,expectedRoleVersion:1,action:'save',resources:[],canPost:true,canAutoRun:true})
 const groupTasks=new GroupTaskService(env.pool,identity,new TaskService(env.pool,identity))
 const makeTask=async()=>{const message=await groups.send(f.owner,{requestId:randomUUID(),groupId:group.id,expectedVersion:group.version,text:'核对本群来源'});return groupTasks.create(f.owner,{requestId:randomUUID(),groupId:group.id,messageId:message.id,expectedGroupVersion:group.version,goal:'核对本群来源',executionMode:'work',trigger:'routed',routingAttemptVersion:1,assignee:{roleId:f.role.id,expectedVersion:1}})}
 const first=await makeTask(),second=await makeTask(),link=await attach(f.owner,first.task.id,f.role)
 const runs=new TaskRunService(env.pool,identity,link.inspect,{allowedTools:['read_evidence'],groupContext:(db,owner,task,role)=>readRunGroupContext(db,owner,task,role,undefined,env.pool)})
 const run=await runs.prepare(f.owner,link.command,undefined,undefined,undefined,async()=>'original-preset'),updated=await roles.edit(f.owner,edit(f.role,{duty:'新版说明'}))
 const current=await grants.get(f.owner,{groupId:group.id,roleId:f.role.id})
 assert.equal(current.status,'active');assert.equal(current.roleVersion,2);assert.equal(current.roleAuthorizationVersion,1);assert.deepEqual(current.grant,grant);assert.equal(isGroupAgentGrantRead(current),true)
 assert.equal((await runs.claim(f.owner,{runId:run.id})).run.inputText,run.inputText)
 await runs.record(f.owner,{runId:run.id,sessionId:run.sessionId,nativeRequestId:run.nativeRequestId,evidence:{state:'accepted'}})
 assert.equal((await readGroupTaskBusinessGrant(env.pool,f.owner,run.sessionId)).scope,'research')
 ;(await runs.executionAdmission(f.owner,run.id)).assertCurrent()
 const later=await attach(f.owner,second.task.id,updated),nextRuns=new TaskRunService(env.pool,identity,later.inspect,{allowedTools:['read_evidence'],groupContext:(db,owner,task,role)=>readRunGroupContext(db,owner,task,role,undefined,env.pool)})
 const next=await nextRuns.prepare(f.owner,later.command,undefined,undefined,undefined,async()=>'original-preset');assert.equal(next.groupContext?.roleVersion,2);assert.equal(next.groupContext?.grantVersion,grant.grantVersion)
 await grants.change(f.owner,{requestId:randomUUID(),groupId:group.id,roleId:f.role.id,expectedGroupVersion:group.version,expectedRoleVersion:2,action:'revoke',resources:[],canPost:false,canAutoRun:false})
 await assert.rejects(runs.executionAdmission(f.owner,run.id),{code:'teloa/forbidden'})
 await assert.rejects(nextRuns.claim(f.owner,{runId:next.id}))
 await assert.rejects(readGroupTaskBusinessGrant(env.pool,f.owner,run.sessionId),{code:'teloa/forbidden'})
})
test('真实PG：停用立即失效，恢复及边界变更形成断点，不能凭同样正文复活旧许可',async()=>{
 const f=await roleFixture(env.pool,'employee'),roles=new RoleService(env.pool,identity),eligibility=new RoleWorkEligibilityService(env.pool),lifecycle=new RoleLifecycleService(env.pool,identity)
 const input={roleId:f.role.id,expectedRoleVersion:1,scope:'general',inputSchema:'teloa.task-run-input/v2' as const,authorization:f.authorization,groupId:null}
 const lease=await eligibility.authorize(f.owner,input),v2=await roles.edit(f.owner,edit(f.role,{duty:'新版'}));lease.assertCurrent()
 const paused=await lifecycle.change(f.owner,{roleId:f.role.id,expectedVersion:2,action:'pause',reason:'停止授权'});assert.throws(lease.assertCurrent)
 await assert.rejects(eligibility.authorize(f.owner,input),{code:'teloa/version-conflict'})
 const resumed=await lifecycle.change(f.owner,{roleId:f.role.id,expectedVersion:paused.role.version,action:'resume',reason:'本人恢复'})
 assert.equal(await compatibleRoleVersion(env.pool,resumed.role,1),false);assert.equal(await roleAuthorizationVersion(env.pool,resumed.role),resumed.role.version)
 const v5=await roles.edit(f.owner,edit(resumed.role,{duty:'再次更新'}));assert.equal(await roleAuthorizationVersion(env.pool,v5),resumed.role.version);assert.equal(await compatibleRoleVersion(env.pool,v5,v2.version),false)
 await assert.rejects(eligibility.authorize(f.owner,input),{code:'teloa/version-conflict'})
})
test('真实PG：历史不完整快照等待收口，未完成任务本身不阻止兼容升级',async()=>{
 const f=await roleFixture(env.pool,'employee'),roles=new RoleService(env.pool,identity),runId=await insertRoleRun(env.pool,f.owner,f.role.id,f.taskId)
 await assert.rejects(roles.edit(f.owner,edit(f.role,{duty:'新说明'})),error=>(error as {details:{reason:string}}).details?.reason==='role-work-outstanding')
 await env.pool.query("update teloa_task_runs set state='ended',evidence=$2 where id=$1",[runId,JSON.stringify({state:'ended',turn:0,messageSeq:1,endSeq:2,reason:'completed'})])
 assert.equal((await roles.edit(f.owner,edit(f.role,{duty:'新说明'}))).version,2)
})
test('真实PG：修订记录不可改写，未记账的变更、跨本人和损坏链不能沿用旧配置',async()=>{
 const f=await roleFixture(env.pool,'employee'),roles=new RoleService(env.pool,identity),v2=await roles.edit(f.owner,edit(f.role,{duty:'第二版'}))
 await assert.rejects(env.pool.query('delete from teloa_role_configuration_revisions where role_id=$1',[f.role.id]),/immutable/)
 await assert.rejects(env.pool.query('update teloa_role_configuration_revisions set compatible=false where role_id=$1',[f.role.id]),/immutable/)
 assert.equal(await compatibleRoleVersion(env.pool,{...v2,ownerId:'another-owner'},1),false)
 assert.equal(await compatibleRoleVersion(env.pool,{...v2,version:3},1),false)
 await assert.rejects(fixedRoleConfiguration(env.pool,{...v2,dataScope:'改写当前边界'},1),{code:'teloa/storage-corrupt'})
 const profile=await roles.updateProfile(f.owner,{roleId:v2.id,expectedVersion:2,expectedProfile:{name:v2.name},profile:{name:'只改联系卡',avatarKey:'researcher'}})
 assert.equal((await fixedRoleConfiguration(env.pool,profile,1)).duty,f.role.duty)
 const v3=await roles.edit(f.owner,edit(profile,{duty:'第三版'}));assert.equal(await roleAuthorizationVersion(env.pool,v3),1)
 const results=await Promise.allSettled(['甲','乙'].map(duty=>roles.edit(f.owner,edit(v3,{duty}))))
 assert.equal(results.filter(x=>x.status==='fulfilled').length,1);assert.equal(results.filter(x=>x.status==='rejected').length,1)
 assert.equal((await env.pool.query('select count(*)::int n from teloa_role_configuration_revisions where role_id=$1',[f.role.id])).rows[0].n,3)
})

async function workFixture(){
 const f=await roleFixture(env.pool,'employee'),task=await new TaskService(env.pool,identity).create(f.owner,{requestId:randomUUID(),fields:{title:'配置并存',goal:'核对证据',scope:'general'},assignee:{roleId:f.role.id,expectedVersion:f.role.version}})
 return {...f,taskId:task.id,authorization:{kind:'task' as const,taskId:task.id,taskContentVersion:1}}
}

test('真实PG：员工普通修订不重建项目上下文，原资料许可仍受实际成员撤回控制',async t=>{
 const f=await workFixture(),roles=new RoleService(env.pool,identity),members=new ProjectEmployeeService(env.pool),sessionId=randomUUID()
 const project=await new ProjectService(env.pool,identity).create(f.owner,{requestId:randomUUID(),fields:{scope:'general',title:'原项目',goal:'核对固定资料',state:'planning',dueDate:null,links:[{kind:'task',id:f.taskId}],references:[]}})
 await members.change(f.owner,{requestId:randomUUID(),projectId:project.id,expectedRevision:0,changes:[{roleId:f.role.id,state:'active'}]})
 await new ProjectContextService(env.pool,identity).mutate(f.owner,{requestId:randomUUID(),projectId:project.id,expectedVersion:0,change:{kind:'save-entry',entryId:null,entryKind:'rule',topic:'固定约束',markdown:'仅核对来源'}})
 const runtime=new ProjectRuntimeService(env.pool,identity,{inspect:async(owner,id)=>{const role=(await roles.get(owner,f.role.id))!;return {sessionId:id,title:'项目员工沟通',scope:'general',scopes:[...role.scopes],kind:'task',taskId:f.taskId,roleKind:role.kind,roleId:role.id,roleVersion:role.version,roleAuthorizationVersion:await roleAuthorizationVersion(env.pool,role),submitted:false,running:false}}})
 t.after(()=>runtime.dispose())
 const first=await runtime.prepare(f.owner,{sessionId,messageId:'first',query:'核对资料'});assert.ok(first)
 await runtime.recordUsed(f.owner,{manifestId:first.manifestId,generation:first.binding.generation,promptHash:'a'.repeat(64),stage:'dispatched'})
 await runtime.ackGeneration(f.owner,{sessionId,generation:first.binding.generation})
 await roles.edit(f.owner,edit(f.role,{duty:'新版处理说明',responsibility:{...f.role.responsibility!,deliveryChecks:['新版交付格式']}}))
 const second=await runtime.prepare(f.owner,{sessionId,messageId:'second',query:'继续核对'});assert.ok(second)
 assert.equal(second.binding.generation,first.binding.generation);assert.equal(second.reset,false);assert.equal(second.text,first.text)
 runtime.assertPreparedCurrentSync(f.owner,first)
 await members.change(f.owner,{requestId:randomUUID(),projectId:project.id,expectedRevision:1,changes:[{roleId:f.role.id,state:'removed'}]})
 assert.throws(()=>runtime.assertPreparedCurrentSync(f.owner,first),{code:'teloa/version-conflict'})
 await assert.rejects(runtime.prepare(f.owner,{sessionId,messageId:'third',query:'继续核对'}),{code:'teloa/forbidden'})
})

test('真实PG：已受理员工沟通保留原配置，旧引用不用于新消息，暂停仍使在途选择失效',async()=>{
 const f=await roleFixture(env.pool,'employee'),roles=new RoleService(env.pool,identity),marker=encodeEmployeeMention({roleId:f.role.id,roleVersion:1})
 const ports={owner:f.owner,role:(id:string)=>roles.get(f.owner,id),configuration:(role:DigitalRole,version:number)=>fixedRoleConfiguration(env.pool,role,version),context:async(sessionId:string)=>({sessionId,scopeId:'general',eligible:true,fingerprint:'actual-context-1'})}
 const selection=await resolveConversationEmployeeMention(ports,'dialogue',marker);assert.ok(selection)
 const updated=await roles.edit(f.owner,edit(f.role,{duty:'新工作使用的新职责'}))
 await selection.assertCurrent();assert.equal(selection.role.duty,f.role.duty);assert.equal(selection.role.version,1)
 await assert.rejects(resolveConversationEmployeeMention(ports,'dialogue',marker),{code:'teloa/version-conflict'})
 const next=await resolveConversationEmployeeMention(ports,'dialogue',encodeEmployeeMention({roleId:f.role.id,roleVersion:updated.version}));assert.ok(next);assert.equal(next.role.duty,updated.duty)
 await roles.updateProfile(f.owner,{roleId:updated.id,expectedVersion:2,expectedProfile:{name:updated.name},profile:{name:'联系卡新名字'}})
 await selection.assertCurrent();await next.assertCurrent()
 await new RoleLifecycleService(env.pool,identity).change(f.owner,{roleId:f.role.id,expectedVersion:2,action:'pause',reason:'立即暂停员工'})
 await assert.rejects(selection.assertCurrent(),{code:'teloa/version-conflict'});await assert.rejects(next.assertCurrent(),{code:'teloa/version-conflict'})
})
