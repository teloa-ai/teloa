import test,{before,after} from 'node:test'
import assert from 'node:assert/strict'
import {createHash,randomUUID} from 'node:crypto'
import {PostgreSqlContainer,type StartedPostgreSqlContainer} from '@testcontainers/postgresql'
import {Pool,stopTestContainer} from './postgres-test-lifecycle.ts'
import {useLocalContainerRuntime} from './testcontainers-env.ts'
import {initializeTeloaDatabase} from '../src/work/initialize-database.ts'
import {BusinessSpaceService} from '../src/work/business-spaces.ts'
import {TeamPurgeManifestStore,readTeamPurgeManifestBody,teamPurgeManifestCommand,type TeamPurgeManifestBody} from '../src/work/team-purge-manifests.ts'
import {TeamPurgeCommandService,type TeamPurgeCommandPorts} from '../src/work/team-purge-commands.ts'
import {WorkError} from '@teloa/contract'

let pool:Pool,container:StartedPostgreSqlContainer
before(async()=>{useLocalContainerRuntime();container=await new PostgreSqlContainer('postgres:17-alpine').start();pool=new Pool({connectionString:container.getConnectionUri()});await initializeTeloaDatabase(pool)},{timeout:120000})
after(async()=>{await pool?.end();await stopTestContainer(container)})
const canonical=(v:any):any=>Array.isArray(v)?v.map(canonical):v&&typeof v==='object'?Object.fromEntries(Object.entries(v).sort(([a],[b])=>a<b?-1:a>b?1:0).map(([k,x])=>[k,canonical(x)])):v
const nativeHash=(v:unknown)=>createHash('sha256').update(JSON.stringify(canonical(v))).digest('hex')
const hash=nativeHash
const seal={assertCurrent(){return undefined}}

/** 本组只验收清单仓和命令边界；归档身份是明确的数据库夹具，文件与引用核对不冒充生产扫描。 */
async function fixture(){
 const owner=randomUUID(),scope='manifest_team',actor={ownerId:owner,scopeIds:[scope]},archive=randomUUID(),identity={id:randomUUID,now:()=> '2030-05-01T00:00:00.000Z'}
 const space=await new BusinessSpaceService(pool,identity).ensurePersonal(owner)
 await pool.query("insert into teloa_business_scopes values($1,$2,$3,'固定清单','domain',$4)",[owner,space.id,scope,identity.now()])
 await pool.query("insert into teloa_team_work_gates values($1,$2,'archived',$3,$4,$5,$6,$6,'[]',false)",[owner,scope,randomUUID(),archive,'a'.repeat(64),identity.now()])
 const sessionId='owned_session',snapshotHash='b'.repeat(64),files=[{name:'session.v4.jsonl',bytes:300,sha256:'c'.repeat(64)}]
 const body:TeamPurgeManifestBody={schema:'teloa.team-purge-manifest/v1',ownerId:owner,requestId:randomUUID(),scope,archiveRequestId:archive,impactHash:'d'.repeat(64),
  database:{evidenceHash:'e'.repeat(64),blockedBy:[],rows:[
   {table:'teloa_roles',key:{owner_id:owner,id:randomUUID()},rowHash:'a'.repeat(64),action:'purge',referenceHash:'b'.repeat(64)},
   {table:'teloa_artifact_publications',key:{owner_id:owner,artifact_id:randomUUID()},rowHash:'a'.repeat(64),action:'retain',referenceHash:'b'.repeat(64)}]},
  native:{evidenceHash:'f'.repeat(64),blockedBy:[],sessions:[
   {sessionId,referenceHash:'a'.repeat(64),action:'purge',snapshot:{snapshotHash,manifestHash:nativeHash({sessionId,snapshotHash,files}),files}},
   {sessionId:'shared_session',referenceHash:'b'.repeat(64),action:'retain',snapshot:null}]},
  files:{evidenceHash:'a'.repeat(64),blockedBy:[],items:[
   {store:'native-image',id:'sha256:'+'c'.repeat(64),name:null,bytes:600,sha256:'c'.repeat(64),action:'retain',referenceHash:'e'.repeat(64)},
   {store:'native-file',id:'sha256:'+'9'.repeat(64),name:'one.txt',bytes:20,sha256:'9'.repeat(64),action:'purge',referenceHash:'e'.repeat(64)},
   {store:'native-file-object',id:'sha256:'+'9'.repeat(64),name:null,bytes:20,sha256:'9'.repeat(64),action:'retain',referenceHash:'e'.repeat(64)},
   {store:'artifact-snapshot',id:'f'.repeat(64),name:null,bytes:20,sha256:'a'.repeat(64),action:'purge',referenceHash:'b'.repeat(64)}]}}
 const store=new TeamPurgeManifestStore(pool,identity)
 let verified=0
 const ports:TeamPurgeCommandPorts={authorize:async()=>seal,verifyManifest:async(_db,a,r,m)=>{verified++;assert.equal(a.ownerId,owner);assert.deepEqual(teamPurgeManifestCommand(m),r);assert.deepEqual(m,await store.get(actor,{requestId:r.requestId,scope}));return seal}}
 return {owner,scope,actor,archive,identity,body,store,ports,verified:()=>verified,commands:new TeamPurgeCommandService(pool,identity,ports)}
}
const clone=(value:unknown):any=>structuredClone(value)

test('数据库、原生日志与受管文件的具体清单及保留引用持久化，重建后读回同一冻结事实',async()=>{
 const f=await fixture(),saved=await f.store.save(f.actor,f.body),fresh=new TeamPurgeManifestStore(pool,{now:()=> '2031-01-01T00:00:00.000Z'})
 assert.equal(saved.manifestHash,hash(saved.body));assert.ok(Object.isFrozen(saved)&&Object.isFrozen(saved.body.database.rows[0]!.key)&&Object.isFrozen(saved.body.native.sessions[0]))
 assert.deepEqual(await fresh.get(f.actor,{requestId:f.body.requestId,scope:f.scope}),saved)
 assert.deepEqual(await fresh.save(f.actor,f.body),saved)
 const reordered=clone(f.body);reordered.database.rows.reverse();reordered.native.sessions.reverse();reordered.files.items.reverse()
 assert.deepEqual(await fresh.save(f.actor,reordered),saved)
 assert.equal((await pool.query('select count(*)::int n from teloa_team_purge_manifests where owner_id=$1',[f.owner])).rows[0].n,1)
 const metadata=JSON.stringify(saved);assert.ok(!metadata.includes('contentBase64')&&!metadata.includes('password'))
 assert.equal(saved.body.files.items.find(row=>row.store==='native-image')?.action,'retain')
 assert.equal(saved.body.database.rows.find(row=>row.table==='teloa_artifact_publications')?.action,'retain')
})

test('命令核对读取实际持久清单，开始与响应丢失重放始终绑定同一份内容',async()=>{
 const f=await fixture(),manifest=await f.store.save(f.actor,f.body),request=teamPurgeManifestCommand(manifest)
 const reserved=await f.commands.reserve(f.actor,request);assert.equal(reserved.state,'reserved');assert.equal(f.verified(),1)
 const started=await f.commands.start(f.actor,request);assert.equal(started.state,'started');assert.equal(f.verified(),2)
 assert.deepEqual(await new TeamPurgeCommandService(pool,f.identity,f.ports).start(f.actor,request),started);assert.equal(f.verified(),2)
 assert.deepEqual(await f.store.save(f.actor,f.body),manifest)
 await assert.rejects(f.store.save(f.actor,{...f.body,requestId:randomUUID()}),(error:unknown)=>error instanceof WorkError&&error.details?.reason==='team-purge-started')
 assert.equal((await pool.query('select count(*)::int n from teloa_team_purge_manifests where owner_id=$1',[f.owner])).rows[0].n,1)
})

test('同一请求不允许更换文件、删除范围、共享处置或任一来源摘要',async()=>{
 const f=await fixture(),saved=await f.store.save(f.actor,f.body)
 for(const change of [(v:any)=>{v.files.items[0].action='purge'},(v:any)=>{v.database.rows[0].key.id=randomUUID()},(v:any)=>{v.native.sessions.pop()},(v:any)=>{v.files.evidenceHash='0'.repeat(64)},(v:any)=>{v.impactHash='0'.repeat(64)},(v:any)=>{v.archiveRequestId=randomUUID()}]){
  const edited=clone(f.body);change(edited);await assert.rejects(f.store.save(f.actor,edited),{code:'teloa/conflict'})
 }
 assert.deepEqual(await f.store.get(f.actor,{scope:f.scope,requestId:f.body.requestId}),saved)
})

test('本人和范围隔离，其他本人相同请求号独立保存，不能替他人绑定清单',async()=>{
 const f=await fixture(),other=await fixture(),one=await f.store.save(f.actor,f.body)
 assert.equal(await f.store.get(other.actor,{scope:f.scope,requestId:f.body.requestId}),undefined)
 await assert.rejects(f.store.save(other.actor,f.body),{code:'teloa/forbidden'})
 await assert.rejects(f.store.get({...f.actor,scopeIds:[]},{scope:f.scope,requestId:f.body.requestId}),{code:'teloa/forbidden'})
 await assert.rejects(f.store.get({...f.actor,scopeIds:['other']},{scope:'other',requestId:f.body.requestId}),{code:'teloa/conflict'})
 const two=await other.store.save(other.actor,{...other.body,requestId:f.body.requestId});assert.notEqual(one.manifestHash,two.manifestHash)
 await assert.rejects(other.commands.reserve(other.actor,teamPurgeManifestCommand(one)),{code:'teloa/version-conflict'})
})

test('初次保存必须匹配当前归档，原清单重放仍可读取，但不能借此准备新请求',async()=>{
 const f=await fixture()
 await assert.rejects(f.store.save(f.actor,{...f.body,archiveRequestId:randomUUID()}),{code:'teloa/version-conflict'})
 const saved=await f.store.save(f.actor,f.body)
 await pool.query("update teloa_team_work_gates set state='draining' where owner_id=$1",[f.owner])
 assert.deepEqual(await f.store.save(f.actor,f.body),saved)
 await assert.rejects(f.store.save(f.actor,{...f.body,requestId:randomUUID()}),{code:'teloa/version-conflict'})
 await assert.rejects(f.commands.reserve(f.actor,teamPurgeManifestCommand(saved)),{code:'teloa/version-conflict'})
})

for(const part of ['database','native','files'] as const)test(part+' 未完整核对时可以保存现场，但不能保留或开始清除命令',async()=>{
 const f=await fixture(),body=clone(f.body);body[part].blockedBy=['unknown-reference','not-scanned']
 const saved=await f.store.save(f.actor,body),request=teamPurgeManifestCommand(saved)
 await assert.rejects(f.commands.reserve(f.actor,request),(error:unknown)=>error instanceof WorkError&&error.details?.reason==='team-purge-manifest-incomplete')
 assert.equal(f.verified(),0);assert.equal(await f.commands.get(f.actor,request),undefined)
 await assert.rejects(f.store.save(f.actor,{...body,[part]:{...body[part],blockedBy:[]}}),{code:'teloa/conflict'})
 const corrected=await f.store.save(f.actor,{...f.body,requestId:randomUUID()});assert.equal((await f.commands.reserve(f.actor,teamPurgeManifestCommand(corrected))).state,'reserved')
})

test('仅有客户端摘要或拼错清单绑定不能通过，即使授权端口返回许可也不执行当前性核对',async()=>{
 const f=await fixture(),request={requestId:f.body.requestId,scope:f.scope,archiveRequestId:f.archive,impactHash:f.body.impactHash,manifestHash:'0'.repeat(64)}
 await assert.rejects(f.commands.reserve(f.actor,request),{code:'teloa/not-found'});assert.equal(f.verified(),0)
 const manifest=await f.store.save(f.actor,f.body),fixed=teamPurgeManifestCommand(manifest)
 await assert.rejects(f.commands.reserve(f.actor,{...fixed,manifestHash:'0'.repeat(64)}),{code:'teloa/conflict'})
 await assert.rejects(f.commands.reserve(f.actor,{...fixed,impactHash:'0'.repeat(64)}),{code:'teloa/conflict'});assert.equal(f.verified(),0)
 assert.equal((await pool.query('select count(*)::int n from teloa_team_purge_fences where owner_id=$1',[f.owner])).rows[0].n,0)
})

test('取消保留原清单，旧请求不能换内容复用，新请求需要自己保存完整清单',async()=>{
 const f=await fixture(),manifest=await f.store.save(f.actor,f.body),request=teamPurgeManifestCommand(manifest)
 await f.commands.reserve(f.actor,request);await f.commands.cancel(f.actor,request)
 assert.deepEqual(await f.store.save(f.actor,f.body),manifest)
 await assert.rejects(f.store.save(f.actor,{...f.body,impactHash:'0'.repeat(64)}),{code:'teloa/conflict'})
 const next={...request,requestId:randomUUID()};await assert.rejects(f.commands.reserve(f.actor,next),{code:'teloa/not-found'})
 const prepared=await f.store.save(f.actor,{...f.body,requestId:next.requestId});assert.equal((await f.commands.reserve(f.actor,teamPurgeManifestCommand(prepared))).state,'reserved')
})

test('双实例并发保存同一清单只产生一个回执，不同内容竞争同一请求只有一方成功',async()=>{
 const f=await fixture(),other=new TeamPurgeManifestStore(pool,{now:()=> '2030-05-02T00:00:00.000Z'})
 const [one,two]=await Promise.all([f.store.save(f.actor,f.body),other.save(f.actor,f.body)]);assert.deepEqual(one,two)
 const requestId=randomUUID(),a={...f.body,requestId},b={...a,impactHash:'0'.repeat(64)}
 const results=await Promise.allSettled([f.store.save(f.actor,a),other.save(f.actor,b)])
 assert.equal(results.filter(r=>r.status==='fulfilled').length,1);assert.equal(results.filter(r=>r.status==='rejected'&&r.reason.code==='teloa/conflict').length,1)
 assert.equal((await pool.query('select count(*)::int n from teloa_team_purge_manifests where owner_id=$1',[f.owner])).rows[0].n,2)
})

test('数据库禁止改写清单，命令外键不能指向缺失清单或拼接另一份摘要',async()=>{
 const f=await fixture(),manifest=await f.store.save(f.actor,f.body),r=teamPurgeManifestCommand(manifest)
 await assert.rejects(pool.query('update teloa_team_purge_manifests set body=body where owner_id=$1',[f.owner]),/immutable/)
 await assert.rejects(pool.query('delete from teloa_team_purge_manifests where owner_id=$1',[f.owner]),/immutable/)
 for(const requestId of [r.requestId,randomUUID()])await assert.rejects(pool.query('insert into teloa_team_purge_commands values($1,$2,$3,$4,$5,$6,$7,$8)',[f.owner,requestId,r.scope,r.archiveRequestId,r.impactHash,'0'.repeat(64),f.identity.now(),'0'.repeat(64)]),/foreign key/)
 assert.equal(await f.commands.get(f.actor,r),undefined)
})

test('存储行的内容、索引身份或回执摘要损坏时拒绝读取和开始，不从现状重建清单',async()=>{
 const f=await fixture(),saved=await f.store.save(f.actor,f.body),body=clone(saved.body);body.requestId=randomUUID()
 const goodHash=hash(body),badHash='0'.repeat(64)
 await pool.query('insert into teloa_team_purge_manifests values($1,$2,$3,$4,$5,$6,$7,$8,$9)',[f.owner,body.requestId,f.scope,f.archive,body.impactHash,goodHash,JSON.stringify(body),f.identity.now(),badHash])
 await assert.rejects(f.store.get(f.actor,{scope:f.scope,requestId:body.requestId}),{code:'teloa/storage-corrupt'})
 await assert.rejects(f.commands.reserve(f.actor,{...teamPurgeManifestCommand(saved),requestId:body.requestId,manifestHash:goodHash}),{code:'teloa/storage-corrupt'})
 assert.equal(f.verified(),0)
 const changedBody=clone(body);changedBody.requestId=randomUUID();changedBody.files.items[0].sha256='0'.repeat(64)
 await pool.query('insert into teloa_team_purge_manifests values($1,$2,$3,$4,$5,$6,$7,$8,$9)',[f.owner,changedBody.requestId,f.scope,f.archive,body.impactHash,goodHash,JSON.stringify(changedBody),f.identity.now(),hash({manifestHash:goodHash,preparedAt:f.identity.now()})])
 await assert.rejects(f.store.get(f.actor,{scope:f.scope,requestId:changedBody.requestId}),{code:'teloa/storage-corrupt'})
})

test('清单严格拒绝重复身份、泄漏正文的额外字段、路径冒充身份及错误原生文件摘要',async()=>{
 const f=await fixture()
 const changes=[(v:any)=>{v.schema='legacy'},(v:any)=>{v.scope='general'},(v:any)=>{v.content='secret'},(v:any)=>{v.database.rows[0].content='secret'},
  (v:any)=>{v.database.rows.push({...v.database.rows[0],action:'retain'})},(v:any)=>{v.native.sessions.push(v.native.sessions[0])},(v:any)=>{v.files.items.push({...v.files.items[0],action:'purge'})},
  (v:any)=>{v.native.sessions[0].snapshot.files[0].sha256='0'.repeat(64)},(v:any)=>{v.native.sessions[0].snapshot=null},(v:any)=>{v.native.sessions[0].snapshot.files[0].name='../session.v4.jsonl'},
  (v:any)=>{v.files.items[0].name='../shared.png'},(v:any)=>{v.files.items[0].id='/var/shared'},(v:any)=>{v.files.items[0].id='..'},(v:any)=>{v.files.items[0].bytes=-1},
  (v:any)=>{v.files.items[0].name='alias.png'},(v:any)=>{v.files.items[0].sha256='0'.repeat(64)},(v:any)=>{v.files.items[1].name=null},(v:any)=>{v.files.items[1].name='../one.txt'},
  (v:any)=>{v.files.items[0].store=['native-image']},
  (v:any)=>{v.database.blockedBy=['unknown']},(v:any)=>{v.files.blockedBy=['limit','limit']},(v:any)=>{v.database.rows[0].table='pg_authid'},(v:any)=>{v.database.rows[0].key={id:1.5}},
  (v:any)=>{v.database.rows=Array(10001).fill(v.database.rows[0])}]
 for(const change of changes){const bad=clone(f.body);change(bad);assert.throws(()=>readTeamPurgeManifestBody(bad),{code:'teloa/invalid-input'});await assert.rejects(f.store.save(f.actor,bad),{code:'teloa/invalid-input'})}
 assert.equal((await pool.query('select count(*)::int n from teloa_team_purge_manifests where owner_id=$1',[f.owner])).rows[0].n,0)
})

test('普通文件的别名与共享原件分开记录，图片和数据库快照不能靠显示名称重复列项',async()=>{
 const f=await fixture(),body=clone(f.body),alias=body.files.items.find((row:any)=>row.store==='native-file')
 body.files.items.push({...alias,name:'shared-name.txt',action:'retain'})
 const saved=await f.store.save(f.actor,body)
 assert.deepEqual(saved.body.files.items.filter(row=>row.store==='native-file').map(row=>[row.name,row.action]),[['one.txt','purge'],['shared-name.txt','retain']])
 assert.equal(saved.body.files.items.find(row=>row.store==='native-file-object')?.action,'retain')
 for(const store of ['native-image','artifact-snapshot']){
  const bad=clone(f.body);bad.files.items.push({...bad.files.items.find((row:any)=>row.store===store),name:'another-name'})
  assert.throws(()=>readTeamPurgeManifestBody(bad),{code:'teloa/invalid-input'})
 }
})
