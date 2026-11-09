import test,{before,after} from 'node:test'
import assert from 'node:assert/strict'
import {randomUUID} from 'node:crypto'
import {PostgreSqlContainer,type StartedPostgreSqlContainer} from '@testcontainers/postgresql'
import type {TeamConfigurationRevision} from '@teloa/contract'
import {Pool,stopTestContainer} from './postgres-test-lifecycle.ts'
import {useLocalContainerRuntime} from './testcontainers-env.ts'
import {initializeTeloaDatabase} from '../src/work/initialize-database.ts'
import {RoleService} from '../src/work/roles.ts'
import {RoleLifecycleService} from '../src/work/role-lifecycle.ts'
import {RoleToolGrantService} from '../src/work/role-tool-grants.ts'
import {RoleDelegationService} from '../src/work/role-delegations.ts'
import {PlanService,type PersistentPlan} from '../src/work/plans.ts'
import {IndustryPlanService} from '../src/work/industry-plans.ts'
import {IndustryPlanSource} from '../src/work/industry-plan-source.ts'
import {IndustryWorkSource} from '../src/work/industry-work-source.ts'
import {MarketContentStore} from '../src/market/content-store.ts'
import {IndustryLoadService} from '../src/work/industry-loads.ts'
import {createIndustryLoadSource} from '../src/work/industry-load-source.ts'
import {IndustryRoleService} from '../src/work/industry-roles.ts'
import {IndustryRoleSource} from '../src/work/industry-role-source.ts'
import {TeamConfigurationRevisionService} from '../src/work/team-configuration-revisions.ts'
import {TeamConfigurationRestoreService} from '../src/work/team-configuration-restore.ts'
import {lockBusinessConfiguration} from '../src/work/business-configuration-lock.ts'
import {testRoleResponsibility} from './role-test-fixture.ts'
import {ownerAuthority} from './role-work-test-fixture.ts'
import {createTeamConfigurationHandler} from '../../harness-dsh/src/team-configuration.ts'
import {createTeamConfigurationApi} from '../../client/ui-workbench/src/client/team-configuration-api.ts'

let pool:Pool,container:StartedPostgreSqlContainer
const identity={id:randomUUID,now:()=>new Date().toISOString()},trigger={kind:'schedule' as const,cadence:'daily' as const,weekday:1 as const,time:'09:00',timezone:'Asia/Singapore' as const}
before(async()=>{useLocalContainerRuntime();container=await new PostgreSqlContainer('postgres:17-alpine').start();pool=new Pool({connectionString:container.getConnectionUri(),max:8});await initializeTeloaDatabase(pool)},{timeout:120000})
after(async()=>{await pool?.end();await stopTestContainer(container)})
const roleFields={name:'计划核对员',kind:'employee' as const,scopes:['SOC'],duty:'核对资料',dataScope:'明确资料',executionScope:'只读',skills:[],knowledge:[],responsibility:testRoleResponsibility,runtimeConfig:{agentPresetId:'worker'}}
function selected(revision:TeamConfigurationRevision){if(!('plans' in revision.snapshot))throw Error('missing plan definitions');return revision.snapshot.plans}
async function fixture(auto=false,state:'active'|'paused'='active'){
 const owner=randomUUID(),history=new TeamConfigurationRevisionService(pool),actor={ownerId:owner,scopeIds:['SOC','AppSec','general']},plans=new PlanService(pool,identity,undefined,ownerAuthority),ports=auto?{plans}:undefined,roles=new RoleService(pool,identity,ports),role=await roles.create(owner,{requestId:randomUUID(),fields:roleFields},{state})
 const fields={title:'每日资料核对',goal:'生成简报',scope:'SOC',dataScope:'明确资料',delivery:'带来源简报',roleId:role.id,expectedRoleVersion:role.version,trigger,notificationPolicy:'attention' as const},request={requestId:randomUUID(),fields,source:{kind:'manual' as const}}
 return {owner,history,actor,roles,role,plans,request,current:()=>history.current(actor,{scope:'SOC'}),lifecycle:new RoleLifecycleService(pool,identity,ports)}
}
const edit=(plan:PersistentPlan,title='修改后的核对')=>({requestId:randomUUID(),planId:plan.id,expectedVersion:plan.version,expectedConfigVersion:plan.configVersion,action:'update',fields:{title,goal:plan.goal,dataScope:plan.dataScope,delivery:plan.delivery,trigger:plan.trigger,notificationPolicy:plan.notificationPolicy}})

test('手工计划创建编辑原子记录配置，状态及请求重放不新增团队修订',async()=>{
 const f=await fixture(),before=(await f.current()).revision!,plan=await f.plans.create(f.owner,f.request),created=(await f.current()).revision!
 assert.equal(created.version,before.version+1);assert.equal(created.change.kind,'plan-create');assert.equal(selected(created)[0]!.planId,plan.id)
 await assert.rejects(pool.query('delete from teloa_plans where id=$1',[plan.id]),{code:'23503',constraint:'teloa_team_configuration_plan'},'尚无运行游标时，配置历史自身也必须保留计划身份')
 await f.plans.create(f.owner,f.request);assert.deepEqual((await f.current()).revision,created)
 const command=edit(plan),updated=await f.plans.change(f.owner,command),changed=(await f.current()).revision!
 assert.equal(changed.version,created.version+1);assert.equal(selected(changed)[0]!.fields.title,updated.title);assert.equal(selected(created)[0]!.fields.title,plan.title)
 await f.plans.change(f.owner,command);assert.deepEqual((await f.current()).revision,changed)
 const active=await f.plans.change(f.owner,{requestId:randomUUID(),planId:updated.id,expectedVersion:updated.version,action:'enable'}),paused=await f.plans.change(f.owner,{requestId:randomUUID(),planId:active.id,expectedVersion:active.version,action:'pause'})
 await f.plans.change(f.owner,{requestId:randomUUID(),planId:paused.id,expectedVersion:paused.version,action:'archive',note:'保留历史'})
 assert.deepEqual((await f.current()).revision,changed);assert.equal((await f.current()).matchesCurrent,true)
 assert.deepEqual(await f.history.get(f.actor,{scope:'SOC',version:created.version}),created)
 const api=createTeamConfigurationApi(createTeamConfigurationHandler(f.owner,async()=>f.actor.scopeIds,async()=>f.history),f.owner)
 assert.equal((await api.history('SOC')).items[0]!.plans,1);assert.deepEqual(await api.get('SOC',changed.version),changed)
 await pool.query('delete from teloa_plan_changes where plan_id=$1',[plan.id])
 await assert.rejects(pool.query('delete from teloa_plans where id=$1',[plan.id]),{code:'23503'})
 await assert.rejects(pool.query('delete from teloa_team_configuration_plan_refs where owner_id=$1',[f.owner]),/immutable/)
})
test('每日小结随招聘一次记账，暂停复岗不改配置，首次复岗才建计划也不留下中间修订',async()=>{
 const f=await fixture(true),created=(await f.current()).revision!;assert.equal(created.version,1);assert.equal(selected(created).length,1);assert.equal(selected(created)[0]!.source.kind,'system-digest')
 const paused=(await f.lifecycle.change(f.owner,{roleId:f.role.id,expectedVersion:f.role.version,action:'pause',reason:'暂停'})).role
 await f.lifecycle.change(f.owner,{roleId:paused.id,expectedVersion:paused.version,action:'resume',reason:'继续'});assert.deepEqual((await f.current()).revision,created)
 const plan=(await f.plans.list(f.owner,{}))[0]!,command=edit(plan,plan.title);command.fields.trigger={...plan.trigger,time:'22:30'}
 await f.plans.change(f.owner,command);assert.equal(selected((await f.current()).revision!)[0]!.fields.trigger.time,'22:30')
 const g=await fixture(true,'paused'),before=(await g.current()).revision!;assert.deepEqual(selected(before),[])
 await g.lifecycle.change(g.owner,{roleId:g.role.id,expectedVersion:g.role.version,action:'resume',reason:'首次启用'})
 const current=await g.current();assert.equal(current.revision!.version,before.version+1);assert.equal(selected(current.revision!).length,1);assert.equal(current.matchesCurrent,true)
})
test('长期策略只记录触发及额度意图，更新授权控制身份不产生伪配置变更',async()=>{
 const f=await fixture(false,'paused'),granted=await new RoleToolGrantService(pool,identity.now,async()=>{}).change(f.owner,{roleId:f.role.id,expectedRoleVersion:f.role.version,action:'save',rules:[{name:'read_evidence',allowed:[{}]}]})
 const role=(await f.lifecycle.change(f.owner,{roleId:f.role.id,expectedVersion:granted.roleVersion,action:'resume',reason:'配置就绪'})).role
 await new RoleDelegationService(pool,identity,ownerAuthority).change(f.owner,{requestId:randomUUID(),roleId:role.id,expectedRoleVersion:role.version,expectedVersion:null,action:'save',fields:{scope:'SOC',allowedTools:['read_evidence'],knowledgeIds:[],memoryViewId:null,groupIds:[],safeRecovery:false}})
 const plan=await f.plans.create(f.owner,{...f.request,fields:{...f.request.fields,expectedRoleVersion:role.version}}),configuration={completion:{kind:'manual'},triggers:[{kind:'schedule',schedule:trigger}],budget:{maxGoalRounds:32,maxTokens:2000,maxElapsedMs:600000,maxConcurrent:1,maxRetries:3,stagnationRounds:3,money:null},overlap:'forbid',missed:'coalesce',safeRecovery:false}
 const command={requestId:randomUUID(),planId:plan.id,expectedVersion:plan.version,expectedConfigVersion:plan.configVersion,configuration},configured=await f.plans.configureWorkConfirmed(f.owner,command),first=(await f.current()).revision!
 assert.equal(first.change.kind,'plan-configuration');assert.equal(selected(first)[0]!.work!.budget.maxTokens,2000)
 const next=await f.plans.configureWorkConfirmed(f.owner,{...command,requestId:randomUUID(),expectedVersion:configured.version,expectedConfigVersion:configured.configVersion})
 assert.notEqual(next.workDefinition!.definitionControlId,configured.workDefinition!.definitionControlId);assert.equal(next.workDefinition!.budgetAccountId,configured.workDefinition!.budgetAccountId)
 assert.deepEqual((await f.current()).revision,first,'仅重新确认授权和控制身份不修改采用意图')
 await pool.query("update teloa_work_controls set state='paused',generation=generation+1 where owner_id=$1 and id=$2",[f.owner,next.workDefinition!.definitionControlId]);assert.equal((await f.current()).matchesCurrent,true)
 const encoded=JSON.stringify(selected(first));for(const key of ['state','authorization','authorizationVersion','definitionControlId','budgetAccountId','roleVersion','configVersion'])assert.ok(!encoded.includes('"'+key+'"'),key)
 const updated=await f.plans.configureWorkConfirmed(f.owner,{...command,requestId:randomUUID(),expectedVersion:next.version,expectedConfigVersion:next.configVersion,configuration:{...configuration,budget:{...configuration.budget,maxTokens:3000}}})
 assert.equal(updated.workDefinition!.budgetAccountId,next.workDefinition!.budgetAccountId);assert.equal((await f.current()).revision!.version,first.version+1)
})
test('已有每日小结的暂停复岗不等待团队配置锁，也不读取或追加配置快照',async()=>{
 const f=await fixture(true),initial=await f.current(),paused=(await f.lifecycle.change(f.owner,{roleId:f.role.id,expectedVersion:f.role.version,action:'pause',reason:'暂缓'})).role
 const blocker=await pool.connect(),bounded=new Pool({connectionString:container.getConnectionUri(),options:'-c lock_timeout=1500'})
 try{
  await blocker.query('begin');await lockBusinessConfiguration(blocker,f.owner,'SOC')
  const plans=new PlanService(bounded,identity),lifecycle=new RoleLifecycleService(bounded,identity,{plans})
  const resumed=await lifecycle.change(f.owner,{roleId:paused.id,expectedVersion:paused.version,action:'resume',reason:'继续'})
  await lifecycle.change(f.owner,{roleId:resumed.role.id,expectedVersion:resumed.role.version,action:'pause',reason:'再暂停'})
  assert.deepEqual(await f.current(),initial)
 }finally{await blocker.query('rollback');blocker.release();await bounded.end()}
})
test('记账失败和写入历史后撤销确认都回滚计划与回执',async()=>{
 const f=await fixture(),before=await f.current()
 await pool.query(`create function reject_plan_revision() returns trigger language plpgsql as $$ begin if new.owner_id='${f.owner}' and new.change->>'kind'='plan-create' then raise exception 'injected plan revision failure'; end if;return new;end $$;create trigger reject_plan_revision before insert on teloa_team_configuration_revisions for each row execute function reject_plan_revision()`)
 try{await assert.rejects(f.plans.create(f.owner,f.request),/injected plan revision failure/)}finally{await pool.query('drop trigger reject_plan_revision on teloa_team_configuration_revisions;drop function reject_plan_revision()')}
 assert.deepEqual(await f.current(),before);assert.deepEqual(await f.plans.list(f.owner,{}),[])
 let valid=true,reached=false
 const wrapped=new Proxy(pool,{get(target,key){if(key==='connect')return async()=>{const db=await target.connect();return new Proxy(db,{get(db,property){if(property==='query')return async(...args:unknown[])=>{const result=await Reflect.apply(db.query,db,args);if(String(args[0]).startsWith('insert into teloa_team_configuration_revisions')){reached=true;valid=false}return result};const value=Reflect.get(db,property);return typeof value==='function'?value.bind(db):value}})};const value=Reflect.get(target,key);return typeof value==='function'?value.bind(target):value}})
 const plans=new PlanService(wrapped,identity,undefined,{authorize:async()=>({assertCurrent(){if(!valid)throw Error('owner confirmation revoked')}})})
 await assert.rejects(plans.createConfirmed(f.owner,f.request),/owner confirmation revoked/);assert.equal(reached,true);assert.deepEqual(await f.current(),before);assert.deepEqual(await f.plans.list(f.owner,{}),[])
 await f.plans.create(f.owner,f.request);assert.equal((await f.current()).revision!.version,before.revision!.version+1)
})
test('配置写入先等团队锁，当前定义损坏不影响固定历史或其他本人',async()=>{
 const f=await fixture(),plan=await f.plans.create(f.owner,f.request),before=(await f.current()).revision!,blocker=await pool.connect();let pending:Promise<PersistentPlan>|undefined
 try{
  await blocker.query('begin');await lockBusinessConfiguration(blocker,f.owner,'SOC');const pid=(await blocker.query('select pg_backend_pid() pid')).rows[0].pid
  pending=f.plans.change(f.owner,edit(plan));const deadline=Date.now()+10000;let waiting=false
  while(Date.now()<deadline){waiting=(await pool.query('select exists(select 1 from pg_stat_activity where $1=any(pg_blocking_pids(pid))) waiting',[pid])).rows[0].waiting;if(waiting)break;await new Promise(resolve=>setTimeout(resolve,10))}
  assert.ok(waiting);assert.equal((await f.plans.get(f.owner,{planId:plan.id})).title,plan.title);await blocker.query('commit');await pending
 }finally{await blocker.query('rollback');blocker.release();await pending?.catch(()=>{})}
 const current=(await f.current()).revision!,g=await fixture(),other=await g.current()
 await pool.query("update teloa_plans set definition=definition||'{\"unknownField\":true}'::jsonb where id=$1",[plan.id]);await assert.rejects(f.current(),{code:'teloa/storage-corrupt'})
 assert.deepEqual(await f.history.get(f.actor,{scope:'SOC',version:before.version}),before);assert.deepEqual(await f.history.get(f.actor,{scope:'SOC',version:current.version}),current);assert.deepEqual(await g.current(),other)
})

test('包内计划保留原始工作来源，修改和卸载后历史与来源均可读',async()=>{
 const owner=randomUUID(),enc=new TextEncoder(),market=new MarketContentStore(pool,identity),plans=new PlanService(pool,identity,market),loads=new IndustryLoadService(pool,identity,createIndustryLoadSource(market),plans),history=new TeamConfigurationRevisionService(pool),actor={ownerId:owner,scopeIds:['SOC']}
 const manifest={format:'teloa.business-package/v2',id:'plan-history',title:'计划来源验收',version:'1.0.0',domain:'SOC',description:'核对计划',resources:['work','daily','role'].map((id,index)=>({id,kind:['work-template','plan','role'][index],title:id,version:'1.0.0',required:true,source:{kind:'local',path:id+'.json'}})),relations:[{kind:'role-work',from:'role',to:'work'},{kind:'role-work',from:'role',to:'daily'}],entrypoints:['work']}
 const definitions={'teloa.json':manifest,'work.json':{format:'teloa.work-template/v1',id:'work',title:'核对工作',version:'1.0.0',domain:'SOC',description:'逐项核对',requirements:['资料'],output:'简报',skills:[]},'daily.json':{format:'teloa.plan/v1',version:'1.0.0',title:'每日核对',workTemplate:'work',dataScope:'当天资料',trigger},'role.json':{format:'teloa.role/v1',name:'计划岗',kind:'employee',duty:'核对',dataScope:'资料',executionScope:'只读',runtimeConfig:{agentPresetId:'worker'}}}
 const imported=await market.import({ownerId:owner,kind:'human'},{kind:'industry-template',requestId:randomUUID(),source:{kind:'upload',name:'计划来源'},manifestPath:'teloa.json',files:Object.entries(definitions).map(([path,value])=>({path,bytes:enc.encode(JSON.stringify(value))})),references:[]}),load=await loads.create(owner,{requestId:randomUUID(),contentId:imported.content.id,contentHash:imported.content.hash,target:{kind:'new',spaceId:randomUUID(),name:'安全运营'}})
 const roles=new RoleService(pool,identity),instance=await new IndustryRoleService(pool,identity,loads,new IndustryRoleSource(market,loads),{get:async()=>{throw Error('unexpected')}},roles).instantiate(owner,{requestId:randomUUID(),loadId:load.id,itemInstanceId:load.items.find(item=>item.kind==='role')!.instanceId}),role=(await new RoleLifecycleService(pool,identity).change(owner,{roleId:instance.role!.id,expectedVersion:instance.role!.version,action:'resume',reason:'就绪'})).role
 const service=new IndustryPlanService(pool,identity,new IndustryPlanSource(market,loads,new IndustryWorkSource(market,loads)),plans),request={requestId:randomUUID(),loadId:load.id,itemInstanceId:load.items.find(item=>item.kind==='plan')!.instanceId,goal:'核对资料',delivery:'带来源简报',notificationPolicy:'attention',trigger,roleId:role.id,expectedRoleVersion:role.version}
 const previous=(await history.current(actor,{scope:'SOC'})).revision!,created=await service.create(owner,request),initial=(await history.current(actor,{scope:'SOC'})).revision!
 assert.equal(initial.version,previous.version+1);assert.equal(selected(initial)[0]!.packageSource!.loadId,load.id)
 const command=edit(created.plan);command.fields.notificationPolicy='silent';command.fields.trigger={...trigger,time:'10:00'}
 const changed=await plans.change(owner,command),current=(await history.current(actor,{scope:'SOC'})).revision!
 assert.equal(selected(current)[0]!.fields.title,changed.title);assert.deepEqual(selected(current)[0]!.packageSource,selected(initial)[0]!.packageSource)
 assert.deepEqual(await service.source(owner,{planId:changed.id}),created.source);assert.deepEqual((await service.create(owner,request)).plan,changed,'原创建请求恢复同一身份及其当前配置')
 const restoration=new TeamConfigurationRestoreService(pool,identity,roles,new RoleLifecycleService(pool,identity),{authorize:async()=>({assertCurrent(){}})}),preview=await restoration.preview(actor,{scope:'SOC',version:initial.version})
 assert.deepEqual(preview.blockers,[])
 await restoration.confirm(actor,{requestId:randomUUID(),scope:'SOC',version:initial.version,previewHash:preview.previewHash})
 const pending=await plans.get(owner,{planId:changed.id}),enabled=await new PlanService(pool,identity,market,ownerAuthority).activateRestoredConfirmed(owner,{requestId:randomUUID(),planId:changed.id,expectedVersion:pending.version,restorationRequestId:pending.configurationRestoration!.retirement.requestId})
 assert.equal(enabled.id,created.plan.id);assert.equal(enabled.title,created.plan.title);assert.deepEqual(enabled.trigger,created.plan.trigger);assert.equal(enabled.state,'active')
 assert.deepEqual(await service.source(owner,{planId:changed.id}),created.source,'恢复配置与启用不改写包内原始工作来源')
 const extra=await service.create(owner,{...request,requestId:randomUUID()}),both=(await history.current(actor,{scope:'SOC'})).revision!
 assert.equal(selected(both).length,2)
 assert.deepEqual((await pool.query('select plan_id from teloa_team_configuration_plan_source_refs where owner_id=$1 and scope=$2 and version=$3 order by plan_id',[owner,'SOC',both.version])).rows.map(row=>row.plan_id),[changed.id,extra.plan.id].sort())
 await loads.unload(owner,{requestId:randomUUID(),loadId:load.id,expectedMappingHash:load.mappingHash})
 assert.equal((await plans.get(owner,{planId:changed.id})).state,'paused','卸载经正式计划服务暂停已重新启用的计划')
 assert.deepEqual(selected((await history.current(actor,{scope:'SOC'})).revision!),selected(both));assert.deepEqual(await service.source(owner,{planId:changed.id}),created.source)
 assert.deepEqual(await history.get(actor,{scope:'SOC',version:initial.version}),initial)
 await assert.rejects(pool.query('delete from teloa_industry_plan_sources where plan_id=$1',[changed.id]),{code:'23503',constraint:'teloa_team_configuration_plan_source'})
 await pool.query('update teloa_industry_loads set content_hash=$2 where id=$1',[load.id,'0'.repeat(64)])
 await assert.rejects(history.current(actor,{scope:'SOC'}),{code:'teloa/storage-corrupt'},'卸载后的原包也须继续核对固定身份')
 assert.deepEqual(await history.get(actor,{scope:'SOC',version:initial.version}),initial)
})
