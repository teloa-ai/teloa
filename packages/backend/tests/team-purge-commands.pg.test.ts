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
import {RoleService} from '../src/work/roles.ts'
import {RoleReadinessService} from '../src/work/role-readiness.ts'
import {TaskService} from '../src/work/tasks.ts'
import {TeamWorkResumeService} from '../src/work/team-work-resume.ts'
import {TeamPurgeCommandService,type TeamPurgeCommandPorts} from '../src/work/team-purge-commands.ts'
import {TeamPurgeImpactService} from '../src/work/team-purge-impact.ts'
import {TeamConfigurationRevisionService,beginTeamConfigurationChange} from '../src/work/team-configuration-revisions.ts'
import {lockTeamWorkLifecycle,assertTeamLoadChange,assertTeamNewWork} from '../src/work/team-work-lifecycle.ts'
import {testRoleResponsibility} from './role-test-fixture.ts'
import {WorkError} from '@teloa/contract'
import {saveTestPurgeManifest} from './team-purge-manifest-fixture.ts'

let pool:Pool,container:StartedPostgreSqlContainer
before(async()=>{useLocalContainerRuntime();container=await new PostgreSqlContainer('postgres:17-alpine').start();pool=new Pool({connectionString:container.getConnectionUri()});await initializeTeloaDatabase(pool)},{timeout:120000})
after(async()=>{await pool?.end();await stopTestContainer(container)})
const file=(path:string,value:unknown)=>({path,bytes:new TextEncoder().encode(JSON.stringify(value))})
const deferred=<T=void>()=>{let resolve!:(value:T)=>void;const promise=new Promise<T>(r=>{resolve=r});return {promise,resolve}}
const refused=(reason:string)=>(error:unknown)=>error instanceof WorkError&&error.details?.reason===reason

async function fixture(){
 const owner=randomUUID(),scope='purge_command_team',actor={ownerId:owner,scopeIds:[scope]},identity={id:randomUUID,now:()=> '2030-04-01T00:00:00.000Z'},market=new MarketContentStore(pool,identity),loads=new IndustryLoadService(pool,identity,createIndustryLoadSource(market))
 const space=await new BusinessSpaceService(pool,identity).ensurePersonal(owner)
 const content=(await market.import({...actor,kind:'human'},{kind:'industry-template',requestId:randomUUID(),source:{kind:'upload',name:'清除事务'},manifestPath:'teloa.json',files:[
  file('teloa.json',{format:'teloa.business-package/v5',purpose:'team',id:'purge-command',identity:{namespace:'example.teams',name:'purge-command'},title:'清除事务',version:'1.0.0',domain:'general',scope,description:'仅当前格式命令测试',resources:[{id:'analyst',identity:{namespace:'example.roles',name:'analyst'},kind:'role',title:'分析员',version:'1.0.0',required:true,source:{kind:'local',path:'role.json'}}],relations:[],entrypoints:[]}),
  file('role.json',{format:'teloa.role/v1',kind:'employee',name:'分析员',duty:'核对',dataScope:'资料',executionScope:'只读'}),
 ]})).content
 const createLoad=()=>loads.create(owner,{requestId:randomUUID(),contentId:content.id,contentHash:content.hash,target:{kind:'existing',spaceId:space.id,expectedVersion:space.version}})
 const load=await createLoad(),roles=new RoleService(pool,identity)
 const fields={name:'原员工',kind:'employee' as const,scopes:[scope],duty:'核对',dataScope:'已授权资料',executionScope:'已授权能力',skills:[],knowledge:[],responsibility:testRoleResponsibility,runtimeConfig:{agentPresetId:'reviewer'}}
 const employee=await roles.create(owner,{requestId:randomUUID(),fields})
 const archiveRequestId=randomUUID();await loads.unload(owner,{requestId:archiveRequestId,loadId:load.id,expectedMappingHash:load.mappingHash})
 const impact=await new TeamPurgeImpactService(pool).inspect(actor,{scope})
 const {request,manifest}=await saveTestPurgeManifest(pool,actor,identity,{scope,requestId:randomUUID(),archiveRequestId,impactHash:impact.impactHash})
 let valid=true,manifestCurrent=true,verified=0
 const seal={assertCurrent(){if(!valid)throw new WorkError('teloa/forbidden','本人许可失效')}}
 // 清单核对是显式替身：本组验收持久状态和真实业务入口，不冒充完整文件清单或生产删除验收。
 const ports:TeamPurgeCommandPorts={authorize:async()=>seal,verifyManifest:async(db,a,r,saved)=>{
  verified++;assert.equal(a.ownerId,owner);assert.deepEqual(r,request)
  assert.deepEqual(saved,manifest);assert.ok(Object.isFrozen(saved.body))
  assert.equal((await db.query('select scope from teloa_team_work_gates where owner_id=$1',[owner])).rows[0].scope,scope)
  return {assertCurrent(){if(!manifestCurrent)throw new WorkError('teloa/version-conflict','固定清单已变化')}}
 }}
 const service=(overrides:Partial<TeamPurgeCommandPorts>={})=>new TeamPurgeCommandService(pool,identity,{...ports,...overrides})
 const newTask=()=>new TaskService(pool,identity).create(owner,{requestId:randomUUID(),fields:{title:'新工作',goal:'不得在清除期间受理',scope}})
 return {owner,scope,actor,identity,load,loads,roles,employee,fields,request,seal,ports,service,newTask,createLoad,verified:()=>verified,setValid:(value:boolean)=>{valid=value},setManifest:(value:boolean)=>{manifestCurrent=value}}
}

test('保留请求与固定清单身份持久化，重建和响应丢失沿原回执读取，不重复核对或修改历史',async()=>{
 const f=await fixture(),before=await new TeamConfigurationRevisionService(pool).current(f.actor,{scope:f.scope})
 const saved=await f.service().reserve(f.actor,f.request);assert.equal(saved.state,'reserved');assert.equal(f.verified(),1)
 assert.deepEqual(await f.service().reserve(f.actor,f.request),saved);assert.deepEqual(await f.service().get(f.actor,f.request),saved);assert.equal(f.verified(),1)
 assert.deepEqual(await new TeamConfigurationRevisionService(pool).current(f.actor,{scope:f.scope}),before)
 assert.equal((await pool.query('select count(*)::int n from teloa_team_purge_commands where owner_id=$1',[f.owner])).rows[0].n,1)
 assert.equal((await new TeamPurgeImpactService(pool).inspect(f.actor,{scope:f.scope})).archiveRequestId,f.request.archiveRequestId)
 for(const change of [{scope:'other'}, {archiveRequestId:randomUUID()}, {manifestHash:'b'.repeat(64)}, {impactHash:'c'.repeat(64)}]) {
  await assert.rejects(f.service().reserve({...f.actor,scopeIds:[f.scope,'other']},{...f.request,...change}),{code:'teloa/conflict'})
 }
})

test('保留期间拒绝新工作、重新采用、配置修订和恢复接单；只读历史仍可读取',async()=>{
 const f=await fixture();await f.service().reserve(f.actor,f.request)
 await assert.rejects(f.newTask(),refused('team-purge-reserved'))
 await assert.rejects(f.createLoad(),refused('team-purge-reserved'))
 await assert.rejects(f.roles.create(f.owner,{requestId:randomUUID(),fields:{...f.fields,name:'不应创建'}}),refused('team-purge-reserved'))
 const resume=new TeamWorkResumeService(pool,f.identity,f.loads,new RoleReadinessService(pool,f.identity),{},{authorize:async()=>f.seal})
 await assert.rejects(resume.preview(f.actor,{scope:f.scope}),refused('team-purge-reserved'))
 await assert.rejects(resume.confirm(f.actor,{scope:f.scope,requestId:randomUUID(),previewHash:'0'.repeat(64)}),refused('team-purge-reserved'))
 assert.deepEqual(await f.roles.get(f.owner,f.employee.id),f.employee)
})

test('开始前取消只释放清除限制并保留归档，原请求永久封闭；新请求需要新的核对',async()=>{
 const f=await fixture(),service=f.service();await service.reserve(f.actor,f.request)
 f.setManifest(false);const cancelled=await service.cancel(f.actor,f.request);assert.equal(cancelled.state,'cancelled');assert.equal(f.verified(),1)
 assert.deepEqual(await service.cancel(f.actor,f.request),cancelled);assert.deepEqual(await service.reserve(f.actor,f.request),cancelled)
 await assert.rejects(service.start(f.actor,f.request),{code:'teloa/conflict'});await assert.rejects(f.newTask(),refused('team-archived'))
 const db=await pool.connect();try{await db.query('begin');await assertTeamLoadChange(db,f.owner,f.scope);await beginTeamConfigurationChange(db,f.owner,[f.scope]);await db.query('rollback')}finally{db.release()}
 assert.equal((await pool.query('select state from teloa_team_work_gates where owner_id=$1',[f.owner])).rows[0].state,'archived')
 const nextInput={scope:f.scope,requestId:randomUUID(),archiveRequestId:f.request.archiveRequestId,impactHash:f.request.impactHash}
 const {request:next}=await saveTestPurgeManifest(pool,f.actor,f.identity,nextInput);f.setManifest(true)
 const replacement=f.service({verifyManifest:async()=>f.seal});assert.equal((await replacement.reserve(f.actor,next)).state,'reserved')
 assert.deepEqual(await service.get(f.actor,f.request),cancelled)
})

test('开始边界再次核对并持久提交，后续不允许取消、换清单或恢复接单；不把开始当作清除完成',async()=>{
 const f=await fixture(),service=f.service();await service.reserve(f.actor,f.request);f.setManifest(false)
 await assert.rejects(service.start(f.actor,f.request),{code:'teloa/version-conflict'});assert.equal((await service.get(f.actor,f.request))?.state,'reserved')
 f.setManifest(true);const started=await service.start(f.actor,f.request);assert.equal(started.state,'started');assert.equal(f.verified(),3)
 f.setManifest(false);assert.deepEqual(await f.service().start(f.actor,f.request),started);assert.equal(f.verified(),3)
 await assert.rejects(f.service().cancel(f.actor,f.request),refused('team-purge-started'))
 await assert.rejects(f.newTask(),refused('team-purge-started'));await assert.rejects(f.createLoad(),refused('team-purge-started'))
 assert.equal((await pool.query('select count(*)::int n from teloa_team_purge_fences where owner_id=$1',[f.owner])).rows[0].n,1)
 assert.deepEqual(await f.roles.get(f.owner,f.employee.id),f.employee)
})

test('缺授权、缺清单核对、无效异步许可或最终失效均回滚，不留下半条命令和限制',async()=>{
 const f=await fixture()
 await assert.rejects(new TeamPurgeCommandService(pool,f.identity).reserve(f.actor,f.request),{code:'teloa/forbidden'})
 await assert.rejects(f.service({verifyManifest:async()=>undefined as never}).reserve(f.actor,f.request),{code:'teloa/forbidden'})
 await assert.rejects(f.service({verifyManifest:async()=>({assertCurrent(){return Promise.reject(Error('async invalid'))}})}).reserve(f.actor,f.request),{code:'teloa/forbidden'})
 let checks=0;const failing=f.service({verifyManifest:async()=>({assertCurrent(){if(++checks>1)throw Error('commit seal revoked')}})})
 await assert.rejects(failing.reserve(f.actor,f.request),/commit seal revoked/)
 assert.equal(await f.service().get(f.actor,f.request),undefined)
 assert.equal((await pool.query('select count(*)::int n from teloa_team_purge_fences where owner_id=$1',[f.owner])).rows[0].n,0)
 f.setValid(false);await assert.rejects(f.service().reserve(f.actor,f.request),{code:'teloa/forbidden'})
})

test('本人范围、原归档和严格请求字段均须匹配；其他本人同范围仍可独立操作',async()=>{
 const f=await fixture(),other=await fixture()
 await assert.rejects(f.service().reserve({...f.actor,scopeIds:[]},f.request),{code:'teloa/forbidden'})
 await assert.rejects(f.service().reserve(other.actor,f.request),{code:'teloa/version-conflict'})
 await assert.rejects(f.service().reserve(f.actor,{...f.request,scope:'general'}),{code:'teloa/invalid-input'})
 await assert.rejects(f.service().reserve(f.actor,{...f.request,authorized:true}),{code:'teloa/invalid-input'})
 await assert.rejects(f.service().reserve(f.actor,{...f.request,archiveRequestId:randomUUID()}),{code:'teloa/version-conflict'})
 await f.service().reserve(f.actor,f.request);assert.equal(await f.service().get(other.actor,f.request),undefined)
 assert.equal((await other.service().reserve(other.actor,other.request)).state,'reserved')
})

test('双实例竞争同一请求只核对一次；不同请求争用同一团队时只保留一份命令',async()=>{
 const f=await fixture(),entered=deferred(),gate=deferred(),service=f.service({verifyManifest:async(...args)=>{entered.resolve();await gate.promise;return f.ports.verifyManifest(...args)}})
 const first=service.reserve(f.actor,f.request);await entered.promise
 const replay=f.service().reserve(f.actor,f.request);gate.resolve();const [one,two]=await Promise.all([first,replay]);assert.deepEqual(one,two);assert.equal(f.verified(),1)
 const other={...f.request,requestId:randomUUID()}
 await assert.rejects(f.service({verifyManifest:async()=>f.seal}).reserve(f.actor,other),refused('team-purge-reserved'))
 assert.equal(await f.service().get(f.actor,other),undefined)
})

for(const winner of ['start','cancel'] as const)test(`${winner}先持有请求锁时，另一操作遵守同一持久边界`,async()=>{
 const f=await fixture(),service=f.service();await service.reserve(f.actor,f.request)
 const blocker=await pool.connect();await blocker.query('begin');await lockTeamWorkLifecycle(blocker,f.owner,f.scope)
 const first=service[winner](f.actor,f.request)
 // 使用真实数据库锁等待作为排序证据，不能用计时猜测谁先提交。
 for(let i=0;i<100;i++){
  const waiting=(await pool.query("select count(*)::int n from pg_stat_activity where wait_event='advisory' and query like '%pg_advisory_xact_lock%' and pid<>pg_backend_pid()" )).rows[0].n
  if(waiting)break
  if(i===99)assert.fail('请求未进入生命周期锁等待')
  await new Promise(resolve=>setTimeout(resolve,5))
 }
 const second=winner==='start'?service.cancel(f.actor,f.request):service.start(f.actor,f.request),rejected=assert.rejects(second,{code:'teloa/conflict'})
 await blocker.query('commit');blocker.release();assert.equal((await first).state,winner==='start'?'started':'cancelled');await rejected
})

test('请求和阶段不可改写，开始后的限制不能直接删除；缺失限制或错误摘要不按成功读取',async()=>{
 const f=await fixture(),service=f.service();await service.reserve(f.actor,f.request)
 await assert.rejects(pool.query('update teloa_team_purge_commands set manifest_hash=$2 where owner_id=$1',[f.owner,'b'.repeat(64)]),/immutable/)
 await assert.rejects(pool.query('delete from teloa_team_purge_commands where owner_id=$1',[f.owner]),/immutable/)
 await assert.rejects(pool.query('delete from teloa_team_purge_fences where owner_id=$1',[f.owner]),/requires a cancelled/)
 await service.start(f.actor,f.request)
 await assert.rejects(pool.query('delete from teloa_team_purge_command_phases where owner_id=$1',[f.owner]),/immutable/)
 await assert.rejects(pool.query('delete from teloa_team_purge_fences where owner_id=$1',[f.owner]),/requires a cancelled/)
 const other=await fixture();await pool.query('insert into teloa_team_purge_commands values($1,$2,$3,$4,$5,$6,$7,$8)',[other.owner,other.request.requestId,other.scope,other.request.archiveRequestId,other.request.impactHash,other.request.manifestHash,other.identity.now(),'f'.repeat(64)])
 await assert.rejects(other.service().get(other.actor,other.request),{code:'teloa/storage-corrupt'})
})

test('生命周期共享锁先受理时清除等待其事务结束，提交后新共享准入拒绝',async()=>{
 const f=await fixture(),db=await pool.connect();await db.query('begin');await assertTeamLoadChange(db,f.owner,f.scope)
 const entered=deferred();let checked=false
 const pending=f.service({verifyManifest:async(...args)=>{checked=true;entered.resolve();return f.ports.verifyManifest(...args)}}).reserve(f.actor,f.request)
 await new Promise<void>(resolve=>setImmediate(resolve));assert.equal(checked,false)
 await db.query('commit');db.release();await entered.promise;await pending
 const other=await pool.connect();try{await other.query('begin');await assert.rejects(assertTeamNewWork(other,f.owner,[f.scope]),refused('team-purge-reserved'));await other.query('rollback')}finally{other.release()}
})
