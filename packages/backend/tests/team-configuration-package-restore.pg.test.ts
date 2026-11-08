import test,{before,after} from 'node:test'
import assert from 'node:assert/strict'
import {randomUUID} from 'node:crypto'
import {PostgreSqlContainer,type StartedPostgreSqlContainer} from '@testcontainers/postgresql'
import {Pool,stopTestContainer} from './postgres-test-lifecycle.ts'
import {useLocalContainerRuntime} from './testcontainers-env.ts'
import {initializeTeloaDatabase} from '../src/work/initialize-database.ts'
import {MarketContentStore} from '../src/market/content-store.ts'
import {IndustryLoadService} from '../src/work/industry-loads.ts'
import {createIndustryLoadSource} from '../src/work/industry-load-source.ts'
import {BusinessSpaceService} from '../src/work/business-spaces.ts'
import {IndustryRoleService} from '../src/work/industry-roles.ts'
import {IndustryRoleSource} from '../src/work/industry-role-source.ts'
import {RoleService} from '../src/work/roles.ts'
import {TeamConfigurationRevisionService} from '../src/work/team-configuration-revisions.ts'
import {TeamPackageRestorationPlanner} from '../src/work/team-configuration-package-restore.ts'
import {TeamConfigurationRestoreService} from '../src/work/team-configuration-restore.ts'
import {RoleLifecycleService} from '../src/work/role-lifecycle.ts'
import {WorkError} from '@teloa/contract'
import {applicationDefinition} from './fixtures/application-package.ts'

let pool:Pool,container:StartedPostgreSqlContainer
const identity={id:randomUUID,now:()=>new Date().toISOString()},file=(path:string,value:unknown)=>({path,bytes:new TextEncoder().encode(JSON.stringify(value))})
before(async()=>{useLocalContainerRuntime();container=await new PostgreSqlContainer('postgres:17-alpine').start();pool=new Pool({connectionString:container.getConnectionUri(),max:8});await initializeTeloaDatabase(pool)},{timeout:120000})
after(async()=>{await pool?.end();await stopTestContainer(container)})
async function fixture(){
 const owner=randomUUID(),scope='soc',actor={ownerId:owner,kind:'human' as const,scopeIds:[scope]},market=new MarketContentStore(pool,identity),loads=new IndustryLoadService(pool,identity,createIndustryLoadSource(market)),revisions=new TeamConfigurationRevisionService(pool),roles=new RoleService(pool,identity)
 const source=async(version:string)=>{
  const app={...applicationDefinition(),version,companionSkills:[]},manifest={format:'teloa.business-package/v5',id:'team',identity:{namespace:'example.teams',name:'team'},title:'恢复团队',version,domain:scope,scope,description:'跨升级恢复',resources:[{id:'app',identity:app.identity,kind:'application',title:'日志',version,required:true,source:{kind:'local',path:'app.json'}},{id:'analyst',identity:{namespace:'example.roles',name:'analyst'},kind:'role',title:'分析员',version:'1.0.0',required:true,source:{kind:'local',path:'role.json'}}],relations:[{kind:'role-connection',from:'analyst',to:'app'}],entrypoints:[]}
  return (await market.import(actor,{kind:'industry-template',requestId:randomUUID(),source:{kind:'upload',name:'恢复团队'},manifestPath:'teloa.json',files:[file('teloa.json',manifest),file('app.json',app),file('role.json',{format:'teloa.role/v1',kind:'employee',name:'分析员',duty:'分析日志',dataScope:'已有资料',executionScope:'获准操作',runtimeConfig:{agentPresetId:'security-analyst'}})],references:[]})).content
 }
 const first=await source('1.0.0'),space=await new BusinessSpaceService(pool,identity).ensurePersonal(owner),load=await loads.create(owner,{requestId:randomUUID(),contentId:first.id,contentHash:first.hash,target:{kind:'existing',spaceId:space.id,expectedVersion:space.version}})
 const employee=await new IndustryRoleService(pool,identity,loads,new IndustryRoleSource(market,loads),{get:async()=>assert.fail()},roles).instantiate(owner,{requestId:randomUUID(),loadId:load.id,itemInstanceId:load.items.find(i=>i.kind==='role')!.instanceId}),target=(await revisions.current(actor,{scope})).revision!,next=await source('2.0.0')
 const {successor}=await loads.upgrade(owner,{requestId:randomUUID(),loadId:load.id,candidateContentId:next.id,expectedMappingHash:load.mappingHash,choices:{resources:{app:'candidate'},roles:{},relations:'keep',entrypoints:'keep',positioning:'candidate'}})
 const planner=new TeamPackageRestorationPlanner(loads,market),prepare=async()=>{const db=await pool.connect();try{await db.query('begin isolation level repeatable read');const comparison=await revisions.compareInTransaction(db,actor,{scope,version:target.version}),result=await planner.prepareInTransaction(db,actor,comparison);await db.query('commit');return result!}catch(error){await db.query('rollback');throw error}finally{db.release()}}
 return {owner,scope,actor,market,loads,revisions,roles,load,successor,employee,target,planner,prepare}
}
test('跨升级布局准备复验真实固定内容，生成稳定新采用身份，复用原员工且完全只读',async()=>{
 const f=await fixture(),before=await f.revisions.current(f.actor,{scope:f.scope}),first=await f.prepare(),second=await f.prepare()
 assert.deepEqual(first,second);assert.deepEqual(first.plan.removedLoadIds,[f.successor.id]);const restored=first.plan.restored[0]!;assert.equal(restored.sourceLoadId,f.load.id);assert.notEqual(restored.loadId,f.load.id);assert.notEqual(restored.loadId,f.successor.id)
 const employeeItem=f.load.items.find(i=>i.kind==='role')!,appItem=f.load.items.find(i=>i.kind==='application')!;assert.equal(restored.items.find(i=>i.sourceItemId===employeeItem.instanceId)!.carriedFrom,employeeItem.instanceId);assert.equal(restored.items.find(i=>i.sourceItemId===appItem.instanceId)!.carriedFrom,null)
 assert.ok('employees'in first.target);assert.equal(first.target.employees[0]!.roleId,f.employee.role!.id);assert.deepEqual(await f.revisions.current(f.actor,{scope:f.scope}),before);assert.equal((await f.loads.get(f.owner,{loadId:f.load.id})).status,'superseded');assert.equal((await f.loads.get(f.owner,{loadId:f.successor.id})).status,'active');assert.equal((await pool.query('select 1 from teloa_industry_loads where id=$1',[restored.loadId])).rowCount,0)
})
test('不能使用外域、缺少外层事务或落后的实际组合生成恢复计划',async()=>{
 const f=await fixture(),db=await pool.connect();try{
  await db.query('begin');const comparison=await f.revisions.compareInTransaction(db,f.actor,{scope:f.scope,version:f.target.version})
  await assert.rejects(f.planner.prepareInTransaction(db,{...f.actor,scopeIds:['other']},comparison),{code:'teloa/forbidden'})
  await assert.rejects(f.planner.prepareInTransaction(db,f.actor,comparison,{lock:true}),{code:'teloa/forbidden'})
  await db.query("update teloa_industry_loads set status='unloaded',unloaded_at=now() where owner_id=$1 and id=$2",[f.owner,f.successor.id]);await assert.rejects(f.planner.prepareInTransaction(db,f.actor,comparison),{code:'teloa/version-conflict'})
 }finally{await db.query('rollback');db.release()}
})
test('真实团队恢复预览接入包映射，但确认拒绝未接通写口且保留全部现有配置',async()=>{
 const f=await fixture(),service=new TeamConfigurationRestoreService(pool,identity,f.roles,new RoleLifecycleService(pool,identity),{authorize:async()=>({assertCurrent(){}})},undefined,undefined,undefined,undefined,undefined,undefined,f.planner),before=await f.revisions.current(f.actor,{scope:f.scope})
 const preview=await service.preview(f.actor,{scope:f.scope,version:f.target.version});assert.deepEqual(preview.packageLayout,(await f.prepare()).plan);assert.equal(preview.blockers.filter(b=>b.layer==='package-layout').length,2)
 await assert.rejects(service.confirm(f.actor,{scope:f.scope,version:f.target.version,requestId:randomUUID(),previewHash:preview.previewHash}),{code:'teloa/conflict'})
 assert.deepEqual(await f.revisions.current(f.actor,{scope:f.scope}),before);assert.equal((await f.loads.get(f.owner,{loadId:f.successor.id})).status,'active');assert.equal((await pool.query('select 1 from teloa_team_configuration_restores where owner_id=$1',[f.owner])).rowCount,0)
})
test('目标来源未就绪返回包阻塞，不提供未核验的映射；摘要不一致作为存储损坏拒绝',async()=>{
 const f=await fixture(),before=await f.revisions.current(f.actor,{scope:f.scope}),make=(market:ConstructorParameters<typeof TeamPackageRestorationPlanner>[1])=>new TeamConfigurationRestoreService(pool,identity,f.roles,new RoleLifecycleService(pool,identity),undefined,undefined,undefined,undefined,undefined,undefined,undefined,new TeamPackageRestorationPlanner(f.loads,market))
 const unavailable=make({getInTransaction:async()=>{throw new WorkError('teloa/source-unavailable','来源暂不可用')}}),preview=await unavailable.preview(f.actor,{scope:f.scope,version:f.target.version})
 assert.equal(preview.packageLayout,undefined);assert.deepEqual(preview.blockers.map(b=>b.code),['package-unavailable','package-unavailable']);assert.deepEqual(await f.revisions.current(f.actor,{scope:f.scope}),before)
 const corrupted=make({getInTransaction:async(...args)=>({...await f.market.getInTransaction(...args),hash:'0'.repeat(64)})});await assert.rejects(corrupted.preview(f.actor,{scope:f.scope,version:f.target.version}),{code:'teloa/storage-corrupt'})
})
test('原员工接入尚待恢复时不能将其当作可复用实例，准备期间不会补建员工',async()=>{
 const f=await fixture(),db=await pool.connect();try{
  await db.query('begin');const comparison=await f.revisions.compareInTransaction(db,f.actor,{scope:f.scope,version:f.target.version}),before=(await db.query('select count(*) from teloa_roles where owner_id=$1',[f.owner])).rows[0]
  await db.query("update teloa_industry_role_instances set phase='needs-recovery' where owner_id=$1 and id=$2",[f.owner,f.employee.id])
  await assert.rejects(f.planner.prepareInTransaction(db,f.actor,comparison),(error:unknown)=>error instanceof WorkError&&error.code==='teloa/conflict'&&error.details?.reason==='package-restore-pending-instance')
  assert.deepEqual((await db.query('select count(*) from teloa_roles where owner_id=$1',[f.owner])).rows[0],before)
 }finally{await db.query('rollback');db.release()}
})
