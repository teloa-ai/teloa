import test,{before,after,type TestContext} from 'node:test'
import assert from 'node:assert/strict'
import {createHash,randomUUID} from 'node:crypto'
import {PostgreSqlContainer,type StartedPostgreSqlContainer} from '@testcontainers/postgresql'
import {SessionId} from '@deepseek-ai/dsh-session'
import type {SessionPersistence} from '@deepseek-ai/dsh-session-persistence'
import {Pool,stopTestContainer} from '../../backend/tests/postgres-test-lifecycle.ts'
import {useLocalContainerRuntime} from '../../backend/tests/testcontainers-env.ts'
import {initializeTeloaDatabase} from '../../backend/src/work/initialize-database.ts'
import {BusinessSpaceService} from '../../backend/src/work/business-spaces.ts'
import {readTeamPurgeNativePreparationSource} from '../../backend/src/work/team-purge-native-source.ts'
import {TeamPurgeManifestStore,teamPurgeManifestCommand,teamPurgeManifestEvidenceHash as hashEvidence,type TeamPurgeManifestBody} from '../../backend/src/work/team-purge-manifests.ts'
import {TeamPurgeCommandService} from '../../backend/src/work/team-purge-commands.ts'
import {ArtifactSnapshotStore} from '../../backend/src/work/artifact-snapshots.ts'
import {ArtifactService} from '../../backend/src/work/artifacts.ts'
import {ArtifactPublicationService} from '../../backend/src/work/artifact-publications.ts'
import {prepareTeamPurgeArtifactSnapshots} from '../../backend/src/work/team-purge-artifact-snapshots.ts'
import {prepareTeamPurgeArtifactRecords} from '../../backend/src/work/team-purge-artifact-preparation.ts'
import {WorkError} from '@teloa/contract'
import {prepareTeamPurgeNativeManifest,type TeamPurgeNativeRead,type TeamPurgeNativePreparationPorts} from '../src/team-purge-native-preparation.ts'
import {nativeInventoryStore} from './fixtures/native-inventory-store.ts'

let pool:Pool,container:StartedPostgreSqlContainer
before(async()=>{useLocalContainerRuntime();container=await new PostgreSqlContainer('postgres:17-alpine').start();pool=new Pool({connectionString:container.getConnectionUri()});await initializeTeloaDatabase(pool)},{timeout:120000})
after(async()=>{await pool?.end();await stopTestContainer(container)})
const seal=Object.freeze({assertCurrent(){return undefined}})

/** 原归档是明确夹具；关系 SQL、JSONL 快照和清单仓均为真实实现，不冒充完整清除工作流。 */
async function fixture(){
 const ownerId=randomUUID(),scope='prepare_team',archiveRequestId=randomUUID(),actor={ownerId,scopeIds:[scope]},identity={id:randomUUID,now:()=> '2030-05-01T00:00:00.000Z'}
 const space=await new BusinessSpaceService(pool,identity).ensurePersonal(ownerId)
 await pool.query("insert into teloa_business_scopes values($1,$2,$3,'原生清单','domain',$4)",[ownerId,space.id,scope,identity.now()])
 await pool.query("insert into teloa_team_work_gates values($1,$2,'archived',$3,$4,$5,$6,$6,'[]',false)",[ownerId,scope,randomUUID(),archiveRequestId,'a'.repeat(64),identity.now()])
 const context={ownerId,scope,archiveRequestId},request={scope,archiveRequestId}
 const bind=async(sessionId:string,scopeId=scope,owner=ownerId)=>{await pool.query('insert into teloa_conversation_work_contexts(owner_id,session_id,scope_id,role_id,version,locked) values($1,$2,$3,null,1,false)',[owner,sessionId,scopeId])}
 return {ownerId,scope,archiveRequestId,actor,identity,context,request,bind,source:()=>readTeamPurgeNativePreparationSource(pool,actor,request)}
}
async function native(t:TestContext,f:Awaited<ReturnType<typeof fixture>>){
 const n=await nativeInventoryStore(t),store=n.store as SessionPersistence&{inspectPurgeSnapshot:(id:SessionId,options:{signal:AbortSignal})=>Promise<TeamPurgeNativeRead>},read:string[]=[],batches:string[][]=[]
 const ports:TeamPurgeNativePreparationPorts={source:f.source,list:signal=>store.list({signal}),attached:()=>[],retained:async()=>[],
  inspect:async(id,signal)=>{read.push(id);return store.inspectPurgeSnapshot(SessionId(id),{signal})},
  // 这组只使用冷会话；真实 AgentLoop 的批量关闭在 native-session-quiescence.test.ts 验收。
  quiesce:async(ids,lease,operation,signal)=>{batches.push([...ids]);lease.assertCurrent();return operation({sessionIds:ids,signal,assertCurrent:lease.assertCurrent})}}
 return {...n,store,read,batches,ports,prepare:(overrides:Partial<TeamPurgeNativePreparationPorts>={})=>prepareTeamPurgeNativeManifest(f.context,{...ports,...overrides},seal,new AbortController().signal)}
}

test('实际 PostgreSQL 关系驱动原生固定清单并持久化；其他部分未扫描时仍禁止执行',async t=>{
 const f=await fixture(),n=await native(t,f),root=await n.seed('root'),shared=await n.seed('shared')
 await n.seed('child',{origin:'subagent',parentSession:root.id});await n.seed('foreign-child',{origin:'subagent',parentSession:shared.id});await n.seed('unrelated')
 await f.bind('root');await f.bind('shared');await f.bind('foreign-child','general');await f.bind('unrelated','other_team');await f.bind('another-owner','general',randomUUID())
 const source=await f.source();assert.deepEqual(source.references?.map(row=>[row.sessionId,row.scopes]),[['foreign-child',['general']],['root',[f.scope]],['shared',[f.scope]],['unrelated',['other_team']]])
 assert.ok(Object.isFrozen(source)&&Object.isFrozen(source.references?.[0]?.scopes))
 const prepared=await n.prepare();assert.deepEqual(prepared.blockedBy,[]);assert.deepEqual(n.read,['child','root']);assert.deepEqual(n.batches,[['child','root']])
 assert.deepEqual(prepared.sessions.map(row=>[row.sessionId,row.action]),[['child','purge'],['foreign-child','retain'],['root','purge'],['shared','retain']])
 const snapshots=new ArtifactSnapshotStore(pool),bytes=Buffer.from('不可泄漏的捕获文件'),hash=createHash('sha256').update(bytes).digest('hex')
 const capture=(sessionId:string)=>snapshots.save(f.ownerId,{schema:'teloa.file-snapshot/v1',sessionId,id:hash,path:'capture.txt',sha256:hash,bytes:bytes.length,capturedAt:f.identity.now(),contentBase64:bytes.toString('base64')})
 const publishedFile=await capture('root'),ownedFile=await capture('child'),sharedFile=await capture('shared'),unrelatedFile=await capture('unrelated')
 const artifacts=new ArtifactService(pool,f.identity,async(_owner,source)=>({source,sessionIds:['root']})),publications=new ArtifactPublicationService(pool,f.identity)
 const original=await artifacts.create(f.ownerId,{requestId:randomUUID(),source:{kind:'session',id:'root',scope:f.scope,version:'fixed',title:'原会话'},content:{title:'捕获结果',sections:[],snapshotIds:[publishedFile],note:'独立发布'}})
 const preview=await publications.preview(f.ownerId,{artifactId:original.artifactId,version:1}),copy=await publications.publish(f.ownerId,{requestId:randomUUID(),source:preview.source,contentHash:preview.contentHash,target:{kind:'team',scope:'general'}})
 const records=await prepareTeamPurgeArtifactRecords(pool,f.actor,{...f.request,native:prepared},seal,new AbortController().signal)
 assert.deepEqual(records.artifactIds,[original.artifactId]);assert.deepEqual(records.blockedBy,[]);assert.deepEqual(records.dependencies,[])
 const files=await prepareTeamPurgeArtifactSnapshots(pool,f.actor,{...f.request,artifactIds:records.artifactIds,native:prepared},seal,new AbortController().signal)
 assert.deepEqual(files.blockedBy,[]);assert.deepEqual(new Map(files.items.map(row=>[row.id,row.action])),new Map([[ownedFile,'purge'],[publishedFile,'retain']]))
 assert.equal(prepared.sessions.find(row=>row.sessionId==='root')?.action,'purge','独立副本不认领原会话，却仍持有捕获文件')
 assert.equal((await artifacts.list(f.ownerId,{artifactId:copy.artifactId}))[0]?.content.snapshotIds[0],publishedFile)
 for(const id of [ownedFile,publishedFile,sharedFile,unrelatedFile])assert.equal((await snapshots.read(f.ownerId,id)).sha256,hash)
 const body:TeamPurgeManifestBody={schema:'teloa.team-purge-manifest/v1',...f.context,requestId:randomUUID(),impactHash:'b'.repeat(64),native:prepared,
  database:{evidenceHash:hashEvidence([records.evidenceHash,files.evidenceHash]),blockedBy:['not-scanned'],rows:[...records.rows,...files.rows]},files:{evidenceHash:files.evidenceHash,blockedBy:['not-scanned'],items:files.items}}
 const saved=await new TeamPurgeManifestStore(pool,f.identity).save(f.actor,body)
 assert.deepEqual((await new TeamPurgeManifestStore(pool,f.identity).get(f.actor,{scope:f.scope,requestId:body.requestId}))?.body.native,prepared)
 const commands=new TeamPurgeCommandService(pool,f.identity,{authorize:async()=>seal,verifyManifest:async()=>assert.fail('不完整清单不能进入执行核验')})
 await assert.rejects(commands.reserve(f.actor,teamPurgeManifestCommand(saved)),(error:unknown)=>error instanceof WorkError&&error.details?.reason==='team-purge-manifest-incomplete')
 assert.equal((await pool.query('select count(*)::int n from teloa_team_purge_commands where owner_id=$1',[f.ownerId])).rows[0].n,0)
 assert.equal((await n.store.list()).length,5);assert.ok(!JSON.stringify(saved).includes('不可泄漏'))
 assert.deepEqual(await f.source(),source,'准备前后均不修改平台关系')
})

test('读取来源必须具有本人团队范围并匹配当前原归档；失败后归还只读事务连接',async()=>{
 const f=await fixture();await f.bind('owned')
 const mutableActor={...f.actor},pending=readTeamPurgeNativePreparationSource(pool,mutableActor,f.request);mutableActor.ownerId=randomUUID()
 assert.equal((await pending).ownerId,f.ownerId,'进入异步查询前固定本人身份')
 for(const actor of [{...f.actor,scopeIds:[]},{...f.actor,ownerId:''}])await assert.rejects(readTeamPurgeNativePreparationSource(pool,actor,f.request),{code:'teloa/forbidden'})
 await assert.rejects(readTeamPurgeNativePreparationSource(pool,{...f.actor,ownerId:randomUUID()},f.request),{code:'teloa/version-conflict'})
 for(const request of [{...f.request,archiveRequestId:randomUUID()},{...f.request,archiveRequestId:undefined},{...f.request,extra:true}])await assert.rejects(readTeamPurgeNativePreparationSource(pool,f.actor,request))
 await pool.query("update teloa_team_work_gates set state='draining' where owner_id=$1",[f.ownerId]);await assert.rejects(f.source(),{code:'teloa/version-conflict'})
 await pool.query("update teloa_team_work_gates set state='archived' where owner_id=$1",[f.ownerId]);assert.equal((await f.source()).references?.[0]?.sessionId,'owned')
 await pool.query('delete from teloa_team_work_gates where owner_id=$1',[f.ownerId]);await assert.rejects(f.source(),{code:'teloa/version-conflict'})
 assert.equal(pool.totalCount,pool.idleCount)
})

test('已有保留或已开始命令时禁止新准备，开始前取消后才允许重新观察',async()=>{
 const f=await fixture(),store=new TeamPurgeManifestStore(pool,f.identity)
 // 仅用于建立命令边界的明确空清单夹具；不宣称完成数据库或文件盘点。
 const saved=await store.save(f.actor,{schema:'teloa.team-purge-manifest/v1',...f.context,requestId:randomUUID(),impactHash:'b'.repeat(64),
  database:{evidenceHash:'c'.repeat(64),blockedBy:[],rows:[]},native:{evidenceHash:'d'.repeat(64),blockedBy:[],sessions:[]},files:{evidenceHash:'e'.repeat(64),blockedBy:[],items:[]}})
 const commands=new TeamPurgeCommandService(pool,f.identity,{authorize:async()=>seal,verifyManifest:async()=>seal}),request=teamPurgeManifestCommand(saved)
 const prepare=()=>prepareTeamPurgeNativeManifest(f.context,{source:f.source,list:async()=>assert.fail('已有清除命令不得扫描'),attached:()=>assert.fail(),retained:async()=>assert.fail()},seal,new AbortController().signal)
 await commands.reserve(f.actor,request)
 await assert.rejects(prepare(),(error:unknown)=>error instanceof WorkError&&error.details?.reason==='team-purge-reserved')
 await commands.cancel(f.actor,request);assert.deepEqual((await f.source()).references,[])
 const next=await store.save(f.actor,{...saved.body,requestId:randomUUID()}),nextRequest=teamPurgeManifestCommand(next)
 await commands.reserve(f.actor,nextRequest);await commands.start(f.actor,nextRequest)
 await assert.rejects(prepare(),(error:unknown)=>error instanceof WorkError&&error.details?.reason==='team-purge-started')
})

test('平台引用在关闭批次建立时变动，真实 SQL 重新检查后拒绝正文读取',async t=>{
 const f=await fixture(),n=await native(t,f),root=await n.seed('root');await n.seed('child',{origin:'subagent',parentSession:root.id});await f.bind(root.id)
 const result=await n.prepare({quiesce:async(ids,lease,operation,signal)=>{await f.bind('child','general');return n.ports.quiesce!(ids,lease,operation,signal)}})
 assert.deepEqual(result.blockedBy,['source-changed']);assert.deepEqual(n.batches,[['child','root']]);assert.deepEqual(n.read,[]);assert.ok(result.sessions.every(row=>row.action==='retain'))
})

test('快照读取中引用版本变化或团队恢复，旧证据不能作为完整结果返回',async t=>{
 const f=await fixture(),n=await native(t,f);await n.seed('owned');await f.bind('owned')
 const original=await f.source()
 const result=await n.prepare({inspect:async(id,signal)=>{const snapshot=await n.ports.inspect!(id,signal);await pool.query('update teloa_conversation_work_contexts set version=version+1 where owner_id=$1',[f.ownerId]);return snapshot}})
 assert.deepEqual(result.blockedBy,['source-changed']);assert.ok(result.sessions.every(row=>row.action==='retain'));assert.notEqual((await f.source()).references?.[0]?.referenceHash,original.references?.[0]?.referenceHash)
 await assert.rejects(n.prepare({inspect:async(id,signal)=>{const snapshot=await n.ports.inspect!(id,signal);await pool.query('delete from teloa_team_work_gates where owner_id=$1',[f.ownerId]);return snapshot}}),{code:'teloa/version-conflict'})
 assert.equal((await pool.query('select count(*)::int n from teloa_team_purge_manifests where owner_id=$1',[f.ownerId])).rows[0].n,0)
})

test('超过上限时不把被截断的归属当作完整结果，也不关闭或读取任何会话',async()=>{
 const f=await fixture()
 await pool.query("insert into teloa_conversation_work_contexts(owner_id,session_id,scope_id,role_id,version,locked) select $1,'session-'||n,$2,null,1,false from generate_series(1,10001) n",[f.ownerId,f.scope])
 assert.equal((await f.source()).references,null)
 const result=await prepareTeamPurgeNativeManifest(f.context,{source:f.source,list:async()=>assert.fail('上限命中无需扫描目录'),attached:()=>assert.fail(),retained:async()=>assert.fail()},seal,new AbortController().signal)
 assert.deepEqual(result.blockedBy,['limit']);assert.deepEqual(result.sessions,[])
})
