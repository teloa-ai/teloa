import test,{before,after} from 'node:test'
import assert from 'node:assert/strict'
import {randomUUID} from 'node:crypto'
import type {DigitalRole,RoleDefinition,TeamConfigurationComposition} from '@teloa/contract'
import {setupRoleWork,identity} from './role-work-test-fixture.ts'
import {testRoleResponsibility} from './role-test-fixture.ts'
import {RoleService} from '../src/work/roles.ts'
import {RoleLifecycleService,initializeRoleLifecycle} from '../src/work/role-lifecycle.ts'
import {RoleToolGrantService,initializeRoleToolGrants} from '../src/work/role-tool-grants.ts'
import {TeamConfigurationRevisionService,beginTeamConfigurationChange,finishTeamConfigurationChange} from '../src/work/team-configuration-revisions.ts'
import {teamConfigurationHash} from '../src/work/team-configuration-composition.ts'
import {lockBusinessConfiguration} from '../src/work/business-configuration-lock.ts'
import {createTeamConfigurationHandler} from '../../harness-dsh/src/team-configuration.ts'
import {createTeamConfigurationApi} from '../../client/ui-workbench/src/client/team-configuration-api.ts'

let env:Awaited<ReturnType<typeof setupRoleWork>>
before(async()=>{env=await setupRoleWork();await initializeRoleLifecycle(env.pool);await initializeRoleToolGrants(env.pool)},{timeout:120000})
after(async()=>{await env?.close()})
const fields=(scopes=['SOC']):RoleDefinition=>({name:'分析员',kind:'employee',scopes,duty:'核对资料',dataScope:'本人授权的资料',executionScope:'只读',skills:[],knowledge:[],responsibility:testRoleResponsibility})
const definition=(role:DigitalRole):RoleDefinition=>{const {id,ownerId,version,state,createdAt,updatedAt,...fields}=role;return fields}
const edit=(role:DigitalRole,patch:Partial<RoleDefinition>)=>({roleId:role.id,expectedVersion:role.version,expectedProfile:{name:role.name,...role.avatarKey?{avatarKey:role.avatarKey}:{}},fields:{...definition(role),...patch}})
function employees(snapshot:TeamConfigurationComposition){assert.equal(snapshot.format,'teloa.team-configuration/v3');if(snapshot.format!=='teloa.team-configuration/v3')throw Error('missing employees');return snapshot.employees}
function services(owner=randomUUID()){
 const actor={ownerId:owner,scopeIds:['SOC','AppSec','general']},roles=new RoleService(env.pool,identity),history=new TeamConfigurationRevisionService(env.pool)
 return {owner,actor,roles,history,current:(scope='SOC')=>history.current(actor,{scope}),create:(scopes=['SOC'],state:'active'|'paused'='active')=>roles.create(owner,{requestId:randomUUID(),fields:fields(scopes)},{state})}
}
test('真实PG：独立员工创建、资料修改和职责修订固定完整定义，回执及无变化资料不重复记账',async()=>{
 const f=services(),request={requestId:randomUUID(),fields:fields()},role=await f.roles.create(f.owner,request)
 const first=(await f.current()).revision!;assert.equal(first.version,1);assert.equal(first.change.requestId,request.requestId);assert.deepEqual(employees(first.snapshot),[{roleId:role.id,definition:definition(role)}])
 await f.roles.create(f.owner,request);assert.equal((await f.current()).revision?.version,1)
 const profile={roleId:role.id,expectedVersion:role.version,expectedProfile:{name:role.name},profile:{name:'资料分析员',avatarKey:'researcher'}}
 const renamed=await f.roles.updateProfile(f.owner,profile),second=(await f.current()).revision!
 assert.equal(renamed.version,role.version);assert.equal(second.version,2);assert.equal(second.change.kind,'employee-profile');assert.equal(employees(second.snapshot)[0]?.definition.name,'资料分析员')
 await f.roles.updateProfile(f.owner,profile);assert.deepEqual((await f.current()).revision,second)
 const command=edit(renamed,{duty:'先核对来源，再给出摘要',runtimeConfig:{agentPresetId:'research'}}),saved=await f.roles.edit(f.owner,command),third=(await f.current()).revision!
 assert.equal(third.version,3);assert.equal(third.change.kind,'employee-edit');assert.deepEqual(employees(third.snapshot)[0]?.definition,definition(saved));assert.equal((await f.current()).matchesCurrent,true)
 assert.deepEqual(await f.roles.edit(f.owner,command),saved);assert.deepEqual((await f.current()).revision,third)
 assert.deepEqual(await f.history.get(f.actor,{scope:'SOC',version:1}),first)
 const api=createTeamConfigurationApi(createTeamConfigurationHandler(f.owner,async()=>f.actor.scopeIds,async()=>f.history),f.owner)
 assert.deepEqual(await api.get('SOC',3),third);const page=await api.history('SOC');assert.equal(page.items[0]?.employees,1);assert.ok(page.items[0]?.coverage.some(item=>item==='employee-definitions'))
 const comparison=await api.compare('SOC',1);assert.deepEqual(comparison.target,first);assert.deepEqual(comparison.current,third.snapshot);assert.equal(comparison.currentRevisionHash,third.hash);assert.equal(comparison.matchesCurrentRevision,true)
 assert.equal(comparison.differences.length,1);assert.equal(comparison.differences[0]?.layer,'employee-definitions');assert.equal(comparison.differences[0]?.action,'replace');assert.deepEqual(comparison.unrecordedLayers,['application-connections','package-instances','automation-definitions','application-adoptions'])
 assert.deepEqual((await api.compare('SOC',3)).differences,[]);assert.deepEqual(await f.current(),{revision:third,matchesCurrent:true},'比较不增加修订或改变定义')
 assert.ok(page.items.every(item=>!('snapshot' in item)));assert.equal((await f.current('AppSec')).revision,null)
 await f.roles.ensurePersonalTwin(f.owner);assert.equal((await f.current('general')).revision,null,'个人分身不计为团队员工')
})
test('真实PG：比较在同一MVCC快照读取当前定义和修订头，不混合并发提交；未记账变更按实际状态展示',async()=>{
 const f=services(),role=await f.create(),initial=(await f.current()).revision!,db=await env.pool.connect()
 try{
  await db.query('begin isolation level repeatable read read only');await db.query('select count(*) from teloa_team_configuration_heads where owner_id=$1',[f.owner])
  const changed=await f.roles.edit(f.owner,edit(role,{duty:'并发提交的新职责'})),latest=(await f.current()).revision!
  const prior=await f.history.compareInTransaction(db,f.actor,{scope:'SOC',version:1})
  assert.deepEqual(prior.current,initial.snapshot);assert.equal(prior.currentRevisionHash,initial.hash);assert.equal(prior.matchesCurrentRevision,true);assert.deepEqual(prior.differences,[])
  await db.query('commit')
  const actual=await f.history.compare(f.actor,{scope:'SOC',version:1});assert.deepEqual(actual.current,latest.snapshot);assert.equal(actual.currentRevisionHash,latest.hash);assert.equal(actual.differences.length,1)
  await env.pool.query("update teloa_roles set definition=jsonb_set(definition,'{duty}',to_jsonb($2::text)) where id=$1",[changed.id,'历史外的实际配置'])
  const drift=await f.history.compare(f.actor,{scope:'SOC',version:2});assert.equal(drift.matchesCurrentRevision,false);assert.equal(drift.currentRevisionHash,latest.hash);assert.equal(drift.differences.length,1);assert.equal(employees(drift.current)[0]!.definition.duty,'历史外的实际配置')
  await assert.rejects(f.history.compare({ownerId:randomUUID(),scopeIds:['SOC']},{scope:'SOC',version:1}),{code:'teloa/not-found'})
  await assert.rejects(f.history.compare({ownerId:f.owner,scopeIds:['AppSec']},{scope:'SOC',version:1}),{code:'teloa/forbidden'})
 }finally{await db.query('rollback');db.release()}
})
test('真实PG：暂停、撤销工具及恢复不改变配置历史，后续编辑仍不包含状态或授权',async()=>{
 const f=services(),role=await f.create(),initial=await f.current(),lifecycle=new RoleLifecycleService(env.pool,identity)
 const paused=(await lifecycle.change(f.owner,{roleId:role.id,expectedVersion:role.version,action:'pause',reason:'停止工作'})).role
 const grants=new RoleToolGrantService(env.pool,identity.now,async()=>{}),granted=await grants.change(f.owner,{roleId:role.id,expectedRoleVersion:paused.version,action:'save',rules:[{name:'read_evidence',allowed:[{}]}]})
 const revoked=await grants.change(f.owner,{roleId:role.id,expectedRoleVersion:granted.roleVersion,action:'revoke',rules:[]})
 assert.deepEqual(await f.current(),initial)
 const resumed=(await lifecycle.change(f.owner,{roleId:role.id,expectedVersion:revoked.roleVersion,action:'resume',reason:'重新启用'})).role
 assert.deepEqual(await f.current(),initial,'运行与授权版本推进不产生配置漂移')
 const saved=await f.roles.edit(f.owner,edit(resumed,{duty:'更新说明'})),current=await f.current()
 assert.equal(current.revision?.version,2);assert.equal((await grants.get(f.owner,{roleId:role.id})).grant?.state,'revoked')
 assert.equal(saved.state,'active');const snapshot=employees(current.revision!.snapshot)[0]!
 assert.deepEqual(Object.keys(snapshot).sort(),['definition','roleId']);assert.deepEqual(snapshot.definition,definition(saved))
 const retired=await lifecycle.change(f.owner,{roleId:saved.id,expectedVersion:saved.version,action:'retire',reason:'保留历史'})
 assert.equal(retired.role.state,'retired');assert.deepEqual(await f.current(),current,'归档仍保留定义，不把旧配置视为重新在岗')
})
test('真实PG：员工范围和能力选择变更同时修订移出及加入的业务，其他员工定义保持不变',async()=>{
 const f=services(),role=await f.create(['SOC'],'paused'),other=await f.create(['general'],'paused'),unchanged=await f.current('general')
 const changed=await f.roles.edit(f.owner,edit(role,{scopes:['AppSec'],skills:['research-brief'],dataScope:'仅核对应用资料'}))
 assert.deepEqual(employees((await f.current()).revision!.snapshot),[])
 assert.deepEqual(employees((await f.current('AppSec')).revision!.snapshot),[{roleId:role.id,definition:definition(changed)}])
 assert.equal((await f.current()).revision?.change.requestId,(await f.current('AppSec')).revision?.change.requestId)
 assert.deepEqual(await f.current('general'),unchanged);assert.deepEqual(await f.roles.get(f.owner,other.id),other)
 assert.deepEqual(await f.history.current({ownerId:randomUUID(),scopeIds:['SOC']},{scope:'SOC'}),{revision:null,matchesCurrent:false})
 await assert.rejects(f.history.get({ownerId:f.owner,scopeIds:['AppSec']},{scope:'SOC',version:1}),{code:'teloa/forbidden'})
})
test('真实PG：跨范围员工修订记账失败，员工、编辑回执和所有团队历史一起回滚',async()=>{
 const f=services(),role=await f.create(['SOC','AppSec'],'paused'),before=await Promise.all(['SOC','AppSec'].map(f.current)),command=edit(role,{duty:'跨域核对'})
 await env.pool.query(`create function reject_employee_team_change() returns trigger language plpgsql as $$ begin if new.owner_id='${f.owner}' and new.scope='SOC' and new.change->>'kind'='employee-edit' then raise exception 'injected employee journal failure'; end if; return new; end $$;
  create trigger reject_employee_team_change before insert on teloa_team_configuration_revisions for each row execute function reject_employee_team_change()`)
 try{await assert.rejects(f.roles.edit(f.owner,command),/injected employee journal failure/)}finally{await env.pool.query('drop trigger reject_employee_team_change on teloa_team_configuration_revisions; drop function reject_employee_team_change()')}
 assert.deepEqual(await f.roles.get(f.owner,role.id),role);assert.equal((await env.pool.query('select count(*)::int count from teloa_role_edits where role_id=$1',[role.id])).rows[0].count,0)
 assert.deepEqual(await Promise.all(['SOC','AppSec'].map(f.current)),before)
 await f.roles.edit(f.owner,command);for(const scope of ['SOC','AppSec']){const after=await f.current(scope);assert.equal(after.revision?.version,2);assert.equal(after.matchesCurrent,true)}
})
test('真实PG：并发员工编辑在团队锁后串行，最终组合同时包含两位员工的新定义',async()=>{
 const f=services(),a=await f.create(),b=await f.create(),before=(await f.current()).revision!,blocker=await env.pool.connect()
 let pending:Promise<DigitalRole[]>|undefined
 try{
  await blocker.query('begin');await lockBusinessConfiguration(blocker,f.owner,'SOC')
  const pid=(await blocker.query('select pg_backend_pid() pid')).rows[0].pid
  pending=Promise.all([f.roles.edit(f.owner,edit(a,{duty:'核对A'})),f.roles.edit(f.owner,edit(b,{duty:'核对B'}))]);void pending.catch(()=>{})
  const deadline=Date.now()+10000;let waiting=0
  while(Date.now()<deadline){waiting=(await env.pool.query('select count(*)::int count from pg_stat_activity where $1=any(pg_blocking_pids(pid))',[pid])).rows[0].count;if(waiting>=2)break;await new Promise(resolve=>setTimeout(resolve,10))}
  assert.ok(waiting>=2,'两笔编辑实际等待同一业务配置锁');await blocker.query('commit')
  const saved=await pending,current=await f.current();assert.equal(current.revision?.version,before.version+2);assert.equal(current.matchesCurrent,true)
  assert.deepEqual(employees(current.revision!.snapshot),saved.map(role=>({roleId:role.id,definition:definition(role)})).sort((a,b)=>a.roleId<b.roleId?-1:1))
 }finally{await blocker.query('rollback');blocker.release();await pending?.catch(()=>{})}
})
test('真实PG：旧v1保留原摘要和覆盖范围，首次员工写入追加v3观察基线及新配置',async()=>{
 const f=services(),snapshot={format:'teloa.team-configuration/v1' as const,packages:[],skills:[],businessConfiguration:null},body={ownerId:f.owner,scope:'SOC',version:1,parentHash:null,snapshot,snapshotHash:teamConfigurationHash(snapshot),change:{kind:'observed' as const,requestId:null},createdAt:identity.now()},hash=teamConfigurationHash(body)
 await env.pool.query('insert into teloa_team_configuration_revisions values($1,$2,1,null,$3,$4,$5,$6,$7)',[f.owner,'SOC',JSON.stringify(snapshot),body.snapshotHash,JSON.stringify(body.change),hash,body.createdAt])
 await env.pool.query('insert into teloa_team_configuration_heads values($1,$2,1,$3)',[f.owner,'SOC',hash])
 assert.equal((await f.current()).matchesCurrent,false);const first=await f.history.get(f.actor,{scope:'SOC',version:1});assert.equal(first.hash,hash)
 const role=await f.create(),baseline=await f.history.get(f.actor,{scope:'SOC',version:2}),current=await f.current()
 assert.equal(baseline.change.kind,'observed');assert.deepEqual(employees(baseline.snapshot),[]);assert.equal(current.revision?.version,3);assert.equal(employees(current.revision!.snapshot)[0]?.roleId,role.id)
 assert.deepEqual(await f.history.get(f.actor,{scope:'SOC',version:1}),first)
 const api=createTeamConfigurationApi(createTeamConfigurationHandler(f.owner,async()=>f.actor.scopeIds,async()=>f.history),f.owner),history=await api.history('SOC')
 assert.equal(history.items[0]?.employees,1);assert.equal(history.items[2]?.employees,undefined);assert.deepEqual(history.items[2]?.coverage,['package-layout','skill-adoptions','business-configuration'])
 assert.equal((await api.get('SOC',1)).snapshot.format,'teloa.team-configuration/v1')
 const comparison=await api.compare('SOC',1);assert.deepEqual(comparison.differences,[]);assert.ok(comparison.unrecordedLayers.includes('employee-definitions'),'没有记录员工的旧历史不能推导为删除当前员工')
})
test('真实PG：嵌套员工写入拒绝外层未锁的业务范围，不晚取第二把域锁或留下中间修订',async()=>{
 const f=services(),role=await f.create(['AppSec'],'paused'),before=await f.current('AppSec'),db=await env.pool.connect(),blocker=await env.pool.connect()
 try{
  await blocker.query('begin');await lockBusinessConfiguration(blocker,f.owner,'AppSec')
  await db.query("begin; set local lock_timeout='1s'")
  const outer=await beginTeamConfigurationChange(db,f.owner,['SOC'])
  await assert.rejects(f.roles.editInTransaction(db,f.owner,edit(role,{duty:'越过已准备范围'}),outer),{code:'teloa/version-conflict'})
  await assert.rejects(finishTeamConfigurationChange(blocker,outer,{kind:'employee-edit',requestId:randomUUID()},identity.now()),{code:'teloa/version-conflict'},'不能借另一连接提交外层变更')
  await db.query('rollback')
 }finally{await db.query('rollback');await blocker.query('rollback');db.release();blocker.release()}
 assert.deepEqual(await f.current('AppSec'),before);assert.equal((await f.current()).revision,null);assert.deepEqual(await f.roles.get(f.owner,role.id),role)
})
