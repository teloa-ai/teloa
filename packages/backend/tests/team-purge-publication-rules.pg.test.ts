import test,{before,after,type TestContext} from 'node:test'
import assert from 'node:assert/strict'
import {randomUUID} from 'node:crypto'
import {PostgreSqlContainer,type StartedPostgreSqlContainer} from '@testcontainers/postgresql'
import type {PoolClient} from 'pg'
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
import {ArtifactPublicationRuleService} from '../src/work/artifact-publication-rules.ts'
import {prepareTeamPurgeArtifactRecords} from '../src/work/team-purge-artifact-preparation.ts'
import {prepareTeamPurgePublicationRules} from '../src/work/team-purge-publication-rules.ts'
import {TeamPurgeArtifactStepService,type TeamPurgeArtifactStepPorts} from '../src/work/team-purge-artifact-step.ts'
import {TeamPurgePublicationRuleStepService} from '../src/work/team-purge-publication-rule-step.ts'
import {TeamPurgeCommandService} from '../src/work/team-purge-commands.ts'
import {TeamPurgeManifestStore,teamPurgeManifestCommand,teamPurgeManifestEvidenceHash as hash,type TeamPurgeManifestBody} from '../src/work/team-purge-manifests.ts'
import {applicationPackage} from './fixtures/application-package.ts'
import {WorkError} from '@teloa/contract'

let pool:Pool,container:StartedPostgreSqlContainer
const identity={id:randomUUID,now:()=>new Date().toISOString()},signal=()=>new AbortController().signal,seal=Object.freeze({assertCurrent(){return undefined}})
const deferred=()=>{let resolve!:()=>void;const promise=new Promise<void>(r=>{resolve=r});return {promise,resolve}}
before(async()=>{useLocalContainerRuntime();container=await new PostgreSqlContainer('postgres:17-alpine').start();pool=new Pool({connectionString:container.getConnectionUri()});await initializeTeloaDatabase(pool)},{timeout:120000})
after(async()=>{await pool?.end();await stopTestContainer(container)})

/** 真实团队、项目、规则、自动发布和归档；原生存储及全局授权／引用租约明确使用夹具，不声称完整团队清除验收。 */
async function fixture(t:TestContext){
 const ownerId=randomUUID(),scope='publication-purge',actor={ownerId,scopeIds:[scope]},space=await new BusinessSpaceService(pool,identity).ensurePersonal(ownerId)
 const market=new MarketContentStore(pool,identity),loads=new IndustryLoadService(pool,identity,createIndustryLoadSource(market))
 const pack=applicationPackage({packageId:scope,skill:false}),content=await market.import({ownerId,kind:'human'},{kind:'industry-template',requestId:randomUUID(),source:{kind:'upload',name:'发布清除'},manifestPath:'teloa.json',files:[...pack.files.filter(f=>f.path!=='teloa.json'),{path:'teloa.json',bytes:Buffer.from(JSON.stringify({...pack.manifest,purpose:'team',scope}))}]})
 const load=await loads.create(ownerId,{requestId:randomUUID(),contentId:content.content.id,contentHash:content.content.hash,target:{kind:'existing',spaceId:space.id,expectedVersion:space.version}})
 const project=async(s=scope)=>new ProjectService(pool,identity).create(ownerId,{requestId:randomUUID(),fields:{scope:s,title:'发布来源',goal:'清除核验',state:'planning',dueDate:null,links:[],references:[]}})
 const sourceProject=await project(),externalProject=await project('general'),sessionId=randomUUID()
 const runtime=new ProjectRuntimeService(pool,identity,{inspect:async()=>({sessionId,title:'来源会话',scope,scopes:[scope],kind:'ordinary',submitted:false,running:false})})
 const resources=new ResourceService(pool,{list:async()=>({schema:'teloa.reference-list/v1',references:[]}),current:async()=>{throw Error('无资料')},read:async()=>{throw Error('无资料')}},identity)
 t.after(()=>runtime.dispose());t.after(registerProjectArtifactAccess(ownerId,runtime,resources))
 await runtime.bind(ownerId,{requestId:randomUUID(),sessionId,projectId:sourceProject.id,expectedVersion:0,memoryMode:'off'})
 const prepared=await runtime.prepare(ownerId,{sessionId,messageId:randomUUID(),query:'保存来源'});assert.ok(prepared)
 await runtime.recordUsed(ownerId,{manifestId:prepared.manifestId,generation:prepared.binding.generation,promptHash:'a'.repeat(64),stage:'dispatched'})
 const source={kind:'session' as const,id:sessionId,scope,version:'v1',title:'来源会话'},artifacts=new ArtifactService(pool,identity,async(_owner,value)=>({source:value,sessionIds:[sessionId]}))
 const rules=new ArtifactPublicationRuleService(pool,identity),request={requestId:randomUUID(),ruleId:randomUUID(),expectedVersion:0,definition:{name:'自动发布',enabled:true,source:{projectId:sourceProject.id,scope},target:{kind:'team' as const,scope:'general'}}}
 const rule=await rules.save(ownerId,request)
 const create=()=>artifacts.create(ownerId,{requestId:randomUUID(),source,content:{title:'成果',sections:[{id:'body',title:'结论',text:'待独立保留的正文'}],snapshotIds:[],note:'原始成果'}})
 const jobs=async()=>(await rules.jobs(ownerId,{})).items
 const archiveRequestId=randomUUID(),archive=()=>loads.unload(ownerId,{requestId:archiveRequestId,loadId:load.id,expectedMappingHash:load.mappingHash})
 const native={evidenceHash:'a'.repeat(64),blockedBy:[],sessions:[]},ports:TeamPurgeArtifactStepPorts={authorize:async()=>seal,verifyReferences:async()=>seal}
 const scan=()=>prepareTeamPurgePublicationRules(pool,actor,{scope,archiveRequestId},seal,signal())
 const commands=new TeamPurgeCommandService(pool,identity,{authorize:async()=>seal,verifyManifest:async()=>seal})
 const prepare=async(change?:(body:TeamPurgeManifestBody)=>TeamPurgeManifestBody)=>{
  const records=await prepareTeamPurgeArtifactRecords(pool,actor,{scope,archiveRequestId,native},seal,signal()),rules=await scan()
  const body:TeamPurgeManifestBody={schema:'teloa.team-purge-manifest/v1',ownerId,requestId:randomUUID(),scope,archiveRequestId,impactHash:'b'.repeat(64),native,
   database:{evidenceHash:hash([records.evidenceHash,rules.evidenceHash]),blockedBy:[...new Set([...records.blockedBy,...rules.blockedBy])],rows:[...records.rows,...rules.rows]},files:{evidenceHash:'c'.repeat(64),blockedBy:[],items:[]}}
  const manifest=await new TeamPurgeManifestStore(pool,identity).save(actor,change?change(body):body),request=teamPurgeManifestCommand(manifest)
  return {manifest,request,rules,records,start:async()=>{await commands.reserve(actor,request);await commands.start(actor,request)},recordsStep:()=>new TeamPurgeArtifactStepService(pool,identity,ports).execute(actor,request,signal())}
 }
 const execute=(request:unknown,p:TeamPurgeArtifactStepPorts=ports,db:Pool=pool,s=signal())=>new TeamPurgePublicationRuleStepService(db,identity,p).execute(actor,request,s)
 return {ownerId,scope,actor,rule,request,rules,artifacts,create,jobs,archive,archiveRequestId,prepare,scan,execute,ports,externalProject,commands}
}
const saveNext=async(f:Awaited<ReturnType<typeof fixture>>,expectedVersion=1,definition=f.request.definition)=>f.rules.save(f.ownerId,{...f.request,requestId:randomUUID(),expectedVersion,definition})
async function rulesPresent(f:Awaited<ReturnType<typeof fixture>>,versions=1){
 assert.equal((await pool.query('select count(*)::int n from teloa_artifact_publication_rules where owner_id=$1 and rule_id=$2',[f.ownerId,f.rule.id])).rows[0].n,1)
 assert.equal((await pool.query('select count(*)::int n from teloa_artifact_publication_rule_versions where owner_id=$1 and rule_id=$2',[f.ownerId,f.rule.id])).rows[0].n,versions)
 assert.equal((await pool.query('select state from teloa_artifact_publication_rule_lifecycle where owner_id=$1 and rule_id=$2',[f.ownerId,f.rule.id])).rows[0].state,'live')
 assert.equal((await pool.query("select count(*)::int n from teloa_team_purge_step_receipts where owner_id=$1 and step='publication-rules/v1'",[f.ownerId])).rows[0].n,0)
}
function observe(onQuery:(sql:string)=>void):Pool{return new Proxy(pool,{get(target,key,receiver){
 if(key==='connect')return async()=>{const db=await target.connect();return new Proxy(db,{get(client,name,r){if(name==='query')return async(...args:unknown[])=>{const result=await Reflect.apply(client.query,client,args);onQuery(String(args[0]));return result};const value=Reflect.get(client,name,r);return typeof value==='function'?value.bind(client):value}})}
 const value=Reflect.get(target,key,receiver);return typeof value==='function'?value.bind(target):value
}})}

test('实际自动发布后清除完整规则历史，独立副本保留，规则 ID 永久封存且原回执可重放',async t=>{
 const f=await fixture(t),original=await f.create();await f.rules.pump(f.ownerId)
 const [job]=await f.jobs();assert.equal(job!.state,'completed');const copyBefore=await f.artifacts.list(f.ownerId,{artifactId:job!.publicationId})
 await saveNext(f,1,{...f.request.definition,enabled:false,name:'已停用规则'});assert.equal((await f.archive()).status,'unloaded')
 const plan=await f.prepare();assert.deepEqual(plan.rules.blockedBy,[]);assert.equal(plan.rules.dependencies.length,1);assert.equal(plan.rules.dependencies[0]!.artifactId,original.artifactId)
 assert.equal(plan.rules.rows.length,5);assert.ok(Object.isFrozen(plan.rules.rows));assert.ok(!JSON.stringify(plan.rules).includes('已停用规则'))
 await plan.start();await plan.recordsStep();const receipt=await f.execute(plan.request)
 assert.equal(receipt.step,'publication-rules/v1');assert.equal(receipt.deletedCount,5);assert.ok(Object.isFrozen(receipt))
 assert.deepEqual(await f.rules.list(f.ownerId,{}),[]);assert.deepEqual(await f.jobs(),[])
 for(const table of ['teloa_artifact_publication_rule_versions','teloa_artifact_publication_rule_commands'])assert.equal((await pool.query(`select count(*)::int n from ${table} where owner_id=$1`,[f.ownerId])).rows[0].n,0)
 assert.deepEqual(await f.artifacts.list(f.ownerId,{artifactId:job!.publicationId}),copyBefore)
 const lifecycle=(await pool.query('select * from teloa_artifact_publication_rule_lifecycle where owner_id=$1',[f.ownerId])).rows[0]
 assert.equal(lifecycle.state,'purged');assert.equal(lifecycle.request_id,plan.request.requestId);assert.equal(lifecycle.manifest_hash,plan.request.manifestHash)
 assert.deepEqual(await f.execute(plan.request,{...f.ports,verifyReferences:async()=>assert.fail('重放不能再扫描或删除')}),receipt)
 assert.equal((await f.commands.get(f.actor,plan.request))!.state,'started')
 const definition={...f.request.definition,source:{projectId:f.externalProject.id,scope:'general'}}
 await assert.rejects(f.rules.save(f.ownerId,{...f.request,requestId:randomUUID(),definition}),{code:'teloa/conflict',details:{reason:'publication-rule-purged'}})
 assert.equal((await f.rules.save(f.ownerId,{...f.request,requestId:randomUUID(),ruleId:randomUUID(),definition})).version,1)
 for(const sql of ["delete from teloa_artifact_publication_rule_lifecycle where owner_id=$1","update teloa_artifact_publication_rule_lifecycle set state='live',request_id=null,manifest_hash=null,row_hash=null where owner_id=$1 and state='purged'"])await assert.rejects(pool.query(sql,[f.ownerId]),/immutable/)
})

test('命令开始、当前本人授权、全局引用许可和原成果回执缺一不可',async t=>{
 const f=await fixture(t);await f.archive();const plan=await f.prepare()
 await f.commands.reserve(f.actor,plan.request);await assert.rejects(f.execute(plan.request),{code:'teloa/conflict'})
 await f.commands.start(f.actor,plan.request)
 await assert.rejects(new TeamPurgePublicationRuleStepService(pool,identity).execute(f.actor,plan.request,signal()),{code:'teloa/forbidden'})
 await assert.rejects(f.execute(plan.request),{code:'teloa/conflict',details:{reason:'artifact-records-pending'}})
 await plan.recordsStep()
 for(const authorize of [async()=>undefined,async()=>({assertCurrent(){return Promise.reject(Error('async'))}})])await assert.rejects(f.execute(plan.request,{...f.ports,authorize} as never),{code:'teloa/forbidden'})
 await assert.rejects(f.execute(plan.request,{...f.ports,verifyReferences:async()=>undefined} as never),{code:'teloa/forbidden'})
 await assert.rejects(new TeamPurgePublicationRuleStepService(pool,identity,f.ports).execute({...f.actor,scopeIds:[]},plan.request,signal()),{code:'teloa/forbidden'})
 await assert.rejects(new TeamPurgePublicationRuleStepService(pool,identity,f.ports).execute({...f.actor,ownerId:randomUUID()},plan.request,signal()),{code:'teloa/not-found'})
 await rulesPresent(f);await f.execute(plan.request)
 await assert.rejects(f.execute(plan.request,{...f.ports,authorize:async()=>({assertCurrent(){throw new WorkError('teloa/forbidden','撤权')}})}),{code:'teloa/forbidden'})
})

test('迁到其他团队的规则保留完整历史，不能只按某一旧版本删除其他团队配置',async t=>{
 const f=await fixture(t);await f.create();await f.rules.pump(f.ownerId)
 const moved=await saveNext(f,1,{...f.request.definition,source:{projectId:f.externalProject.id,scope:'general'}})
 await f.archive();const plan=await f.prepare();assert.deepEqual(plan.rules.blockedBy,[]);assert.equal(plan.rules.rows.length,5);assert.ok(plan.rules.rows.every(row=>row.action==='retain'))
 await plan.start();await plan.recordsStep();const receipt=await f.execute(plan.request)
 assert.equal(receipt.deletedCount,0);assert.deepEqual(await f.rules.list(f.ownerId,{}),[moved]);assert.deepEqual(await f.jobs(),[])
 assert.equal((await pool.query('select state from teloa_artifact_publication_rule_lifecycle where owner_id=$1',[f.ownerId])).rows[0].state,'live')
})

test('原清单中的保留规则在其他团队正常追加版本后，仍可完成原清除而不删除新历史',async t=>{
 const f=await fixture(t),definition={...f.request.definition,source:{projectId:f.externalProject.id,scope:'general'}}
 await saveNext(f,1,definition);await f.archive();const plan=await f.prepare();await plan.start();await plan.recordsStep()
 const current=await saveNext(f,2,{...definition,name:'其他团队的新版本'})
 assert.equal((await f.execute(plan.request)).deletedCount,0);assert.deepEqual(await f.rules.list(f.ownerId,{}),[current])
 assert.equal((await pool.query('select count(*)::int n from teloa_artifact_publication_rule_versions where owner_id=$1',[f.ownerId])).rows[0].n,3)
})

test('保留规则可追加版本不代表可篡改原头或省略不可变历史的清单证据',async t=>{
 for(const kind of ['head','reference','missing-version'] as const){
  const f=await fixture(t),definition={...f.request.definition,source:{projectId:f.externalProject.id,scope:'general'}}
  await saveNext(f,1,definition);await f.archive()
  const plan=await f.prepare(body=>({...body,database:{...body.database,rows:kind==='missing-version'?body.database.rows.filter(r=>r.table!=='teloa_artifact_publication_rule_versions'||r.key.version!==1):body.database.rows.map(r=>r.table==='teloa_artifact_publication_rules'?kind==='head'?{...r,rowHash:'f'.repeat(64)}:{...r,referenceHash:'f'.repeat(64)}:r)}}))
  await plan.start();await plan.recordsStep();await saveNext(f,2,{...definition,name:'新版本'})
  await assert.rejects(f.execute(plan.request),{code:'teloa/version-conflict'});await rulesPresent(f,3)
 }
})

test('从外部迁入的启用规则必须先停用，停用后跨团队历史保留',async t=>{
 const f=await fixture(t)
 const external=await f.rules.save(f.ownerId,{...f.request,requestId:randomUUID(),ruleId:randomUUID(),definition:{...f.request.definition,enabled:false,source:{projectId:f.externalProject.id,scope:'general'}}})
 await saveNext(f,1,{...f.request.definition,enabled:false})
 const request={requestId:randomUUID(),ruleId:external.id,expectedVersion:1,definition:f.request.definition}
 await f.rules.save(f.ownerId,request);await f.archive()
 assert.deepEqual((await f.scan()).blockedBy,['active-writer'])
 await f.rules.save(f.ownerId,{...request,requestId:randomUUID(),expectedVersion:2,definition:{...request.definition,enabled:false}})
 const plan=await f.prepare();assert.deepEqual(plan.rules.blockedBy,[]);assert.equal(plan.rules.rows.filter(r=>r.action==='retain').length,7)
 await plan.start();await plan.recordsStep();await f.execute(plan.request)
 assert.deepEqual((await f.rules.list(f.ownerId,{})).map(r=>r.id),[external.id])
})

test('其他团队仍向待清除团队自动发布时阻塞；停用后仅保留外部规则，不误归成本团队所有',async t=>{
 const f=await fixture(t),external=await f.rules.save(f.ownerId,{...f.request,requestId:randomUUID(),ruleId:randomUUID(),definition:{...f.request.definition,source:{projectId:f.externalProject.id,scope:'general'},target:{kind:'team',scope:f.scope}}})
 await f.archive();assert.deepEqual((await f.scan()).blockedBy,['active-writer'])
 await f.rules.save(f.ownerId,{requestId:randomUUID(),ruleId:external.id,expectedVersion:1,definition:{name:external.name,enabled:false,source:external.source,target:external.target}})
 const plan=await f.prepare();await plan.start();await plan.recordsStep();await f.execute(plan.request)
 assert.deepEqual((await f.rules.list(f.ownerId,{})).map(r=>[r.id,r.enabled]),[[external.id,false]])
})

test('保存与重试的命令历史均随规则删除；重试回执不依赖已经删除的待办正文',async t=>{
 const f=await fixture(t);await f.create();const [job]=await f.jobs()
 // 故障状态为明确 SQL 夹具，重试、完成、归档、准备和清除走真实服务。
 await pool.query("update teloa_artifact_publication_jobs set state='failed',attempts=1,error=$3 where owner_id=$1 and id=$2",[f.ownerId,job!.id,JSON.stringify({code:'teloa/host-unavailable',message:'模拟外部服务失败'})])
 await f.rules.retry(f.ownerId,{requestId:randomUUID(),jobId:job!.id,expectedAttempts:1});await f.rules.pump(f.ownerId);await f.archive()
 const plan=await f.prepare();assert.equal(plan.rules.rows.length,4);await plan.start();await plan.recordsStep();assert.equal((await f.execute(plan.request)).deletedCount,4)
})

test('原清单遗漏的发布待办不能通过空成果步骤回执抹掉',async t=>{
 const f=await fixture(t);await f.create();await f.rules.pump(f.ownerId);await f.archive()
 const plan=await f.prepare(body=>({...body,database:{...body.database,rows:body.database.rows.filter(r=>r.table.startsWith('teloa_artifact_publication_rule'))}}))
 await plan.start();await plan.recordsStep();await assert.rejects(f.execute(plan.request),{code:'teloa/conflict',details:{reason:'publication-rule-jobs-retained'}});await rulesPresent(f)
})

test('规则依附外部成果的异常待办明确阻塞，不扩大本团队成果的清除范围',async t=>{
 const f=await fixture(t),external=await new ArtifactService(pool,identity,async(_owner,source)=>({source,sessionIds:[]})).create(f.ownerId,{requestId:randomUUID(),source:{kind:'session',id:'external',scope:'general',version:'v1',title:'外部来源'},content:{title:'外部成果',sections:[{id:'body',title:'正文',text:'保留'}],snapshotIds:[],note:'外部范围'}})
 // 直接 SQL 构造结构合法但来源不符合规则的失败待办，验证不能把异常归属当作删除许可。
 await pool.query(`insert into teloa_artifact_publication_jobs values($1,$2,$3,1,$4,1,$5,'failed',1,null,$6,$7,$7)`,[f.ownerId,randomUUID(),f.rule.id,external.artifactId,['external'],JSON.stringify({code:'teloa/forbidden',message:'来源范围不一致'}),identity.now()])
 await f.archive();const prepared=await f.scan();assert.deepEqual(prepared.blockedBy,['unknown-reference']);assert.equal(prepared.dependencies[0]!.artifactId,external.artifactId)
 const plan=await f.prepare();await assert.rejects(plan.start(),{code:'teloa/conflict'});await rulesPresent(f)
 assert.equal((await f.artifacts.list(f.ownerId,{artifactId:external.artifactId})).length,1)
})

test('准备始终要求当前本人许可和原归档身份，清除保留后不重新准备',async t=>{
 const f=await fixture(t),input={scope:f.scope,archiveRequestId:f.archiveRequestId}
 await assert.rejects(f.scan(),{code:'teloa/version-conflict'});await f.archive()
 await assert.rejects(prepareTeamPurgePublicationRules(pool,{...f.actor,scopeIds:[]},input,seal,signal()),{code:'teloa/forbidden'})
 await assert.rejects(prepareTeamPurgePublicationRules(pool,f.actor,{...input,archiveRequestId:randomUUID()},seal,signal()),{code:'teloa/version-conflict'})
 await assert.rejects(prepareTeamPurgePublicationRules(pool,f.actor,input,{assertCurrent:async()=>undefined} as never,signal()),{code:'teloa/forbidden'})
 let valid=true;const revoked=observe(sql=>{if(sql.includes('select distinct rule_id'))valid=false})
 await assert.rejects(prepareTeamPurgePublicationRules(revoked,f.actor,input,{assertCurrent(){if(!valid)throw new WorkError('teloa/forbidden','撤权')}},signal()),{code:'teloa/forbidden'})
 const plan=await f.prepare();await f.commands.reserve(f.actor,plan.request);await assert.rejects(f.scan(),{code:'teloa/conflict',details:{scope:f.scope,reason:'team-purge-reserved'}})
 await f.commands.cancel(f.actor,plan.request);assert.equal((await f.scan()).rows.length,3)
})

for(const kind of ['partial','owner','hash','action','changed'] as const)test(`执行复核拒绝 ${kind} 规则清单，不重算删除目标`,async t=>{
 const f=await fixture(t);await f.archive()
 const plan=await f.prepare(body=>({...body,database:{...body.database,rows:kind==='partial'?body.database.rows.filter(r=>r.table!=='teloa_artifact_publication_rule_commands'):body.database.rows.map(r=>kind==='owner'?{...r,key:{...r.key,owner_id:randomUUID()}}:kind==='hash'?{...r,rowHash:'f'.repeat(64)}:kind==='action'?{...r,action:'retain'}:r)}}))
 if(kind==='changed')await saveNext(f,1,{...f.request.definition,enabled:false,name:'准备后修改'})
 await plan.start();await plan.recordsStep();await assert.rejects(f.execute(plan.request),{code:kind==='owner'?'teloa/invalid-input':'teloa/version-conflict'});await rulesPresent(f,kind==='changed'?2:1)
})

for(const cancelled of [false,true])test(`${cancelled?'取消':'撤权'}发生在永久标记和部分删除后，整笔事务回滚并可重试`,async t=>{
 const f=await fixture(t);await f.archive();const plan=await f.prepare();await plan.start();await plan.recordsStep()
 const controller=new AbortController();let valid=true,deletes=0
 const lease={assertCurrent(){if(!valid)throw new WorkError('teloa/forbidden','撤权');return undefined}}
 const db=observe(sql=>{if(sql.startsWith('delete from public.')){deletes++;if(cancelled)controller.abort(Error('cancelled'));else valid=false}})
 await assert.rejects(f.execute(plan.request,{...f.ports,authorize:async()=>lease},db,controller.signal),cancelled?/cancelled/:{code:'teloa/forbidden'})
 assert.equal(deletes,1);await rulesPresent(f);assert.equal((await f.execute(plan.request)).deletedCount,3)
})

test('提交后响应丢失恢复原回执，不重复删除或重建规则',async t=>{
 const f=await fixture(t);await f.archive();const plan=await f.prepare();await plan.start();await plan.recordsStep()
 await assert.rejects(f.execute(plan.request,f.ports,observe(sql=>{if(sql==='commit')throw Error('reply lost')})),/reply lost/)
 const receipt=await f.execute(plan.request,{...f.ports,verifyReferences:async()=>assert.fail('已经提交不得重执行')})
 assert.equal(receipt.deletedCount,3);assert.deepEqual(await f.rules.list(f.ownerId,{}),[])
 assert.equal((await pool.query("select count(*)::int n from teloa_team_purge_step_receipts where owner_id=$1 and step='publication-rules/v1'",[f.ownerId])).rows[0].n,1)
})

async function waitForBlocked(pattern:string){const end=Date.now()+5000;while(Date.now()<end){if((await pool.query('select 1 from pg_stat_activity where datname=current_database() and query like $1 and cardinality(pg_blocking_pids(pid))>0',[pattern])).rowCount)return;await new Promise(resolve=>setTimeout(resolve,10))}assert.fail('未观察到真实数据库锁等待')}
for(const repeatable of [false,true])test(`${repeatable?'旧 Repeatable Read 快照':'并发插入'}不能在清除提交后复活规则版本`,async t=>{
 const f=await fixture(t);await f.archive();const plan=await f.prepare();await plan.start();await plan.recordsStep()
 const late=await pool.connect();t.after(()=>late.release());await late.query(repeatable?'begin isolation level repeatable read':'begin')
 await late.query('select state from teloa_artifact_publication_rule_lifecycle where owner_id=$1',[f.ownerId])
 const entered=deferred(),release=deferred();t.after(()=>release.resolve())
 const first=f.execute(plan.request,{...f.ports,verifyReferences:async()=>{entered.resolve();await release.promise;return seal}})
 await entered.promise
 const insert=late.query('insert into teloa_artifact_publication_rule_versions values($1,$2,2,$3)',[f.ownerId,f.rule.id,JSON.stringify({...f.rule,version:2})])
 const rejected=assert.rejects(insert,repeatable?{code:'40001'}:{code:'23514',constraint:'teloa_artifact_publication_rule_purged'})
 await waitForBlocked('insert into teloa_artifact_publication_rule_versions%')
 const second=f.execute(plan.request);release.resolve();const [one,two]=await Promise.all([first,second]);await rejected;await late.query('rollback');assert.deepEqual(one,two)
 assert.deepEqual(await f.rules.list(f.ownerId,{}),[])
})

test('新增入站级联外键必须显式适配，不得借规则删除连带清掉清单之外的行',async t=>{
 const f=await fixture(t);await f.archive();const plan=await f.prepare();await plan.start();await plan.recordsStep()
 await pool.query('create table rule_purge_external(owner_id text,rule_id uuid,foreign key(owner_id,rule_id) references teloa_artifact_publication_rules(owner_id,rule_id) on delete cascade)')
 try{
  await pool.query('insert into rule_purge_external values($1,$2)',[f.ownerId,f.rule.id])
  await assert.rejects(f.execute(plan.request),{code:'teloa/dependency-unavailable'});await rulesPresent(f)
  assert.equal((await pool.query('select count(*)::int n from rule_purge_external')).rows[0].n,1)
 }finally{await pool.query('drop table rule_purge_external')}
 assert.equal((await f.execute(plan.request)).deletedCount,3)
})

async function purgeContext(db:PoolClient,f:Awaited<ReturnType<typeof fixture>>,request:{requestId:string;manifestHash:string},step='publication-rules/v1'){
 await db.query("select set_config('teloa.team_purge_owner',$1,true),set_config('teloa.team_purge_request',$2,true),set_config('teloa.team_purge_manifest',$3,true),set_config('teloa.team_purge_step',$4,true)",[f.ownerId,request.requestId,request.manifestHash,step])
}
test('数据库删除入口严格区分规则与成果步骤，完成回执关闭入口且更新历史始终拒绝',async t=>{
 const f=await fixture(t);await f.archive();const plan=await f.prepare();await plan.start();await plan.recordsStep()
 for(const kind of ['wrong-step','wrong-hash','update'] as const){
  const db=await pool.connect()
  try{await db.query('begin');await purgeContext(db,f,kind==='wrong-hash'?{...plan.request,manifestHash:'f'.repeat(64)}:plan.request,kind==='wrong-step'?'artifact-records/v1':'publication-rules/v1')
   await assert.rejects(db.query(kind==='update'?'update teloa_artifact_publication_rule_versions set snapshot=snapshot where owner_id=$1':'delete from teloa_artifact_publication_rule_versions where owner_id=$1',[f.ownerId]),/immutable/)
  }finally{await db.query('rollback');db.release()}
 }
 const head=(await pool.query('select to_jsonb(h) value from teloa_artifact_publication_rules h where owner_id=$1',[f.ownerId])).rows[0].value
 await f.execute(plan.request)
 const db=await pool.connect()
 try{await db.query('begin');await purgeContext(db,f,plan.request)
  assert.equal((await db.query("select teloa_team_purge_row_admitted('teloa_artifact_publication_rules',$1::jsonb,jsonb_build_object('owner_id',$2::text,'rule_id',$3::uuid)) admitted",[JSON.stringify(head),f.ownerId,f.rule.id])).rows[0].admitted,false)
 }finally{await db.query('rollback');db.release()}
})

test('永久身份按本人隔离，并拒绝晚到的旧保存命令重新留下历史',async t=>{
 const f=await fixture(t),other=await fixture(t);await f.archive();const plan=await f.prepare();await plan.start();await plan.recordsStep();await f.execute(plan.request)
 const rule=await other.rules.save(other.ownerId,{...other.request,ruleId:f.rule.id,requestId:randomUUID(),definition:{...other.request.definition,enabled:false}})
 assert.equal(rule.id,f.rule.id);assert.equal(rule.ownerId,other.ownerId)
 await assert.rejects(pool.query('insert into teloa_artifact_publication_rule_commands values($1,$2,$3,$4)',[f.ownerId,f.request.requestId,JSON.stringify({kind:'save',...f.request}),JSON.stringify(f.rule)]),{code:'23514',constraint:'teloa_artifact_publication_rule_purged'})
 assert.equal((await pool.query('select count(*)::int n from teloa_artifact_publication_rule_commands where owner_id=$1',[f.ownerId])).rows[0].n,0)
})

test('永久身份写入保护被停用时拒绝清除，恢复保护后沿原请求继续',async t=>{
 const f=await fixture(t);await f.archive();const plan=await f.prepare();await plan.start();await plan.recordsStep()
 await pool.query('alter table teloa_artifact_publication_rule_commands disable trigger teloa_publication_rule_storage_guard')
 try{await assert.rejects(f.execute(plan.request),{code:'teloa/dependency-unavailable'});await rulesPresent(f)}finally{await pool.query('alter table teloa_artifact_publication_rule_commands enable trigger teloa_publication_rule_storage_guard')}
 assert.equal((await f.execute(plan.request)).deletedCount,3)
})

test('重试回执的待办 ID 不冒充规则 ID，碰撞时仍保留外部规则历史',async t=>{
 const f=await fixture(t),external=await f.rules.save(f.ownerId,{...f.request,requestId:randomUUID(),ruleId:randomUUID(),definition:{...f.request.definition,source:{projectId:f.externalProject.id,scope:'general'}}})
 const requestId=randomUUID(),now=identity.now()
 // 历史回执为明确 SQL 夹具；这里刻意使外部待办 ID 与本团队规则 ID 相同，两类身份不是同一命名空间。
 await pool.query('insert into teloa_artifact_publication_rule_commands values($1,$2,$3,$4)',[f.ownerId,requestId,JSON.stringify({kind:'retry',requestId,jobId:f.rule.id,expectedAttempts:1}),JSON.stringify({id:f.rule.id,ruleId:external.id,ruleVersion:1,ruleName:external.name,source:{artifactId:randomUUID(),version:1},state:'pending',attempts:1,publicationId:null,error:null,createdAt:now,updatedAt:now})])
 await f.archive();const plan=await f.prepare();assert.equal(plan.rules.rows.length,3)
 await plan.start();await plan.recordsStep();await f.execute(plan.request)
 assert.equal((await pool.query('select count(*)::int n from teloa_artifact_publication_rule_commands where owner_id=$1 and request_id=$2',[f.ownerId,requestId])).rows[0].n,1)
 assert.deepEqual((await f.rules.list(f.ownerId,{})).map(r=>r.id),[external.id])
})
