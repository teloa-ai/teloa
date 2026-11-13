import test,{before,after} from 'node:test'
import assert from 'node:assert/strict'
import {randomUUID} from 'node:crypto'
import {PostgreSqlContainer,type StartedPostgreSqlContainer} from '@testcontainers/postgresql'
import type {DigitalRole,RoleDefinition,TeamConfigurationRestoreConfirm} from '@teloa/contract'
import {Pool,stopTestContainer} from './postgres-test-lifecycle.ts'
import {useLocalContainerRuntime} from './testcontainers-env.ts'
import {initializeTeloaDatabase} from '../src/work/initialize-database.ts'
import {RoleService} from '../src/work/roles.ts'
import {RoleLifecycleService} from '../src/work/role-lifecycle.ts'
import {RoleToolGrantService} from '../src/work/role-tool-grants.ts'
import {TeamConfigurationRevisionService} from '../src/work/team-configuration-revisions.ts'
import {TeamConfigurationRestoreService} from '../src/work/team-configuration-restore.ts'
import {testRoleResponsibility} from './role-test-fixture.ts'
import {createTeamConfigurationRestoreHandler} from '../../harness-dsh/src/team-configuration-restore.ts'
import {createTeamConfigurationRestoreApi} from '../../client/ui-workbench/src/client/team-configuration-restore-api.ts'
let pool:Pool,container:StartedPostgreSqlContainer
const identity={id:randomUUID,now:()=>new Date().toISOString()},fields=(name:string,scopes=['SOC']):RoleDefinition=>({name,kind:'employee',scopes,duty:'原职责',dataScope:'原资料',executionScope:'只读',skills:[],knowledge:[],responsibility:testRoleResponsibility})
const definition=(role:DigitalRole):RoleDefinition=>{const {id,ownerId,version,state,createdAt,updatedAt,...fields}=role;return fields}
const edit=(role:DigitalRole,patch:Partial<RoleDefinition>)=>({roleId:role.id,expectedVersion:role.version,expectedProfile:{name:role.name,...role.avatarKey?{avatarKey:role.avatarKey}:{}},fields:{...definition(role),...patch}})
before(async()=>{useLocalContainerRuntime();container=await new PostgreSqlContainer('postgres:17-alpine').start();pool=new Pool({connectionString:container.getConnectionUri(),max:12});await initializeTeloaDatabase(pool)},{timeout:120000})
after(async()=>{await pool?.end();await stopTestContainer(container)})
async function fixture(scopes=['SOC'],state:'active'|'paused'='active'){
 const owner=randomUUID(),actor={ownerId:owner,scopeIds:['SOC','AppSec']},roles=new RoleService(pool,identity),lifecycle=new RoleLifecycleService(pool,identity),history=new TeamConfigurationRevisionService(pool),seal={assertCurrent:()=>{}}
 const service=new TeamConfigurationRestoreService(pool,identity,roles,lifecycle,{authorize:async()=>seal}),a=await roles.create(owner,{requestId:randomUUID(),fields:fields('甲',scopes)},{state}),b=await roles.create(owner,{requestId:randomUUID(),fields:fields('乙',scopes)},{state}),target=(await history.current(actor,{scope:'SOC'})).revision!
 const changedA=await roles.edit(owner,edit(a,{duty:'新职责甲',name:'新版甲'})),changedB=await roles.edit(owner,edit(b,{duty:'新职责乙'}))
 const current=()=>history.current(actor,{scope:'SOC'}),preview=()=>service.preview(actor,{scope:'SOC',version:target.version})
 const confirm=async():Promise<TeamConfigurationRestoreConfirm>=>({scope:'SOC',version:target.version,requestId:randomUUID(),previewHash:(await preview()).previewHash})
 return {owner,actor,roles,lifecycle,history,service,seal,a,b,target,changedA,changedB,current,preview,confirm}
}
test('真实恢复批量员工定义只追加一条完整团队修订，保持身份与历史，原请求可跨重建核对和再次回滚',async()=>{
 const f=await fixture(),before=(await f.current()).revision!,preview=await f.preview();assert.deepEqual(preview.blockers,[]);assert.equal(preview.employees.length,2);assert.ok(preview.employees.every(e=>!e.pause));assert.deepEqual((await f.current()).revision,before,'准备不写配置')
 const command=await f.confirm(),[a,b]=await Promise.all([f.service.confirm(f.actor,command),f.service.confirm(f.actor,command)]);assert.deepEqual(a,b)
 assert.equal(a.result.version,before.version+1);assert.equal(a.result.change.kind,'configuration-restore');assert.deepEqual(a.result.snapshot,f.target.snapshot)
 assert.equal((await f.roles.get(f.owner,f.a.id))!.version,f.changedA.version+1);assert.equal((await f.roles.get(f.owner,f.b.id))!.state,'active');assert.deepEqual(await f.history.get(f.actor,{scope:'SOC',version:f.target.version}),f.target)
 const newService=new TeamConfigurationRestoreService(pool,identity,f.roles,f.lifecycle,{authorize:async()=>f.seal});assert.deepEqual(await newService.confirm(f.actor,command),a)
 const later=await f.roles.edit(f.owner,edit((await f.roles.get(f.owner,f.a.id))!,{duty:'恢复之后继续编辑'})),after=(await f.current()).revision!;assert.deepEqual(await f.service.confirm(f.actor,command),a);assert.deepEqual((await f.current()).revision,after);assert.equal((await f.roles.get(f.owner,later.id))!.duty,'恢复之后继续编辑')
 const forward=await f.service.preview(f.actor,{scope:'SOC',version:before.version}),result=await f.service.confirm(f.actor,{scope:'SOC',version:before.version,requestId:randomUUID(),previewHash:forward.previewHash});assert.deepEqual(result.result.snapshot,before.snapshot)
 await assert.rejects(f.service.confirm(f.actor,{...command,version:before.version}),{code:'teloa/conflict'})
 await assert.rejects(pool.query('delete from teloa_team_configuration_restores where owner_id=$1',[f.owner]),/immutable/)
})
test('并发不同恢复只有一份提交，预览之后的员工状态变化和资料修改都使旧确认失效',async()=>{
 const f=await fixture(),command=await f.confirm(),before=(await f.current()).revision!,results=await Promise.allSettled([f.service.confirm(f.actor,command),f.service.confirm(f.actor,{...command,requestId:randomUUID()})]);assert.equal(results.filter(r=>r.status==='fulfilled').length,1);assert.equal((await f.current()).revision!.version,before.version+1)
 const g=await fixture(),old=await g.confirm(),prior=await g.current();await g.lifecycle.change(g.owner,{roleId:g.changedA.id,expectedVersion:g.changedA.version,action:'pause',reason:'运行授权断点'})
 assert.deepEqual(await g.current(),prior,'暂停不修改配置内容');await assert.rejects(g.service.confirm(g.actor,old),{code:'teloa/version-conflict'});assert.deepEqual(await g.current(),prior)
 const next=await g.confirm();await g.roles.updateProfile(g.owner,{roleId:g.changedB.id,expectedVersion:g.changedB.version,expectedProfile:{name:g.changedB.name},profile:{name:'并发改名'}});await assert.rejects(g.service.confirm(g.actor,next),{code:'teloa/version-conflict'})
})
test('需要改变执行边界的员工在恢复事务中暂停，已暂停和已撤销许可不会复活',async()=>{
 const f=await fixture(['SOC'],'paused'),grants=new RoleToolGrantService(pool,identity.now,async()=>{}),grant=await grants.change(f.owner,{roleId:f.changedA.id,expectedRoleVersion:f.changedA.version,action:'save',rules:[{name:'read_evidence',allowed:[{}]}]})
 await grants.change(f.owner,{roleId:f.changedA.id,expectedRoleVersion:grant.roleVersion,action:'revoke',rules:[]})
 const latest=(await f.roles.get(f.owner,f.changedA.id))!,changed=await f.roles.edit(f.owner,edit(latest,{dataScope:'改后的资料边界'}));await f.lifecycle.change(f.owner,{roleId:changed.id,expectedVersion:changed.version,action:'resume',reason:'核验原安全状态'})
 const preview=await f.preview();assert.deepEqual(preview.blockers,[]);assert.equal(preview.employees.find(e=>e.roleId===f.a.id)!.pause,true)
 const receipt=await f.service.confirm(f.actor,{...await f.confirm(),previewHash:preview.previewHash});assert.deepEqual(receipt.pausedRoleIds,[f.a.id]);assert.equal((await f.roles.get(f.owner,f.a.id))!.state,'paused');assert.equal((await f.roles.get(f.owner,f.b.id))!.state,'paused');assert.equal((await grants.get(f.owner,{roleId:f.a.id})).grant!.state,'revoked')
})
test('共享、在途及本人已归档员工阻止整个恢复',async()=>{
 const {TaskService}=await import('../src/work/tasks.ts')
 const f=await fixture(),extra=await f.roles.create(f.owner,{requestId:randomUUID(),fields:fields('新增员工')}),before=await f.current()
 await new TaskService(pool,identity).create(f.owner,{requestId:randomUUID(),fields:{title:'保留在途工作',goal:'核对事实',scope:'SOC'},assignee:{roleId:extra.id,expectedVersion:extra.version}})
 const preview=await f.preview()
 assert.ok(preview.blockers.some(b=>b.key==='employee-definitions:'+extra.id&&b.code==='employee-work-outstanding'));await assert.rejects(f.service.confirm(f.actor,{...await f.confirm(),previewHash:preview.previewHash}),{code:'teloa/conflict'});assert.deepEqual(await f.current(),before);assert.equal((await f.roles.get(f.owner,extra.id))!.state,'active')
 const g=await fixture(['SOC','AppSec']),shared=await g.preview();assert.equal(shared.blockers.filter(b=>b.code==='shared-employee').length,2);await assert.rejects(g.service.confirm(g.actor,await g.confirm()),{code:'teloa/conflict'})
 const retired=await fixture();await retired.lifecycle.change(retired.owner,{roleId:retired.changedA.id,expectedVersion:retired.changedA.version,action:'retire',reason:'已归档'});assert.ok((await retired.preview()).blockers.some(b=>b.code==='employee-unavailable'))
})
test('恢复历史员工组合沿用原身份，分开核对项目成员、系统小结和员工启用',async()=>{
 const {TaskService}=await import('../src/work/tasks.ts'),{PlanService}=await import('../src/work/plans.ts'),{ProjectService}=await import('../src/work/projects.ts'),{ProjectEmployeeService}=await import('../src/work/project-employees.ts')
 const f=await fixture(),plans=new PlanService(pool,identity),roles=new RoleService(pool,identity,{plans}),lifecycle=new RoleLifecycleService(pool,identity,{plans})
 const service=new TeamConfigurationRestoreService(pool,identity,roles,lifecycle,{authorize:async()=>f.seal}),other=await roles.create(f.owner,{requestId:randomUUID(),fields:fields('另一业务员工',['AppSec'])})
 const otherHistory=await f.history.current(f.actor,{scope:'AppSec'}),extra=await roles.create(f.owner,{requestId:randomUUID(),fields:fields('新增员工')})
 const project=await new ProjectService(pool,identity).create(f.owner,{requestId:randomUUID(),fields:{scope:'SOC',title:'项目',goal:'核对资料',state:'planning',dueDate:null,links:[],references:[]}}),members=new ProjectEmployeeService(pool)
 await members.change(f.owner,{requestId:randomUUID(),projectId:project.id,expectedRevision:0,changes:[{roleId:extra.id,state:'active'}]})
 await members.change(f.owner,{requestId:randomUUID(),projectId:project.id,expectedRevision:1,changes:[{roleId:extra.id,state:'removed'}]})
 const roster=await members.list(f.owner,{projectId:project.id}),target=(await f.current()).revision!
 assert.ok('plans'in target.snapshot&&target.snapshot.plans.some(plan=>plan.source.kind==='system-digest'&&plan.fields.roleId===extra.id))
 const restore=async(version:number)=>{
  const p=await service.preview(f.actor,{scope:'SOC',version});assert.deepEqual(p.blockers,[])
  const request={scope:'SOC',version,requestId:randomUUID(),previewHash:p.previewHash}
  return {preview:p,receipt:await service.confirm(f.actor,request)}
 }
 const older=await restore(f.target.version)
 assert.equal(older.preview.employees.find(e=>e.roleId===extra.id)?.membership,'detach')
 assert.deepEqual(older.receipt.employeeMembership,{attached:[],detached:[extra.id]})
 const detached=(await roles.get(f.owner,extra.id))!;assert.equal(detached.state,'retired')
 const submit=(role:DigitalRole)=>new TaskService(pool,identity).create(f.owner,{requestId:randomUUID(),fields:{title:'新任务',goal:'核对边界',scope:'SOC'},assignee:{roleId:role.id,expectedVersion:role.version}})
 await assert.rejects(submit(detached),{code:'teloa/conflict'})
 const newer=await restore(target.version)
 assert.equal(newer.preview.employees.find(e=>e.roleId===extra.id)?.membership,'attach')
 assert.deepEqual(newer.receipt.employeeMembership,{attached:[extra.id],detached:[]})
 assert.deepEqual(newer.receipt.result.snapshot,target.snapshot)
 const paused=(await roles.get(f.owner,extra.id))!;assert.equal(paused.state,'paused');assert.equal(paused.id,extra.id)
 assert.deepEqual(await members.list(f.owner,{projectId:project.id}),{...roster,rows:roster.rows.map(row=>({...row,roleState:'paused'}))})
 assert.deepEqual(await roles.get(f.owner,other.id),other)
 assert.deepEqual(await f.history.current(f.actor,{scope:'AppSec'}),otherHistory)
 await assert.rejects(submit(paused),{code:'teloa/conflict'})
 const active=(await lifecycle.change(f.owner,{roleId:extra.id,expectedVersion:paused.version,action:'resume',reason:'本人重新核验'})).role
 const task=await submit(active);assert.equal(task.assigneeRoleId,extra.id)
 const planId='plans'in target.snapshot?target.snapshot.plans.find(plan=>plan.fields.roleId===extra.id)!.planId:''
 const plan=await plans.get(f.owner,{planId});assert.ok(plan.triggerRetirement)
 assert.deepEqual(await service.confirm(f.actor,older.receipt.request),older.receipt)
 assert.deepEqual(await roles.get(f.owner,extra.id),active)
})
test('团队新修订或恢复回执写入失败、最终本人确认被撤销时，员工与所有回执原子回滚',async()=>{
 for(const failAt of ['revision','receipt','authorization']){
  const f=await fixture(),command=await f.confirm(),before=await f.current(),original=await f.roles.list(f.owner,{}),counts=async()=>Number((await pool.query('select count(*) from teloa_role_edits e join teloa_roles r on r.id=e.role_id where r.owner_id=$1',[f.owner])).rows[0].count),count=await counts();let valid=true,reached=false
  const wrapped=new Proxy(pool,{get(target,key){if(key==='connect')return async()=>{const db=await target.connect();return new Proxy(db,{get(db,property){if(property==='query')return async(...args:unknown[])=>{const result=await Reflect.apply(db.query,db,args),sql=String(args[0]);if((failAt==='revision'&&sql.startsWith('insert into teloa_team_configuration_revisions'))||((failAt==='receipt'||failAt==='authorization')&&sql.startsWith('insert into teloa_team_configuration_restores'))){reached=true;if(failAt==='authorization')valid=false;else throw Error('injected restoration failure')}return result};const value=Reflect.get(db,property);return typeof value==='function'?value.bind(db):value}})};const value=Reflect.get(target,key);return typeof value==='function'?value.bind(target):value}})
  const service=new TeamConfigurationRestoreService(wrapped,identity,f.roles,f.lifecycle,{authorize:async()=>({assertCurrent(){if(!valid)throw Error('confirmation revoked')}})})
  await assert.rejects(service.confirm(f.actor,command),/injected restoration failure|confirmation revoked/);assert.equal(reached,true);assert.deepEqual(await f.current(),before);assert.deepEqual(await f.roles.list(f.owner,{}),original);assert.equal(await counts(),count);assert.equal((await pool.query('select count(*)::int n from teloa_team_configuration_restores where owner_id=$1',[f.owner])).rows[0].n,0)
  await f.service.confirm(f.actor,command);assert.equal((await f.current()).revision!.version,before.revision!.version+1)
 }
})
test('真实页面 API 经宿主确认恢复，丢回包保留原请求，页面重建不重复执行；拒绝外域和缺少本人确认',async()=>{
 const f=await fixture(),handler=createTeamConfigurationRestoreHandler(f.owner,async()=>f.actor.scopeIds,async()=>f.service);let raw:string|null=null,lose=true
 const journal={read:()=>raw,write:(value:string)=>{raw=value},clear:()=>{raw=null}},call=async(endpoint:string,input:unknown)=>{const result=await handler(endpoint,input,f.seal);if(endpoint.endsWith('/confirm')&&lose){lose=false;throw Error('lost response')}return result}
 const api=createTeamConfigurationRestoreApi(call,f.owner,journal),preview=await api.preview('SOC',f.target.version)
 await assert.rejects(api.confirm(preview),/lost response/);assert.ok(raw);assert.ok(api.pending());const applied=await f.current()
 const rebuilt=createTeamConfigurationRestoreApi(call,f.owner,journal),receipt=await rebuilt.recover('SOC',f.target.version);assert.equal(receipt.result.hash,applied.revision!.hash);assert.deepEqual(await f.current(),applied);assert.equal(raw,null)
 await assert.rejects(handler('team-configuration/restore/preview',{scope:'unowned',version:1},f.seal),{code:'teloa/forbidden'})
 await assert.rejects(handler('team-configuration/restore/preview',{scope:'SOC',version:1,ownerId:'another'},f.seal),{code:'teloa/invalid-input'})
 await assert.rejects(new TeamConfigurationRestoreService(pool,identity,f.roles,f.lifecycle).confirm(f.actor,await f.confirm()),{code:'teloa/forbidden'})
 await assert.rejects(f.service.confirm({ownerId:randomUUID(),scopeIds:['SOC']},await f.confirm()),{code:'teloa/not-found'})
})

test('兼容恢复保留真实在途运行的固定输入、任务、员工记忆与手动项目成员',async()=>{
 const {TaskService}=await import('../src/work/tasks.ts'),{TaskRunService}=await import('../src/work/task-runs.ts'),{ObjectConversationService}=await import('../src/work/object-conversations.ts'),{RoleMemoryService}=await import('../src/work/role-memory.ts'),{ProjectService}=await import('../src/work/projects.ts'),{ProjectEmployeeService}=await import('../src/work/project-employees.ts')
 const f=await fixture(),tasks=new TaskService(pool,identity),task=await tasks.create(f.owner,{requestId:randomUUID(),fields:{title:'保持原执行',goal:'核对资料',scope:'SOC'},assignee:{roleId:f.a.id,expectedVersion:f.changedA.version}}),memories=new RoleMemoryService(pool,identity),human={ownerId:f.owner,kind:'human' as const}
 const candidate=await memories.create(human,{requestId:randomUUID(),roleId:f.a.id,expectedRoleVersion:f.changedA.version,title:'保留原经验',markdown:'此记忆不随团队配置恢复。',source:{kind:'task',id:task.id,version:1},visibility:{kind:'role',scopeIds:['SOC']}})
 await memories.confirm(human,{requestId:randomUUID(),memoryId:candidate.id,expectedStateVersion:1})
 const project=await new ProjectService(pool,identity).create(f.owner,{requestId:randomUUID(),fields:{scope:'SOC',title:'原项目',goal:'核对资料',state:'planning',dueDate:null,links:[],references:[]}}),members=new ProjectEmployeeService(pool)
 await members.change(f.owner,{requestId:randomUUID(),projectId:project.id,expectedRevision:0,changes:[{roleId:f.a.id,state:'active'}]})
 const sessionId=randomUUID(),conversationId=randomUUID(),inspect=async()=>({ownerId:f.owner,id:conversationId,sessionId,status:'ready'})
 await new ObjectConversationService(pool,inspect,identity.now).change(f.owner,{requestId:randomUUID(),kind:'task',objectId:task.id,expectedObjectVersion:1,sessionId,expectedLinkVersion:0,action:'link'})
 const runs=new TaskRunService(pool,identity,inspect),run=await runs.prepare(f.owner,{requestId:randomUUID(),taskId:task.id,expectedTaskVersion:1,roleId:f.a.id,expectedRoleVersion:f.changedA.version,sessionId,expectedLinkVersion:1},undefined,undefined,undefined,async()=>'original-preset'),lease=await runs.executionAdmission(f.owner,run.id)
 const beforeMemory=await memories.list(human,{roleId:f.a.id}),beforeTask=(await pool.query('select * from teloa_tasks where id=$1',[task.id])).rows,beforeMembers=await members.list(f.owner,{projectId:project.id})
 await f.service.confirm(f.actor,await f.confirm());lease.assertCurrent()
 assert.deepEqual(await memories.list(human,{roleId:f.a.id}),beforeMemory);assert.deepEqual((await pool.query('select * from teloa_tasks where id=$1',[task.id])).rows,beforeTask)
 // 名单投影展示当前姓名；成员身份、资格版本和变更时间必须保持原值。
 assert.deepEqual(await members.list(f.owner,{projectId:project.id}),{...beforeMembers,rows:beforeMembers.rows.map(row=>({...row,name:f.a.name}))})
 assert.equal((await f.roles.get(f.owner,f.a.id))!.duty,f.a.duty)
 // 领取本身会推进任务版本；先核对恢复没有改变任务/记忆，再验证旧运行可继续。
 const claimed=await runs.claim(f.owner,{runId:run.id});assert.equal(claimed.dispatch,true);assert.equal(claimed.run.inputText,run.inputText);assert.equal(claimed.run.roleVersion,f.changedA.version);assert.equal(claimed.run.agentPresetId,'original-preset')
})
test('旧运行缺完整快照及预览后新建的不兼容工作阻止整体恢复，不擅自取消任务或暂停员工',async()=>{
 const {TaskService}=await import('../src/work/tasks.ts'),{insertRoleRun}=await import('./role-work-test-fixture.ts')
 const f=await fixture(),task=await new TaskService(pool,identity).create(f.owner,{requestId:randomUUID(),fields:{title:'旧任务',goal:'原工作',scope:'SOC'},assignee:{roleId:f.a.id,expectedVersion:f.changedA.version}}),runId=await insertRoleRun(pool,f.owner,f.a.id,task.id)
 const before=await f.current(),preview=await f.preview();assert.ok(preview.blockers.some(b=>b.code==='employee-work-outstanding'));await assert.rejects(f.service.confirm(f.actor,await f.confirm()),{code:'teloa/conflict'});assert.deepEqual(await f.current(),before);assert.equal((await pool.query('select state from teloa_task_runs where id=$1',[runId])).rows[0].state,'accepted')
 const g=await fixture(['SOC'],'paused'),changed=await g.roles.edit(g.owner,edit(g.changedA,{dataScope:'新边界'})),resumed=await g.lifecycle.change(g.owner,{roleId:g.a.id,expectedVersion:changed.version,action:'resume',reason:'现有工作'})
 const command=await g.confirm();assert.equal((await g.preview()).employees.find(e=>e.roleId===g.a.id)!.pause,true)
 await new TaskService(pool,identity).create(g.owner,{requestId:randomUUID(),fields:{title:'预览后工作',goal:'保留工作',scope:'SOC'},assignee:{roleId:g.a.id,expectedVersion:resumed.role.version}})
 await assert.rejects(g.service.confirm(g.actor,command),{code:'teloa/version-conflict'});assert.equal((await g.roles.get(g.owner,g.a.id))!.state,'active');assert.ok((await g.preview()).blockers.some(b=>b.code==='employee-work-outstanding'))
})
test('后项写入后失去前项员工编辑能力仍使整批回滚',async()=>{
 const {workAccess}=await import('../src/work/work-access.ts'),f=await fixture(),command=await f.confirm(),before=await f.current(),original=await f.roles.list(f.owner,{});let valid=true,writes=0
 workAccess.installPolicy(async request=>({assertCurrent(){if(request.kind==='capability'&&request.ownerId===f.owner&&request.capability==='people'&&request.objectId===f.a.id&&!valid)throw Error('员工编辑许可撤销')}}))
 const roles=new RoleService(pool,identity,undefined,undefined,async()=>{if(++writes===2)valid=false}),service=new TeamConfigurationRestoreService(pool,identity,roles,f.lifecycle,{authorize:async()=>f.seal})
 await assert.rejects(service.confirm(f.actor,command),{code:'teloa/forbidden'});assert.equal(writes,2);assert.deepEqual(await f.current(),before);assert.deepEqual(await f.roles.list(f.owner,{}),original)
})
