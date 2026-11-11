import test,{before,after,type TestContext} from 'node:test'
import assert from 'node:assert/strict'
import {randomUUID,createHash} from 'node:crypto'
import {PostgreSqlContainer,type StartedPostgreSqlContainer} from '@testcontainers/postgresql'
import {Pool,stopTestContainer,type PoolClient} from './postgres-test-lifecycle.ts'
import {useLocalContainerRuntime} from './testcontainers-env.ts'
import {initializeTeloaDatabase} from '../src/work/initialize-database.ts'
import {MarketContentStore} from '../src/market/content-store.ts'
import {IndustryLoadService} from '../src/work/industry-loads.ts'
import {createIndustryLoadSource} from '../src/work/industry-load-source.ts'
import {BusinessSpaceService} from '../src/work/business-spaces.ts'
import {ArtifactService} from '../src/work/artifacts.ts'
import {ArtifactPublicationService} from '../src/work/artifact-publications.ts'
import {ArtifactSnapshotStore} from '../src/work/artifact-snapshots.ts'
import {ArtifactMessageStore} from '../src/work/artifact-messages.ts'
import {ArtifactFeedbackService} from '../src/work/artifact-feedback.ts'
import {ArtifactAvailabilityService,assertArtifactAvailable} from '../src/work/artifact-availability.ts'
import {registerArtifactSourceAuthority,readArtifactProvenance} from '../src/work/artifact-provenance.ts'
import {TeamPurgeCommandService} from '../src/work/team-purge-commands.ts'
import {lockTeamWorkLifecycle} from '../src/work/team-work-lifecycle.ts'
import {saveTestPurgeManifest} from './team-purge-manifest-fixture.ts'
import {applicationPackage} from './fixtures/application-package.ts'
import {recordPublicationFixture,recordReference} from './record-publication-fixture.ts'
import {WorkError} from '@teloa/contract'

let pool:Pool,container:StartedPostgreSqlContainer
const identity={id:randomUUID,now:()=>new Date().toISOString()},seal={assertCurrent(){}}
const refused=(reason:string)=>(error:unknown)=>error instanceof WorkError&&error.details?.reason===reason
const deferred=<T=void>()=>{let resolve!:(value:T)=>void;const promise=new Promise<T>(r=>{resolve=r});return {promise,resolve}}
const png=Buffer.from('iVBORw0KGgoAAAANSUhEUgAAAAEAAAABCAQAAAC1HAwCAAAAC0lEQVR42mP8/x8AAwMCAO+a1N8AAAAASUVORK5CYII=','base64')
before(async()=>{useLocalContainerRuntime();container=await new PostgreSqlContainer('postgres:17-alpine').start();pool=new Pool({connectionString:container.getConnectionUri()});await initializeTeloaDatabase(pool)},{timeout:120000})
after(async()=>{await pool?.end();await stopTestContainer(container)})

async function team(owner:string,scope:string){
 const market=new MarketContentStore(pool,identity),space=await new BusinessSpaceService(pool,identity).ensurePersonal(owner),pack=applicationPackage({packageId:'team-'+createHash('sha256').update(scope).digest('hex').slice(0,12),skill:false}),manifest={...pack.manifest,purpose:'team',scope}
 const {content}=await market.import({ownerId:owner,kind:'human'},{kind:'industry-template',requestId:randomUUID(),source:{kind:'upload',name:'成果清除准入'},manifestPath:'teloa.json',files:[...pack.files.filter(f=>f.path!=='teloa.json'),{path:'teloa.json',bytes:Buffer.from(JSON.stringify(manifest))}]})
 const loads=new IndustryLoadService(pool,identity,createIndustryLoadSource(market)),load=await loads.create(owner,{requestId:randomUUID(),contentId:content.id,contentHash:content.hash,target:{kind:'existing',spaceId:space.id,expectedVersion:space.version}})
 const archiveRequestId=randomUUID(),actor={ownerId:owner,scopeIds:[scope]},commands=new TeamPurgeCommandService(pool,identity,{authorize:async()=>seal,verifyManifest:async()=>seal})
 const prepare=async()=>{
  assert.equal((await loads.unload(owner,{requestId:archiveRequestId,loadId:load.id,expectedMappingHash:load.mappingHash})).status,'unloaded')
  // 全局清单／授权为明确替身；真实归档、清单仓与命令只用于验收写入准入，不执行物理清除。
  const {request}=await saveTestPurgeManifest(pool,actor,identity,{requestId:randomUUID(),scope,archiveRequestId,impactHash:'a'.repeat(64)})
  return {request,reserve:()=>commands.reserve(actor,request),start:()=>commands.start(actor,request),cancel:()=>commands.cancel(actor,request)}
 }
 return {scope,prepare}
}

async function fixture(t:TestContext,image=false){
 const owner=randomUUID(),sourceTeam=await team(owner,'purge-source'),targetTeam=await team(owner,'purge-target'),session=randomUUID(),source={kind:'session' as const,id:session,scope:sourceTeam.scope,version:'fixed-v1',title:'固定原会话'}
 let resolved=0,imagesRead=0
 const artifacts=new ArtifactService(pool,{...identity,id:()=> '0'+randomUUID().slice(1)},async(o,s)=>{assert.equal(o,owner);resolved++;return {source:s,sessionIds:[s.id]}})
 const publications=new ArtifactPublicationService(pool,{...identity,id:()=> 'f'+randomUUID().slice(1)},async()=>{imagesRead++;return png}),feedback=new ArtifactFeedbackService(pool,identity),inputs=new ArtifactAvailabilityService(pool,identity.now)
 const bytes=Buffer.from('共享固定文件'),snapshot=await new ArtifactSnapshotStore(pool).save(owner,{schema:'teloa.file-snapshot/v1',sessionId:session,id:'a'.repeat(64),path:'report.txt',sha256:createHash('sha256').update(bytes).digest('hex'),bytes:bytes.length,capturedAt:identity.now(),contentBase64:bytes.toString('base64')})
 const message=image?await new ArtifactMessageStore(pool).save(owner,{sessionId:session,messageId:randomUUID(),seq:1,role:'assistant',at:identity.now(),text:'证据图片',interrupted:false,omittedBlocks:0,images:[{blockIndex:0,attachment:{attachmentId:'image',mediaType:'image/png',bytes:png.length,width:1,height:1,name:'image.png'}}]}):undefined
 const content={title:'固定成果',sections:[{id:'body',title:'正文',text:'原始正文'}],snapshotIds:[snapshot],messageSnapshotIds:message?[message]:[],note:'原版'},request={requestId:randomUUID(),source,content},original=await artifacts.create(owner,request)
 t.after(registerArtifactSourceAuthority(pool,owner,async(_db,o,admitted)=>{assert.equal(o,owner);assert.equal(admitted.projects.length,0);assert.ok(admitted.publications?.every(p=>p.target.scope==='general'))}))
 const publishRequest=async(scope='general')=>{const preview=await publications.preview(owner,{artifactId:original.artifactId,version:1});return {requestId:randomUUID(),source:preview.source,contentHash:preview.contentHash,target:{kind:'team' as const,scope},...(preview.messageImages?{messageImages:preview.messageImages}:{})}}
 return {owner,sourceTeam,targetTeam,source,content,request,original,artifacts,publications,feedback,inputs,publishRequest,resolved:()=>resolved,imagesRead:()=>imagesRead}
}
async function inTransaction<T>(run:(db:PoolClient)=>Promise<T>):Promise<T>{const db=await pool.connect();try{await db.query('begin');const result=await run(db);await db.query('commit');return result}catch(error){await db.query('rollback');throw error}finally{db.release()}}
async function waitForLock(pattern:string){const end=Date.now()+5000;while(Date.now()<end){if((await pool.query('select 1 from pg_stat_activity where datname=current_database() and query like $1 and cardinality(pg_blocking_pids(pid))>0',[pattern])).rowCount)return;await new Promise(r=>setTimeout(r,10))}assert.fail('未观察到真实事务锁等待')}

for(const phase of ['reserved','started'])test(`清除 ${phase} 阻止无发布规则的成果写入、修订、反馈、撤回和预览；历史与原请求可读`,async t=>{
 const f=await fixture(t),publicationRequest=await f.publishRequest(),publication=await f.publications.publish(f.owner,publicationRequest)
 const feedbackRequest={requestId:randomUUID(),artifactId:f.original.artifactId,version:1,sectionId:'body',text:'原反馈',source:f.source},feedback=await f.feedback.add(f.owner,feedbackRequest)
 const revision={artifactId:f.original.artifactId,expectedVersion:1,source:f.source,content:{...f.content,note:'修订版'}},revised=await f.artifacts.revise(f.owner,revision)
 const plan=await f.sourceTeam.prepare();await plan.reserve();if(phase==='started')await plan.start()
 const reason=refused('team-purge-'+phase),before=f.resolved()
 await assert.rejects(f.artifacts.create(f.owner,{...f.request,requestId:randomUUID()}),reason)
 assert.equal(f.resolved(),before,'在读取真实来源前停止新的写入')
 await assert.rejects(f.artifacts.revise(f.owner,{...revision,expectedVersion:2,content:{...revision.content,note:'不能写'}}),reason)
 await assert.rejects(f.feedback.add(f.owner,{...feedbackRequest,requestId:randomUUID(),text:'不能新增'}),reason)
 await assert.rejects(f.artifacts.withdraw(f.owner,{requestId:randomUUID(),artifactId:f.original.artifactId,expectedVersion:2,source:f.source}),reason)
 await assert.rejects(f.publications.preview(f.owner,{artifactId:f.original.artifactId,version:1}),reason)
 await assert.rejects(f.publications.publish(f.owner,{...publicationRequest,requestId:randomUUID()}),reason)
 await assert.rejects(f.inputs.admitInput(f.owner,{sessionId:'new-input',references:[{artifactId:f.original.artifactId,version:1}]}),reason)
 assert.deepEqual(await f.artifacts.create(f.owner,f.request),f.original);assert.deepEqual(await f.artifacts.revise(f.owner,revision),revised)
 assert.deepEqual(await f.feedback.add(f.owner,feedbackRequest),feedback);assert.deepEqual(await f.publications.publish(f.owner,publicationRequest),publication)
 assert.equal((await f.artifacts.list(f.owner,{artifactId:f.original.artifactId})).length,2)
 assert.equal((await f.inputs.availability(f.owner,{artifactId:f.original.artifactId})).state,'available','只读历史状态不隐式改为撤回')
 assert.equal((await pool.query("select 1 from teloa_artifact_input_sources where owner_id=$1 and session_id='new-input'",[f.owner])).rowCount,0)
})

test('原件清除时，独立发布及其实际读入后生成的文件副本仍只按目标范围使用',async t=>{
 const f=await fixture(t),input=await f.publishRequest(),published=await f.publications.publish(f.owner,input),plan=await f.sourceTeam.prepare();await plan.reserve();await plan.start()
 const lease=await f.inputs.admitInput(f.owner,{sessionId:'independent-copy',references:[{artifactId:published.artifactId,version:1}]});await lease.release()
 const copy=await f.artifacts.create(f.owner,{requestId:randomUUID(),source:{...f.source,id:'independent-copy',scope:'general',version:'copy-v1'},content:{...f.content,note:'发布版的普通副本'}})
 const provenance=await readArtifactProvenance(pool,f.owner,{artifactId:copy.artifactId,version:1});assert.deepEqual(provenance.parents,[{artifactId:published.artifactId,version:1}])
 await inTransaction(db=>assertArtifactAvailable(db,f.owner,copy.artifactId,1))
 await f.artifacts.withdraw(f.owner,{requestId:randomUUID(),artifactId:published.artifactId,expectedVersion:1,source:(await f.artifacts.list(f.owner,{artifactId:published.artifactId}))[0]!.source})
 await assert.rejects(inTransaction(db=>assertArtifactAvailable(db,f.owner,copy.artifactId,1)),{code:'teloa/source-unavailable'})
})

test('其他团队的纯文本派生仍沿原输入检查清除范围，不能靠省略文件和更换保存位置绕过',async t=>{
 const f=await fixture(t),session='derived-text',lease=await f.inputs.admitInput(f.owner,{sessionId:session,references:[{artifactId:f.original.artifactId,version:1}]});await lease.release()
 const input={requestId:randomUUID(),source:{...f.source,id:session,scope:'general'},content:{...f.content,snapshotIds:[],note:'纯文本派生'}}
 const prior=await f.artifacts.create(f.owner,input),plan=await f.sourceTeam.prepare();await plan.reserve()
 await assert.rejects(inTransaction(db=>assertArtifactAvailable(db,f.owner,prior.artifactId,1)),refused('team-purge-reserved'))
 const requestId=randomUUID();await assert.rejects(f.artifacts.create(f.owner,{...input,requestId}),refused('team-purge-reserved'))
 assert.equal((await pool.query('select 1 from teloa_artifacts where owner_id=$1 and request_id=$2',[f.owner,requestId])).rowCount,0)
 assert.equal((await f.artifacts.list(f.owner,{artifactId:prior.artifactId})).length,1)
})

test('目标清除阻止新手动发布但不撤回已有副本，原发布与撤回回执可恢复',async t=>{
 const f=await fixture(t),input=await f.publishRequest(f.targetTeam.scope),published=await f.publications.publish(f.owner,input),copy=(await f.artifacts.list(f.owner,{artifactId:published.artifactId}))[0]!
 const withdrawal={requestId:randomUUID(),artifactId:copy.artifactId,expectedVersion:1,source:copy.source},receipt=await f.artifacts.withdraw(f.owner,withdrawal)
 const plan=await f.targetTeam.prepare();await plan.reserve()
 await assert.rejects(f.publications.publish(f.owner,{...input,requestId:randomUUID()}),refused('team-purge-reserved'))
 assert.deepEqual(await f.publications.publish(f.owner,input),published);assert.deepEqual(await f.artifacts.withdraw(f.owner,withdrawal),receipt)
 assert.equal((await f.publications.list(f.owner,{artifactId:f.original.artifactId})).length,1)
})

test('取消开始前清除后可以维护归档成果，其他本人同名团队独立处理',async t=>{
 const f=await fixture(t),plan=await f.sourceTeam.prepare();await plan.reserve()
 const other=await fixture(t);await other.artifacts.create(other.owner,{...other.request,requestId:randomUUID()})
 await plan.cancel();assert.equal((await f.artifacts.create(f.owner,{...f.request,requestId:randomUUID()})).number,1)
 assert.equal((await pool.query('select state from teloa_team_work_gates where owner_id=$1 and scope=$2',[f.owner,f.source.scope])).rows[0].state,'archived')
})

test('正在固化图片的预览先完成事务，清除保留再核验；清除先保留则不读取附件或新增快照',async t=>{
 const f=await fixture(t,true),plan=await f.sourceTeam.prepare(),entered=deferred(),release=deferred();t.after(()=>release.resolve())
 const service=new ArtifactPublicationService(pool,identity,async()=>{entered.resolve();await release.promise;return png})
 const preview=service.preview(f.owner,{artifactId:f.original.artifactId,version:1});await entered.promise
 let reserved=false;const reserving=plan.reserve().then(value=>{reserved=true;return value})
 try{await waitForLock('select pg_advisory_xact_lock(%');assert.equal(reserved,false)}finally{release.resolve()}
 assert.equal((await preview).messageImages!.length,1);await reserving
 const before=(await pool.query('select count(*)::int n from teloa_artifact_snapshots where owner_id=$1',[f.owner])).rows[0].n
 await assert.rejects(f.publications.preview(f.owner,{artifactId:f.original.artifactId,version:1}),refused('team-purge-reserved'))
 assert.equal(f.imagesRead(),0);assert.equal((await pool.query('select count(*)::int n from teloa_artifact_snapshots where owner_id=$1',[f.owner])).rows[0].n,before)
})

test('原模型输入准入持有清除范围锁，释放前保留命令不能通过；同事务重复范围只核验一次',async t=>{
 const f=await fixture(t),plan=await f.sourceTeam.prepare(),lease=await f.inputs.admitInput(f.owner,{sessionId:'consuming',references:[{artifactId:f.original.artifactId,version:1}]})
 let reserved=false;const reserving=plan.reserve().then(value=>{reserved=true;return value})
 try{await waitForLock('select pg_advisory_xact_lock(%');assert.equal(reserved,false)}finally{await lease.release()}
 await reserving
 await assert.rejects(f.inputs.admitInput(f.owner,{sessionId:'later',references:[{artifactId:f.original.artifactId,version:1}]}),refused('team-purge-reserved'))
 await plan.cancel()
 const db=await pool.connect(),queries:string[]=[],observed=new Proxy(db,{get(target,key,receiver){if(key==='query')return async(...args:unknown[])=>{queries.push(String(args[0]));return Reflect.apply(target.query,target,args)};const v=Reflect.get(target,key,receiver);return typeof v==='function'?v.bind(target):v}})
 try{await db.query('begin');const cache={heads:new Map(),provenance:new Map()};for(let n=0;n<10;n++)await assertArtifactAvailable(observed,f.owner,f.original.artifactId,1,cache);await db.query('commit')}catch(error){await db.query('rollback');throw error}finally{db.release()}
 assert.equal(queries.filter(sql=>sql.startsWith('select scope,pg_try_advisory_xact_lock_shared')).length,1)
 assert.equal(queries.filter(sql=>sql.startsWith('select scope,state,false purging')).length,1)
})

test('生命周期锁冲突拒绝新写入但不影响只读历史或原回执，释放后可按原请求重试',async t=>{
 const f=await fixture(t),input={...f.request,requestId:randomUUID()},db=await pool.connect()
 try{await db.query('begin');await lockTeamWorkLifecycle(db,f.owner,f.source.scope);await assert.rejects(f.artifacts.create(f.owner,input),refused('team-lifecycle-changing'));assert.deepEqual(await f.artifacts.create(f.owner,f.request),f.original);assert.equal((await f.artifacts.list(f.owner,{artifactId:f.original.artifactId})).length,1)}finally{await db.query('rollback');db.release()}
 assert.equal((await f.artifacts.create(f.owner,input)).number,1)
})

for(const side of ['source','target'])test(`实际业务记录的 ${side} 团队清除后停止新发布，固定 JSON 文件及原发布回执保持`,async t=>{
 const f=await recordPublicationFixture(pool,t),targetTeam=await team(f.owner,'record-target')
 const preview=await f.publications.previewRecord(f.owner,{reference:recordReference(f.record)}),input={requestId:randomUUID(),source:preview.source,contentHash:preview.contentHash,target:{kind:'team',scope:targetTeam.scope}},published=await f.publications.publish(f.owner,input)
 const plan=side==='target'?await targetTeam.prepare():await(async()=>{
  // 此来源由业务配置管理，其完整归档入口不属于本组；这里只注入明确归档事实。
  const archiveRequestId=randomUUID(),actor={ownerId:f.owner,scopeIds:[f.scope]}
  await pool.query("insert into teloa_team_work_gates values($1,$2,'archived',$3,$4,$5,$6,$6,'[]',false)",[f.owner,f.scope,randomUUID(),archiveRequestId,'b'.repeat(64),identity.now()])
  const {request}=await saveTestPurgeManifest(pool,actor,identity,{requestId:randomUUID(),scope:f.scope,archiveRequestId,impactHash:'a'.repeat(64)})
  const commands=new TeamPurgeCommandService(pool,identity,{authorize:async()=>seal,verifyManifest:async()=>seal})
  return {reserve:()=>commands.reserve(actor,request),start:()=>commands.start(actor,request)}
 })();await plan.reserve();await plan.start()
 await assert.rejects(f.publications.publish(f.owner,{...input,requestId:randomUUID()}),refused('team-purge-started'))
 assert.deepEqual(await f.publications.publish(f.owner,input),published)
 assert.equal((await f.artifacts.list(f.owner,{artifactId:published.artifactId}))[0]!.content.snapshotIds.length,1)
})
