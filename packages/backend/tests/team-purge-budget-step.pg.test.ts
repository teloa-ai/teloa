import test,{before,after} from 'node:test'
import assert from 'node:assert/strict'
import {randomUUID} from 'node:crypto'
import {PostgreSqlContainer,type StartedPostgreSqlContainer} from '@testcontainers/postgresql'
import {Pool,stopTestContainer} from './postgres-test-lifecycle.ts'
import {useLocalContainerRuntime} from './testcontainers-env.ts'
import {initializeTeloaDatabase} from '../src/work/initialize-database.ts'
import {BusinessSpaceService} from '../src/work/business-spaces.ts'
import {MarketContentStore} from '../src/market/content-store.ts'
import {IndustryLoadService} from '../src/work/industry-loads.ts'
import {createIndustryLoadSource} from '../src/work/industry-load-source.ts'
import {TaskService} from '../src/work/tasks.ts'
import {TaskTransitions} from '../src/work/task-transitions.ts'
import {WorkLineageService} from '../src/work/work-lineage.ts'
import {WorkBudgetService} from '../src/work/work-budget.ts'
import {RoleService} from '../src/work/roles.ts'
import {PlanService} from '../src/work/plans.ts'
import {PlanOccurrenceService} from '../src/work/plan-occurrences.ts'
import {PlanCatchupService} from '../src/work/plan-catchup.ts'
import {readCatchupBudget,assertCatchupCapacity} from '../src/work/plan-catchup-budget.ts'
import {prepareTeamPurgeBudgetRecords} from '../src/work/team-purge-budget-records.ts'
import {TeamPurgeBudgetStepService} from '../src/work/team-purge-budget-step.ts'
import {TeamPurgeManifestStore,teamPurgeManifestCommand,teamPurgeManifestEvidenceHash as hash,type TeamPurgeManifestBody} from '../src/work/team-purge-manifests.ts'
import {TeamPurgeCommandService} from '../src/work/team-purge-commands.ts'
import type {TeamPurgeArtifactStepPorts} from '../src/work/team-purge-artifact-step.ts'
import type {WorkAccessLease} from '../src/work/work-access.ts'
import {applicationPackage} from './fixtures/application-package.ts'
import {testRoleResponsibility} from './role-test-fixture.ts'
import {WorkError} from '@teloa/contract'

let pool:Pool,container:StartedPostgreSqlContainer
const identity={id:randomUUID,now:()=>new Date().toISOString()},seal=Object.freeze({assertCurrent(){return undefined}}),signal=()=>new AbortController().signal
const ports:TeamPurgeArtifactStepPorts={authorize:async()=>seal,verifyReferences:async()=>seal} // 当前本人及全局原生引用许可为明确测试端口。
before(async()=>{useLocalContainerRuntime();container=await new PostgreSqlContainer('postgres:17-alpine').start();pool=new Pool({connectionString:container.getConnectionUri()});await initializeTeloaDatabase(pool)},{timeout:120000})
after(async()=>{await pool?.end();await stopTestContainer(container)})

/** 团队导入、任务／谱系创建、预算预留／结算、归档及原清除命令均走真实服务。 */
async function fixture(){
 const ownerId=randomUUID(),scope='budget-purge',actor={ownerId,scopeIds:[scope]},space=await new BusinessSpaceService(pool,identity).ensurePersonal(ownerId)
 const market=new MarketContentStore(pool,identity),loads=new IndustryLoadService(pool,identity,createIndustryLoadSource(market)),pack=applicationPackage({packageId:scope,skill:false})
 const imported=await market.import({ownerId,kind:'human'},{kind:'industry-template',requestId:randomUUID(),source:{kind:'upload',name:'预算清除'},manifestPath:'teloa.json',files:[...pack.files.filter(f=>f.path!=='teloa.json'),{path:'teloa.json',bytes:Buffer.from(JSON.stringify({...pack.manifest,purpose:'team',scope}))}]})
 const load=await loads.create(ownerId,{requestId:randomUUID(),contentId:imported.content.id,contentHash:imported.content.hash,target:{kind:'existing',spaceId:space.id,expectedVersion:space.version}})
 const tasks=new TaskService(pool,identity),transitions=new TaskTransitions(pool,identity),budgets=new WorkBudgetService(pool,identity,{authorize:async()=>seal})
 const create=async(s=scope)=>{
  const task=await tasks.create(ownerId,{requestId:randomUUID(),fields:{title:'核对预算',goal:'完成当前工作',scope:s}}),lineage=await new WorkLineageService(pool,identity).read(ownerId,{taskId:task.id})
  assert.ok(lineage);return {task,lineage,base:{budgetAccountId:lineage.budgetAccountId,controlGeneration:lineage.controlGeneration,kind:'goal' as const,tokens:100,rounds:1}}
 }
 const cancel=(work:Awaited<ReturnType<typeof create>>)=>transitions.change(ownerId,{requestId:randomUUID(),taskId:work.task.id,expectedVersion:work.task.version,action:'cancel'})
 const archiveRequestId=randomUUID(),input={scope,archiveRequestId},archive=()=>loads.unload(ownerId,{requestId:archiveRequestId,loadId:load.id,expectedMappingHash:load.mappingHash})
 const prepare=(db=pool,lease:WorkAccessLease=seal,s=signal())=>prepareTeamPurgeBudgetRecords(db,actor,input,lease,s)
 return {ownerId,scope,actor,input,budgets,create,cancel,archive,prepare}
}
type Fixture=Awaited<ReturnType<typeof fixture>>
async function ended(){
 const f=await fixture(),work=await f.create(),modelRequestId='private-model-'+randomUUID()
 const reservation=await f.budgets.reserve(f.ownerId,{...work.base,modelRequestId})
 const receipt={reservationId:reservation.id,modelRequestId,provider:'private-provider',providerRequestId:'private-operation-'+randomUUID(),tokens:23,moneyMinorUnits:null,currency:null,receiptId:'private-receipt-'+randomUUID()}
 await f.budgets.markDispatched(f.ownerId,{reservationId:reservation.id});await f.budgets.settle(f.ownerId,receipt)
 const released=await f.budgets.reserve(f.ownerId,{...work.base,modelRequestId:randomUUID()});await f.budgets.releaseUnaccepted(f.ownerId,{reservationId:released.id})
 // 明确时钟夹具：窗口内固定调用区间，避免把测试执行速度当作耗时验收。
 await pool.query("update teloa_work_budget_reservations set created_at=now()-interval '1 hour',settled_at=now()-interval '50 minutes',elapsed_ended_at=now()-interval '50 minutes' where id=$1",[reservation.id])
 await f.cancel(work);await f.archive();return {...f,work,reservation,released,receipt}
}
async function plan(f:Fixture,change?:(body:TeamPurgeManifestBody)=>TeamPurgeManifestBody){
 const records=await f.prepare(),body:TeamPurgeManifestBody={schema:'teloa.team-purge-manifest/v1',ownerId:f.ownerId,requestId:randomUUID(),...f.input,impactHash:'a'.repeat(64),
  native:{evidenceHash:'b'.repeat(64),blockedBy:[],sessions:[]},database:{evidenceHash:records.evidenceHash,blockedBy:records.blockedBy,rows:records.rows},files:{evidenceHash:'c'.repeat(64),blockedBy:[],items:[]}}
 const manifest=await new TeamPurgeManifestStore(pool,identity).save(f.actor,change?change(body):body),request=teamPurgeManifestCommand(manifest)
 const commands=new TeamPurgeCommandService(pool,identity,{authorize:async()=>seal,verifyManifest:async()=>seal})
 return {manifest,request,commands,start:async()=>{await commands.reserve(f.actor,request);await commands.start(f.actor,request)},
  execute:(p=ports,db=pool,s=signal())=>new TeamPurgeBudgetStepService(db,identity,p).execute(f.actor,request,s)}
}
function observe(callback:(sql:string)=>void|Promise<void>):Pool{return new Proxy(pool,{get(target,key,receiver){
 if(key==='connect')return async()=>{const db=await target.connect();return new Proxy(db,{get(client,name,r){if(name==='query')return async(...args:unknown[])=>{const result=await Reflect.apply(client.query,client,args);await callback(String(args[0]));return result};const value=Reflect.get(client,name,r);return typeof value==='function'?value.bind(client):value}})}
 const value=Reflect.get(target,key,receiver);return typeof value==='function'?value.bind(target):value
}})}
async function unchanged(f:Awaited<ReturnType<typeof ended>>){
 assert.equal((await pool.query('select count(*)::int n from teloa_work_budget_reservations where owner_id=$1',[f.ownerId])).rows[0].n,2)
 assert.equal((await pool.query("select count(*)::int n from teloa_work_budget_record_lifecycle where owner_id=$1 and state='purged'",[f.ownerId])).rows[0].n,0)
 assert.equal((await pool.query('select count(*)::int n from teloa_team_purge_step_receipts where owner_id=$1',[f.ownerId])).rows[0].n,0)
}

test('真实预算回执清除后保持本人／工作用量，详细身份正文删除，原步骤可恢复',async()=>{
 const f=await ended(),before=await f.budgets.readOwner(f.ownerId),account=await f.budgets.read(f.ownerId,{budgetAccountId:f.work.lineage.budgetAccountId})
 assert.equal(before.usedTokens,23);assert.equal(before.usedRounds,1);assert.equal(before.concurrent,0);assert.equal(before.usedElapsedMs,600000)
 assert.equal((await pool.query('select round_control_id from teloa_work_budget_reservations where id=$1',[f.reservation.id])).rows[0].round_control_id,f.work.lineage.roundControlId,'真实唯一单轮在预留时固定')
 const prepared=await f.prepare();assert.deepEqual(prepared.blockedBy,[]);assert.equal(prepared.rows.length,2);assert.ok(Object.isFrozen(prepared.rows))
 const p=await plan(f);await p.start();let observed=false
 const done=await p.execute(ports,observe(async sql=>{if(sql.startsWith('delete from public.teloa_work_budget_reservations ')){
  observed=true;assert.equal((await pool.query('select 1 from teloa_work_budget_reservations where id=$1',[f.reservation.id])).rowCount,1)
  assert.equal((await pool.query('select state from teloa_work_budget_record_lifecycle where id=$1',[f.reservation.id])).rows[0].state,'live')
 }}))
 assert.ok(observed);assert.equal(done.step,'budget-records/v1');assert.equal(done.deletedCount,2)
 assert.deepEqual(await f.budgets.readOwner(f.ownerId),before);assert.deepEqual(await f.budgets.read(f.ownerId,{budgetAccountId:f.work.lineage.budgetAccountId}),account)
 assert.equal((await pool.query('select 1 from teloa_work_budget_reservations where owner_id=$1',[f.ownerId])).rowCount,0)
 const retained=(await pool.query('select * from teloa_work_budget_record_lifecycle where owner_id=$1 order by tokens',[f.ownerId])).rows
 assert.deepEqual(retained.map(r=>[r.state,Number(r.tokens),Number(r.rounds)]),[['purged',0,0],['purged',23,1]])
 for(const secret of [f.receipt.modelRequestId,f.receipt.provider,f.receipt.providerRequestId,f.receipt.receiptId])assert.ok(!JSON.stringify(retained).includes(secret))
 assert.equal((await p.commands.get(f.actor,p.request))?.state,'started','预算步骤不代表全团队完成')
 assert.deepEqual(await p.execute({...ports,verifyReferences:async()=>assert.fail('恢复不扫描新集合')}),done)
 await assert.rejects(p.execute({...ports,authorize:async()=>{throw new WorkError('teloa/forbidden','revoked')}}),{code:'teloa/forbidden'})
 await assert.rejects(pool.query('delete from teloa_work_budget_record_lifecycle where owner_id=$1',[f.ownerId]),/permanent/)
 await assert.rejects(pool.query('update teloa_work_budget_record_lifecycle set tokens=0 where owner_id=$1',[f.ownerId]),/immutable/)
})

test('其他业务域、其他本人及本人路由预算不被团队清除',async()=>{
 const f=await ended(),other=await f.create('general'),r=await f.budgets.reserve(f.ownerId,{...other.base,modelRequestId:randomUUID()})
 const routing=await f.budgets.reserveOwnerRouting(f.ownerId,{modelRequestId:randomUUID(),tokens:13}),different=await ended(),p=await plan(f);await p.start();await p.execute()
 for(const id of [r.id,routing.id,different.reservation.id])assert.equal((await pool.query('select 1 from teloa_work_budget_reservations where id=$1',[id])).rowCount,1)
 assert.equal((await f.budgets.readOwner(f.ownerId)).usedTokens,136)
 await assert.rejects(f.budgets.reserve(f.ownerId,{...f.work.base,modelRequestId:randomUUID()}),{code:'teloa/conflict'})
})

test('真实补跑多轮按固定单轮记账，清除后批次累计额度和旧耗时保留',async()=>{
 const f=await fixture();let now='2026-10-09T00:00:00.000Z';const clock={id:randomUUID,now:()=>now}
 const role=await new RoleService(pool,clock).create(f.ownerId,{requestId:randomUUID(),fields:{name:'补跑核对',kind:'employee',scopes:[f.scope],duty:'核对',dataScope:'已授权资料',executionScope:'核对',skills:[],knowledge:[],responsibility:testRoleResponsibility,runtimeConfig:{agentPresetId:'worker'}}})
 await pool.query("update teloa_roles set state='active' where owner_id=$1 and id=$2",[f.ownerId,role.id]) // 员工就绪为明确运行环境夹具。
 const plans=new PlanService(pool,clock),created=await plans.create(f.ownerId,{requestId:randomUUID(),fields:{title:'补跑核对',goal:'完成核对',scope:f.scope,dataScope:'资料',delivery:'核对结果',roleId:role.id,expectedRoleVersion:role.version,notificationPolicy:'attention',trigger:{kind:'schedule',cadence:'daily',weekday:1,time:'09:00',timezone:'Asia/Singapore'}},source:{kind:'manual'}})
 const active=await plans.change(f.ownerId,{requestId:randomUUID(),planId:created.id,expectedVersion:created.version,action:'enable'}),occurrences=new PlanOccurrenceService(pool,clock)
 now='2026-10-12T00:00:00.000Z';await occurrences.recover(f.ownerId,{planId:active.id,now})
 const catchup=new PlanCatchupService(pool,clock,occurrences,{authorize:async()=>seal}),preview=await catchup.preview(f.ownerId,{planId:active.id,kind:'schedule',fromAt:'2026-10-09T00:00:00.000Z',throughAt:now,limit:2,limits:{maxTokens:100,maxGoalRounds:1,maxElapsedMs:600000,maxConcurrent:1}})
 const batch=await catchup.confirm(f.ownerId,{requestId:randomUUID(),request:preview.request,previewHash:preview.previewHash,selectedKeys:preview.items.map(item=>item.key)})
 const lineages=[]
 for(const item of batch.items){
  const claim=(await occurrences.list(f.ownerId,{planId:active.id})).find(c=>c.id===item.claimId)!
  const task=(await occurrences.dispatchTask(f.ownerId,{claimId:claim.id,taskRequestId:claim.taskRequestId,now})).task,lineage=(await new WorkLineageService(pool,identity).read(f.ownerId,{taskId:task.id}))!
  lineages.push(lineage)
  if(lineages.length===1){
   for(const [tokens,rounds]of [[40,0],[0,1]]){
    const r=await f.budgets.reserve(f.ownerId,{budgetAccountId:lineage.budgetAccountId,roundControlId:lineage.roundControlId,controlGeneration:1,modelRequestId:randomUUID(),kind:'goal',tokens:tokens!,rounds:rounds!})
    await f.budgets.settle(f.ownerId,{reservationId:r.id,modelRequestId:r.modelRequestId,providerRequestId:null,tokens:tokens?23:0,moneyMinorUnits:null,currency:null,receiptId:randomUUID()})
   }
  }
  await new TaskTransitions(pool,identity).change(f.ownerId,{requestId:randomUUID(),taskId:task.id,expectedVersion:task.version,action:'cancel'})
 }
 assert.equal(lineages.length,2);assert.equal(lineages[0]!.budgetAccountId,lineages[1]!.budgetAccountId)
 const second=lineages[1]!,base={budgetAccountId:second.budgetAccountId,controlGeneration:1,modelRequestId:randomUUID(),kind:'goal' as const,tokens:0,rounds:0}
 await assert.rejects(f.budgets.reserve(f.ownerId,base),{code:'teloa/forbidden'},'同一账户的多轮不得猜选归属')
 const released=await f.budgets.reserve(f.ownerId,{...base,roundControlId:second.roundControlId});await f.budgets.releaseUnaccepted(f.ownerId,{reservationId:released.id})
 await pool.query("update teloa_work_budget_reservations set created_at=now()-interval '2 days',settled_at=now()-interval '2 days'+interval '11 minutes',elapsed_ended_at=now()-interval '2 days'+interval '11 minutes' where owner_id=$1 and reserved_tokens>0",[f.ownerId])
 const measure=async()=>{const db=await pool.connect();try{return await readCatchupBudget(db,f.ownerId,second.budgetAccountId,second.roundControlId)}finally{db.release()}}
 const before=await measure();assert.ok(before);assert.equal(before.tokens,23);assert.equal(before.rounds,1);assert.equal(before.elapsed,660000)
 assert.equal((await f.budgets.readOwner(f.ownerId)).usedElapsedMs,0,'本人耗时仍按滚动窗口释放')
 await f.archive();const p=await plan(f);await p.start();assert.equal((await p.execute()).deletedCount,3)
 assert.deepEqual(await measure(),before);assert.throws(()=>assertCatchupCapacity(before),{code:'teloa/budget-exhausted',details:{reason:'elapsed',scope:'work'}})
 assert.equal((await pool.query("select count(*)::int n from teloa_work_budget_record_lifecycle where owner_id=$1 and state='purged' and catchup_batch_id=$2",[f.ownerId,batch.id])).rows[0].n,3)
 // 后续任务关联处置的明确存储夹具：在事务中移走第一轮关联，验证批次计量不依赖已删正文；随后回滚。
 const db=await pool.connect();try{
  await db.query('begin');await db.query('delete from teloa_plan_task_links where owner_id=$1 and task_id=$2',[f.ownerId,lineages[0]!.rootTaskId])
  const retained=await readCatchupBudget(db,f.ownerId,second.budgetAccountId,second.roundControlId);assert.equal(retained?.tokens,23);assert.equal(retained?.rounds,1);assert.equal(retained?.elapsed,660000)
 }finally{await db.query('rollback');db.release()}
})

test('清除后的模型请求、提供方操作和回执不能再次登记或重复结算',async()=>{
 const f=await ended(),other=await f.create('general'),p=await plan(f);await p.start();await p.execute()
 const fresh=new WorkBudgetService(pool,identity,{authorize:async()=>seal})
 await assert.rejects(fresh.reserve(f.ownerId,{...other.base,modelRequestId:f.reservation.modelRequestId}),error=>error instanceof WorkError&&error.details?.reason==='budget-record-retired')
 const r=await fresh.reserve(f.ownerId,{...other.base,modelRequestId:randomUUID()})
 await assert.rejects(fresh.settle(f.ownerId,{...f.receipt,reservationId:r.id,modelRequestId:r.modelRequestId,receiptId:randomUUID()}),error=>error instanceof WorkError&&error.details?.reason==='budget-record-retired')
 await assert.rejects(fresh.settle(f.ownerId,{...f.receipt,reservationId:r.id,modelRequestId:r.modelRequestId,providerRequestId:randomUUID()}),error=>error instanceof WorkError&&error.details?.reason==='budget-record-retired')
 assert.equal((await fresh.settle(f.ownerId,{...f.receipt,reservationId:r.id,modelRequestId:r.modelRequestId,provider:'different-provider',receiptId:randomUUID()})).state,'settled')
 assert.equal((await fresh.readOwner(f.ownerId)).usedTokens,46)
})

test('删除正文、保存步骤回执之后撤权或取消，详细记录与累计用量一起回滚',async()=>{
 for(const point of ['delete from public.teloa_work_budget_reservations ','insert into teloa_team_purge_step_receipts','cancel']){
  const f=await ended(),p=await plan(f);await p.start();let valid=true,hit=false;const controller=new AbortController()
  const lease={assertCurrent(){if(!valid)throw new WorkError('teloa/forbidden','revoked')}}
  const db=observe(sql=>{if(sql.startsWith(point==='cancel'?'delete from public.teloa_work_budget_reservations ':point)){hit=true;if(point==='cancel')controller.abort(Error('cancelled'));else valid=false}})
  await assert.rejects(p.execute({...ports,authorize:async()=>lease},db,controller.signal),point==='cancel'?/cancelled/:{code:'teloa/forbidden'})
  assert.ok(hit);await unchanged(f);assert.equal((await f.budgets.readOwner(f.ownerId)).usedTokens,23);await p.execute()
 }
})

test('提交后响应丢失仍从原步骤恢复，不二次扣减或重复保留用量',async()=>{
 const f=await ended(),p=await plan(f);await p.start();let committed=false
 await assert.rejects(p.execute(ports,observe(sql=>{if(sql==='commit'){committed=true;throw Error('lost response')}})),/lost response/)
 assert.ok(committed);assert.equal((await p.execute()).deletedCount,2);assert.equal((await f.budgets.readOwner(f.ownerId)).usedTokens,23)
 assert.equal((await pool.query("select count(*)::int n from teloa_work_budget_record_lifecycle where owner_id=$1 and state='purged'",[f.ownerId])).rows[0].n,2)
})

test('未结清和未知用量阻塞准备与执行，伪造空阻塞清单仍不能删除',async()=>{
 for(const unknown of [false,true]){
  const f=await fixture(),work=await f.create(),r=await f.budgets.reserve(f.ownerId,{...work.base,modelRequestId:randomUUID()})
  if(unknown)await f.budgets.settle(f.ownerId,{reservationId:r.id,modelRequestId:r.modelRequestId,providerRequestId:null,tokens:null,moneyMinorUnits:null,currency:null,receiptId:randomUUID()})
  await f.cancel(work);await f.archive();assert.deepEqual((await f.prepare()).blockedBy,['active-writer'])
  const p=await plan(f,b=>({...b,database:{...b.database,blockedBy:[]}}));await p.start()
  await assert.rejects(p.execute(),error=>error instanceof WorkError&&error.details?.reason==='budget-records-unsettled')
  assert.equal((await pool.query('select 1 from teloa_work_budget_reservations where id=$1',[r.id])).rowCount,1)
 }
})

test('固定集合缺失、替换身份、引用哈希变化或保留用量被要求删除均拒绝',async()=>{
 const changes=[
  (b:TeamPurgeManifestBody)=>({...b,database:{...b.database,rows:b.database.rows.slice(1)}}),
  (b:TeamPurgeManifestBody)=>({...b,database:{...b.database,rows:b.database.rows.map((r,i)=>i? r:{...r,key:{id:randomUUID()}})}}),
  (b:TeamPurgeManifestBody)=>({...b,database:{...b.database,rows:b.database.rows.map((r,i)=>i? r:{...r,referenceHash:'0'.repeat(64)})}}),
  (b:TeamPurgeManifestBody)=>({...b,database:{...b.database,rows:[...b.database.rows,{...b.database.rows[0]!,table:'teloa_work_budget_record_lifecycle'}]}}),
 ]
 for(const change of changes){const f=await ended(),p=await plan(f,change);await p.start();await assert.rejects(p.execute(),error=>error instanceof WorkError&&['teloa/version-conflict','teloa/invalid-input'].includes(error.code));await unchanged(f)}
})

test('冻结后用量变化和未登记的单轮来源均拒绝，不补写缺失的旧身份',async()=>{
 const f=await ended(),p=await plan(f);await p.start()
 await pool.query('update teloa_work_budget_reservations set actual_tokens=24 where id=$1',[f.reservation.id]) // 明确并发数据变化夹具。
 await assert.rejects(p.execute(),{code:'teloa/version-conflict'});await unchanged(f)
 const g=await ended();await pool.query('update teloa_work_budget_reservations set round_control_id=null where id=$1',[g.reservation.id])
 assert.deepEqual((await g.prepare()).blockedBy,['unknown-reference'])
})

test('直接删除、跨步骤上下文、只改保留凭据不能绕过原清除事务',async()=>{
 const f=await ended(),p=await plan(f);await p.start()
 await assert.rejects(pool.query('delete from teloa_work_budget_reservations where id=$1',[f.reservation.id]),/original purge request/)
 const db=await pool.connect()
 try{
  await db.query('begin');await db.query("select set_config('teloa.team_purge_owner',$1,true),set_config('teloa.team_purge_request',$2,true),set_config('teloa.team_purge_manifest',$3,true),set_config('teloa.team_purge_step','artifact-records/v1',true)",[f.ownerId,p.request.requestId,p.request.manifestHash])
  await assert.rejects(db.query('delete from teloa_work_budget_reservations where id=$1',[f.reservation.id]),/original purge request/);await db.query('rollback')
  await db.query('begin');await db.query("select set_config('teloa.team_purge_owner',$1,true),set_config('teloa.team_purge_request',$2,true),set_config('teloa.team_purge_manifest',$3,true),set_config('teloa.team_purge_step','budget-records/v1',true)",[f.ownerId,p.request.requestId,p.request.manifestHash])
  // 明确数据库一致性夹具：伪造完全正确的保留凭据，但不删除原记录，提交也必须被延迟约束拒绝。
  await db.query(`update teloa_work_budget_record_lifecycle l set state='purged',tokens=r.actual_tokens,rounds=r.reserved_rounds,usage_started_at=r.created_at,
   usage_ended_at=greatest(r.created_at,coalesce(r.elapsed_ended_at,r.settled_at)),request_id=$2,manifest_hash=$3,row_hash=encode(sha256(convert_to(to_jsonb(r)::text,'UTF8')),'hex')
   from teloa_work_budget_reservations r where l.owner_id=r.owner_id and l.id=r.id and r.id=$1`,[f.reservation.id,p.request.requestId,p.request.manifestHash])
  await assert.rejects(db.query('commit'),/must commit together/)
 }finally{await db.query('rollback');db.release()}
 await unchanged(f);await p.execute()
})

test('新增引用或失去数据库保护时拒绝清除，恢复保护后可沿原请求重试',async()=>{
 const f=await ended(),p=await plan(f);await p.start()
 await pool.query('create table unexpected_budget_consumer(id uuid references teloa_work_budget_reservations(id) on delete cascade)')
 try{await assert.rejects(p.execute(),{code:'teloa/dependency-unavailable'});await unchanged(f)}finally{await pool.query('drop table unexpected_budget_consumer')}
 for(const [table,trigger]of [['teloa_work_budget_reservations','teloa_work_budget_record_identity'],['teloa_work_budget_record_lifecycle','teloa_work_budget_record_consistent']]){
  await pool.query(`alter table ${table} disable trigger ${trigger}`)
  try{await assert.rejects(p.execute(),{code:'teloa/dependency-unavailable'});await unchanged(f)}finally{await pool.query(`alter table ${table} enable trigger ${trigger}`)}
 }
 await p.execute()
})

test('预算或回执行正在被写入时立即拒绝，不反向等待；释放后原请求成功',async()=>{
 for(const row of [false,true]){
  const f=await ended(),p=await plan(f);await p.start();const db=await pool.connect()
  try{await db.query('begin');if(row)await db.query('select id from teloa_work_budget_reservations where id=$1 for update',[f.reservation.id]);else await db.query('select pg_advisory_xact_lock(hashtextextended($1,0))',['teloa/work-budget/'+f.ownerId])
   await assert.rejects(p.execute(),error=>error instanceof WorkError&&error.details?.reason==='budget-changing');await unchanged(f)
  }finally{await db.query('rollback');db.release()}
  await p.execute()
 }
})

test('旧 repeatable-read 快照不能在清除后复活模型请求',async()=>{
 const f=await ended(),p=await plan(f);await p.start();const db=await pool.connect()
 try{
  await db.query('begin isolation level repeatable read');await db.query('select id from teloa_work_budget_reservations where id=$1',[f.reservation.id]);await p.execute()
  await assert.rejects(db.query(`insert into teloa_work_budget_reservations(id,owner_id,budget_account_id,control_generation,model_request_id,kind,reserved_tokens,reserved_rounds,state,created_at,round_control_id)
   values($1,$2,$3,1,$4,'goal',100,1,'reserved',now(),$5)`,[randomUUID(),f.ownerId,f.work.lineage.budgetAccountId,f.reservation.modelRequestId,f.work.lineage.roundControlId]))
 }finally{await db.query('rollback');db.release()}
 assert.equal((await f.budgets.readOwner(f.ownerId)).usedTokens,23)
})

test('许可缺失、异步许可、已取消信号与归档身份错误均不能执行',async()=>{
 const f=await ended(),p=await plan(f);await p.start()
 await assert.rejects(new TeamPurgeBudgetStepService(pool,identity).execute(f.actor,p.request,signal()),{code:'teloa/forbidden'})
 await assert.rejects(p.execute({...ports,verifyReferences:async()=>({assertCurrent:async()=>{}} as unknown as WorkAccessLease)}),{code:'teloa/forbidden'})
 const controller=new AbortController();controller.abort(Error('cancelled'));await assert.rejects(p.execute(ports,pool,controller.signal),/cancelled/)
 await assert.rejects(prepareTeamPurgeBudgetRecords(pool,{...f.actor,ownerId:randomUUID()},f.input,seal,signal()))
 await unchanged(f)
})
