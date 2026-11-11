import test,{before,after,type TestContext} from 'node:test'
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
import {ProjectService} from '../src/work/projects.ts'
import {ProjectRuntimeService} from '../src/work/project-runtime.ts'
import {registerProjectArtifactAccess} from '../src/work/project-artifact-access.ts'
import {ResourceService} from '../src/capabilities/resources.ts'
import {ArtifactService} from '../src/work/artifacts.ts'
import {ArtifactMessageStore} from '../src/work/artifact-messages.ts'
import {ArtifactPublicationRuleService} from '../src/work/artifact-publication-rules.ts'
import type {ArtifactImageReader} from '../src/work/artifact-message-images.ts'
import {lockTeamWorkLifecycle} from '../src/work/team-work-lifecycle.ts'
import {TeamPurgeCommandService} from '../src/work/team-purge-commands.ts'
import {saveTestPurgeManifest} from './team-purge-manifest-fixture.ts'
import {applicationPackage} from './fixtures/application-package.ts'
import {WorkError} from '@teloa/contract'

let pool:Pool,container:StartedPostgreSqlContainer
const identity={id:randomUUID,now:()=>new Date().toISOString()}
const png=Buffer.from('iVBORw0KGgoAAAANSUhEUgAAAAEAAAABCAQAAAC1HAwCAAAAC0lEQVR42mP8/x8AAwMCAO+a1N8AAAAASUVORK5CYII=','base64')
const deferred=<T=void>()=>{let resolve!:(value:T)=>void;const promise=new Promise<T>(r=>{resolve=r});return {promise,resolve}}
const refused=(reason:string)=>(error:unknown)=>error instanceof WorkError&&error.details?.reason===reason
before(async()=>{useLocalContainerRuntime();container=await new PostgreSqlContainer('postgres:17-alpine').start();pool=new Pool({connectionString:container.getConnectionUri()});await initializeTeloaDatabase(pool)},{timeout:120000})
after(async()=>{await pool?.end();await stopTestContainer(container)})

async function fixture(t:TestContext,readImage:ArtifactImageReader=async()=>png){
 const owner=randomUUID(),market=new MarketContentStore(pool,identity),loads=new IndustryLoadService(pool,identity,createIndustryLoadSource(market))
 const team=async(scope:string)=>{
  const space=await new BusinessSpaceService(pool,identity).ensurePersonal(owner)
  const pack=applicationPackage({packageId:scope,skill:false}),manifest={...pack.manifest,purpose:'team',scope}
  const {content}=await market.import({ownerId:owner,kind:'human'},{kind:'industry-template',requestId:randomUUID(),source:{kind:'upload',name:'发布与归档'},manifestPath:'teloa.json',files:[...pack.files.filter(f=>f.path!=='teloa.json'),{path:'teloa.json',bytes:Buffer.from(JSON.stringify(manifest))}]})
  const load=await loads.create(owner,{requestId:randomUUID(),contentId:content.id,contentHash:content.hash,target:{kind:'existing',spaceId:space.id,expectedVersion:space.version}})
  const command={requestId:randomUUID(),loadId:load.id,expectedMappingHash:load.mappingHash}
  return {load,command,unload:()=>loads.unload(owner,command)}
 }
 const sourceTeam=await team('publication-source'),targetTeam=await team('publication-target'),sessionId=randomUUID(),scope=sourceTeam.load.scope
 const project=await new ProjectService(pool,identity).create(owner,{requestId:randomUUID(),fields:{scope,title:'固定来源项目',goal:'核验发布',state:'planning',dueDate:null,links:[],references:[]}})
 const runtime=new ProjectRuntimeService(pool,identity,{inspect:async(o,id)=>{assert.equal(o,owner);assert.equal(id,sessionId);return {sessionId,title:'来源会话',scope,scopes:[scope],kind:'ordinary',submitted:false,running:false}}})
 const resources=new ResourceService(pool,{list:async()=>({schema:'teloa.reference-list/v1',references:[]}),current:async()=>{throw Error('无资料')},read:async()=>{throw Error('无资料')}},identity)
 t.after(()=>runtime.dispose());t.after(registerProjectArtifactAccess(owner,runtime,resources))
 await runtime.bind(owner,{requestId:randomUUID(),sessionId,projectId:project.id,expectedVersion:0,memoryMode:'off'})
 const prepared=await runtime.prepare(owner,{sessionId,messageId:randomUUID(),query:'定版成果'});assert.ok(prepared)
 await runtime.recordUsed(owner,{manifestId:prepared.manifestId,generation:prepared.binding.generation,promptHash:'a'.repeat(64),stage:'dispatched'})
 const source={kind:'session' as const,id:sessionId,scope,version:'source-v1',title:'来源会话'},artifacts=new ArtifactService(pool,identity,async(_owner,value)=>({source:value,sessionIds:[sessionId]}))
 const rules=new ArtifactPublicationRuleService(pool,identity,readImage),request={requestId:randomUUID(),ruleId:randomUUID(),expectedVersion:0,definition:{name:'固定项目自动发布',enabled:true,source:{projectId:project.id,scope},target:{kind:'team' as const,scope:targetTeam.load.scope}}},rule=await rules.save(owner,request)
 const create=async(image=false,requestId=randomUUID())=>{
  const message=image?await new ArtifactMessageStore(pool).save(owner,{sessionId,messageId:randomUUID(),seq:1,role:'assistant',at:identity.now(),text:'固定证据图片',interrupted:false,omittedBlocks:0,images:[{blockIndex:0,attachment:{attachmentId:'native-image',mediaType:'image/png',bytes:png.length,width:1,height:1,name:'evidence.png'}}]}):undefined
  return artifacts.create(owner,{requestId,source,content:{title:'待发布成果',sections:[{id:'body',title:'结论',text:'固定结论'}],snapshotIds:[],messageSnapshotIds:message?[message]:[],note:'核验生命周期'}})
 }
 const jobs=async()=>(await rules.jobs(owner,{})).items
 const disable=()=>rules.save(owner,{...request,requestId:randomUUID(),expectedVersion:rule.version,definition:{...request.definition,enabled:false}})
 return {owner,loads,sourceTeam,targetTeam,source,artifacts,rules,request,rule,create,jobs,disable}
}

async function waitForLifecycleLock(){
 const deadline=Date.now()+5000
 while(Date.now()<deadline){
  if((await pool.query("select 1 from pg_stat_activity where datname=current_database() and query like 'select pg_advisory_xact_lock(%' and cardinality(pg_blocking_pids(pid))>0")).rowCount)return
  await new Promise(resolve=>setTimeout(resolve,15))
 }
 assert.fail('未观察到归档等待实际生命周期事务锁')
}

test('固定待办同时阻塞来源和目标归档，待归档中可完成，重建不重发且历史副本保留',async t=>{
 const f=await fixture(t),artifact=await f.create(),[job]=await f.jobs();assert.ok(job)
 for(const team of [f.sourceTeam,f.targetTeam]){
  const result=await team.unload();assert.equal(result.status,'active');assert.deepEqual(result.pendingUnload?.blockers,[{kind:'artifact-publication',id:job.id}])
 }
 const resumed=new ArtifactPublicationRuleService(pool,identity,async()=>png)
 await resumed.pump(f.owner);const [completed]=await f.jobs();assert.equal(completed!.state,'completed');assert.equal(completed!.attempts,1)
 for(const team of [f.sourceTeam,f.targetTeam])assert.equal((await team.unload()).status,'unloaded')
 assert.equal(await resumed.executeNext(f.owner),false)
 assert.equal((await f.artifacts.list(f.owner,{artifactId:completed!.publicationId}))[0]!.content.title,artifact.content.title)
 const archived=await f.create(),cancelled=(await f.jobs()).find(job=>job.source.artifactId===archived.artifactId)!
 assert.equal(cancelled.state,'cancelled');assert.match(cancelled.error!.message,/已归档/)
 assert.deepEqual(await f.rules.save(f.owner,f.request),f.rule,'原配置回执只读恢复，不因归档重建规则')
 assert.equal((await f.disable()).enabled,false,'已归档时可以停用原规则但不能改变引用')
 await assert.rejects(f.rules.save(f.owner,{...f.request,requestId:randomUUID(),expectedVersion:2}),refused('team-archived'))
})

for(const side of ['sourceTeam','targetTeam'] as const)test(`${side} 待归档停止新自动触发，保留原成果和取消记录，取消归档不重放旧记录`,async t=>{
 const f=await fixture(t);await f.create();const [pending]=await f.jobs();assert.ok(pending)
 await f[side].unload()
 const suppressed=await f.create(),cancelled=(await f.jobs()).find(job=>job.source.artifactId===suppressed.artifactId)!
 assert.equal(cancelled.state,'cancelled');assert.equal(cancelled.attempts,0);assert.match(cancelled.error!.message,/等待归档/)
 assert.equal((await f.artifacts.list(f.owner,{artifactId:suppressed.artifactId})).length,1)
 await assert.rejects(f.rules.retry(f.owner,{requestId:randomUUID(),jobId:cancelled.id,expectedAttempts:0}),{code:'teloa/version-conflict'})
 await f.loads.cancelUnload(f.owner,f[side].command);await f.rules.pump(f.owner)
 assert.equal((await f.jobs()).find(job=>job.id===cancelled.id)!.state,'cancelled')
 assert.equal((await f.jobs()).find(job=>job.id===pending.id)!.state,'completed')
 await f.create();await f.rules.pump(f.owner);assert.equal((await f.jobs()).filter(job=>job.state==='completed').length,2)
})

test('归档前停用取消原待办；改名、换目标或移走旧范围不能越过待归档限制',async t=>{
 const f=await fixture(t);await f.create();await f.sourceTeam.unload()
 for(const definition of [{...f.request.definition,name:'重新启用'}, {...f.request.definition,enabled:false,target:{kind:'team',scope:'general'}}]){
  await assert.rejects(f.rules.save(f.owner,{...f.request,requestId:randomUUID(),expectedVersion:1,definition}),refused('team-draining'))
 }
 const disabled=await f.disable();await f.rules.pump(f.owner);assert.equal((await f.jobs())[0]!.state,'cancelled');assert.equal((await f.sourceTeam.unload()).status,'unloaded')
 assert.deepEqual(await f.rules.list(f.owner,{}),[disabled])
})

for(const side of ['sourceTeam','targetTeam'] as const)test(`${side} 待归档拒绝失败任务重试，取消归档后才可重新受理`,async t=>{
 const f=await fixture(t,async()=>{throw Error('暂时无法读取')});await f.create(true);await f.rules.pump(f.owner)
 const failed=(await f.jobs())[0]!;assert.equal(failed.state,'failed')
 await f.create();await f[side].unload()
 const request={requestId:randomUUID(),jobId:failed.id,expectedAttempts:failed.attempts}
 await assert.rejects(f.rules.retry(f.owner,request),refused('team-draining'))
 assert.equal((await f.jobs()).find(job=>job.id===failed.id)!.state,'failed')
 await f.loads.cancelUnload(f.owner,f[side].command);const retried=await f.rules.retry(f.owner,request)
 const archive={...f[side].command,requestId:randomUUID()}
 await f.loads.unload(f.owner,archive);assert.deepEqual(await f.rules.retry(f.owner,request),retried,'原重试命令重放不重复入队')
 await new ArtifactPublicationRuleService(pool,identity,async()=>png).pump(f.owner)
 assert.equal((await f.loads.unload(f.owner,archive)).status,'unloaded')
})

test('更换目标后，旧待办仍阻塞原固定目标直至取消，新成果只使用新目标',async t=>{
 const f=await fixture(t);await f.create();const [old]=await f.jobs()
 await f.rules.save(f.owner,{...f.request,requestId:randomUUID(),expectedVersion:1,definition:{...f.request.definition,target:{kind:'team',scope:'general'}}})
 assert.deepEqual((await f.targetTeam.unload()).pendingUnload?.blockers,[{kind:'artifact-publication',id:old!.id}])
 await f.rules.pump(f.owner);assert.equal((await f.jobs())[0]!.state,'cancelled');assert.equal((await f.targetTeam.unload()).status,'unloaded')
 await f.create();await f.rules.pump(f.owner)
 const completed=(await f.jobs()).find(job=>job.state==='completed')!;assert.equal(completed.ruleVersion,2)
 assert.equal((await f.artifacts.list(f.owner,{artifactId:completed.publicationId}))[0]!.source.scope,'general')
})

test('多规则共用一次团队状态核验，只取消已归档目标的触发，仍可发布到其他目标',async t=>{
 const f=await fixture(t)
 await f.rules.save(f.owner,{...f.request,requestId:randomUUID(),ruleId:randomUUID(),definition:{...f.request.definition,target:{kind:'team',scope:'general'}}})
 assert.equal((await f.targetTeam.unload()).status,'unloaded')
 const client=await pool.connect(),queries:string[]=[]
 const observed=new Proxy(client,{get(target,key,receiver){
  if(key==='query')return async(...args:unknown[])=>{queries.push(String(args[0]));return Reflect.apply(target.query,target,args)}
  const value=Reflect.get(target,key,receiver);return typeof value==='function'?value.bind(target):value
 }})
 try{
  await client.query('begin')
  await f.artifacts.createInTransaction(observed,f.owner,{requestId:randomUUID(),source:f.source,content:{title:'多目标成果',sections:[{id:'body',title:'结论',text:'固定结论'}],snapshotIds:[],note:'批量核验'}})
  await client.query('commit')
 }catch(error){await client.query('rollback');throw error}finally{client.release()}
 // 成果写入本身一批，全部自动触发再共用一批；不随规则数重复。
 assert.equal(queries.filter(sql=>sql.startsWith('select scope,pg_try_advisory_xact_lock_shared')).length,2)
 assert.equal(queries.filter(sql=>sql.startsWith('select scope,state,false purging')).length,2)
 assert.deepEqual((await f.jobs()).map(job=>job.state).sort(),['cancelled','pending'])
 await f.rules.pump(f.owner);assert.deepEqual((await f.jobs()).map(job=>job.state).sort(),['cancelled','completed'])
})

for(const side of ['sourceTeam','targetTeam'] as const)test(`${side} 生命周期锁冲突不把待办写成失败，新触发整体回滚后可按原请求恢复`,async t=>{
 const f=await fixture(t);await f.create();const before=await f.jobs(),db=await pool.connect(),requestId=randomUUID()
 try{
  await db.query('begin');await lockTeamWorkLifecycle(db,f.owner,f[side].load.scope)
  assert.equal(await f.rules.executeNext(f.owner),false);assert.deepEqual(await f.jobs(),before)
  await assert.rejects(f.create(false,requestId),refused('team-lifecycle-changing'))
  assert.equal((await pool.query('select 1 from teloa_artifacts where owner_id=$1 and request_id=$2',[f.owner,requestId])).rowCount,0)
 }finally{await db.query('rollback');db.release()}
 await f.create(false,requestId);await f.rules.pump(f.owner);assert.equal((await f.jobs()).filter(job=>job.state==='completed').length,2)
})

for(const failed of [false,true])for(const side of ['sourceTeam','targetTeam'] as const)test(`${side} 归档等待已准入发布${failed?'失败回执':'成功回执'}提交，不能越过图片读取中的事务`,async t=>{
 const reading=deferred(),release=deferred(),f=await fixture(t,async()=>{reading.resolve();await release.promise;if(failed)throw Error('附件读取失败');return png})
 await f.create(true);const running=f.rules.executeNext(f.owner);await reading.promise
 let finished=false;const unloading=f[side].unload().then(value=>{finished=true;return value})
 try{await waitForLifecycleLock();assert.equal(finished,false)}finally{release.resolve();await running}
 assert.equal((await unloading).status,'unloaded')
 const [job]=await f.jobs();assert.equal(job!.state,failed?'failed':'completed');assert.equal(job!.attempts,1)
 assert.equal((await pool.query('select 1 from teloa_artifact_publications where owner_id=$1',[f.owner])).rowCount,failed?0:1)
})

for(const side of ['sourceTeam','targetTeam'] as const)test(`${side} 清除保留和开始后冻结规则及引用，旧命令只读恢复，异常残留待办不改写`,async t=>{
 const f=await fixture(t,async()=>{throw Error('附件暂不可用')});await f.create(true);await f.rules.pump(f.owner)
 const [job]=await f.jobs();assert.equal(job!.state,'failed');assert.equal((await f[side].unload()).status,'unloaded')
 const scope=f[side].load.scope,actor={ownerId:f.owner,scopeIds:[scope]},archiveRequestId=f[side].command.requestId
 // 全局清单与授权是显式测试替身；本组核验真实命令、限制、规则入口，未执行物理删除。
 const {request}=await saveTestPurgeManifest(pool,actor,identity,{requestId:randomUUID(),scope,archiveRequestId,impactHash:'a'.repeat(64)})
 const seal={assertCurrent(){}},commands=new TeamPurgeCommandService(pool,identity,{authorize:async()=>seal,verifyManifest:async()=>seal})
 await commands.reserve(actor,request)
 for(const phase of ['reserved','started']){
  if(phase==='started')await commands.start(actor,request)
  await assert.rejects(f.disable(),refused('team-purge-'+phase))
  await assert.rejects(f.rules.retry(f.owner,{requestId:randomUUID(),jobId:job!.id,expectedAttempts:1}),refused('team-purge-'+phase))
  const requestId=randomUUID();await assert.rejects(f.create(false,requestId),refused('team-purge-'+phase))
  assert.equal((await pool.query('select 1 from teloa_artifacts where owner_id=$1 and request_id=$2',[f.owner,requestId])).rowCount,0)
  assert.deepEqual(await f.rules.save(f.owner,f.request),f.rule)
 }
 // 正常归档不会遗留 pending。此 SQL 仅模拟异常残留，验证执行器不会越过清除限制写失败回执。
 await pool.query("update teloa_artifact_publication_jobs set state='pending',error=null where owner_id=$1 and id=$2",[f.owner,job!.id])
 const before=await f.jobs();assert.equal(await f.rules.executeNext(f.owner),false);assert.deepEqual(await f.jobs(),before)
 const other=await fixture(t);await other.create();await other.rules.pump(other.owner);assert.equal((await other.jobs())[0]!.state,'completed')
})
