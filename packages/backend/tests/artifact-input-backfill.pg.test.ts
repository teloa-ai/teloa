import test,{before,after} from 'node:test'
import assert from 'node:assert/strict'
import {randomUUID} from 'node:crypto'
import {identity} from './role-work-test-fixture.ts'
import {setupDerivedResourceTest,derivedResourceFixture} from './derived-resource-test-fixture.ts'
import {initializeArtifactProvenance,readArtifactProvenance} from '../src/work/artifact-provenance.ts'
import {ArtifactPublicationService} from '../src/work/artifact-publications.ts'
import {initializeTeloaDatabase} from '../src/work/initialize-database.ts'

let environment:Awaited<ReturnType<typeof setupDerivedResourceTest>>
before(async()=>{environment=await setupDerivedResourceTest()},{timeout:180000})
after(async()=>{await environment?.close()})
type Fixture=Awaited<ReturnType<typeof derivedResourceFixture>>
const fixture=(t:{after:(cb:()=>unknown)=>void})=>derivedResourceFixture(environment,t)
// 真实服务先产生版本、输入和发布回执；仅移除旧实现没有的元数据，构造升级前存储。
async function legacyFrozen(f:Fixture,artifactId:string){
 await f.pool.query('alter table teloa_artifact_source_snapshots disable trigger teloa_artifact_source_snapshots_immutable; alter table teloa_artifact_input_backfills disable trigger teloa_artifact_input_backfills_immutable')
 try{
  await f.pool.query("update teloa_artifact_source_snapshots set provenance=provenance-'resources' where owner_id=$1 and artifact_id=$2",[f.owner,artifactId])
  await f.pool.query('delete from teloa_artifact_input_backfills where owner_id=$1 and artifact_id=$2',[f.owner,artifactId])
 }finally{await f.pool.query('alter table teloa_artifact_source_snapshots enable trigger teloa_artifact_source_snapshots_immutable; alter table teloa_artifact_input_backfills enable trigger teloa_artifact_input_backfills_immutable')}
 return (await f.pool.query('select * from teloa_artifact_source_snapshots where owner_id=$1 and artifact_id=$2 order by number',[f.owner,artifactId])).rows
}
test('冻结旧成果按原保存时间追加实际资料依据，普通副本和冷会话消费遵守撤回，重复初始化不改历史',async t=>{
 const f=await fixture(t);await f.read();const artifact=await f.save(),base=await legacyFrozen(f,artifact.artifactId)
 // 保存之后的真实输入不得追溯加入旧版本。
 await f.resources.resolve(f.human,{sessionId:f.sessionId,scopeIds:['general']},{messageId:randomUUID(),references:[{id:f.original.id,version:1}]})
 await assert.rejects(f.consume(f.session(),artifact.artifactId),{code:'teloa/source-unavailable'})
 await initializeArtifactProvenance(f.pool)
 const ref={artifactId:artifact.artifactId,version:1},sources=await readArtifactProvenance(f.pool,f.owner,ref)
 assert.deepEqual(sources.resources?.map(item=>item.id),[f.copy.document.resource.id])
 const backfill=(await f.pool.query('select * from teloa_artifact_input_backfills where owner_id=$1 and artifact_id=$2',[f.owner,artifact.artifactId])).rows
 assert.equal(backfill[0].origin,'historical');assert.notEqual(backfill[0].provenance,null)
 const next=f.session();await f.consume(next,artifact.artifactId)
 const copy=await f.save(next,'旧成果的普通复制')
 await initializeTeloaDatabase(f.pool)
 assert.deepEqual((await f.pool.query('select * from teloa_artifact_source_snapshots where owner_id=$1 and artifact_id=$2 order by number',[f.owner,artifact.artifactId])).rows,base)
 assert.deepEqual((await f.pool.query('select * from teloa_artifact_input_backfills where owner_id=$1 and artifact_id=$2',[f.owner,artifact.artifactId])).rows,backfill)
 assert.deepEqual((await f.artifacts.list(f.owner,{artifactId:artifact.artifactId}))[0],artifact)
 await f.resources.withdraw(f.human,{resourceId:f.copy.document.resource.id,expectedVersion:1})
 await assert.rejects(f.consume(f.session(),artifact.artifactId),{code:'teloa/source-unavailable'})
 await assert.rejects(f.consume(next),{code:'teloa/source-unavailable'},'没有标记的旧输入仍经过固定成果复核')
 await assert.rejects(f.consume(f.session(),copy.artifactId),{code:'teloa/source-unavailable'})
 assert.deepEqual((await f.artifacts.list(f.owner,{artifactId:artifact.artifactId}))[0],artifact)
 await assert.rejects(f.pool.query('delete from teloa_artifact_input_backfills where owner_id=$1',[f.owner]),/immutable/)
})
test('旧空来源不能伪装成已核验的零输入；保留本人历史且不阻断其他成果迁移',async t=>{
 const f=await fixture(t),unknown=await f.save(),base=await legacyFrozen(f,unknown.artifactId)
 await f.read();const known=await f.save();await legacyFrozen(f,known.artifactId)
 const empty=await f.save(f.session(false),'当前明确未读资料的成果')
 await initializeArtifactProvenance(f.pool);await initializeArtifactProvenance(f.pool)
 assert.equal((await f.pool.query('select provenance from teloa_artifact_input_backfills where owner_id=$1 and artifact_id=$2',[f.owner,unknown.artifactId])).rows[0].provenance,null)
 await assert.rejects(f.consume(f.session(),unknown.artifactId),{code:'teloa/source-unavailable'})
 await f.consume(f.session(),known.artifactId);await f.consume(f.session(),empty.artifactId)
 assert.deepEqual((await f.artifacts.list(f.owner,{artifactId:unknown.artifactId}))[0],unknown)
 assert.deepEqual((await f.pool.query('select * from teloa_artifact_source_snapshots where owner_id=$1 and artifact_id=$2 order by number',[f.owner,unknown.artifactId])).rows,base)
 assert.equal((await f.pool.query("select count(*)::integer total from teloa_artifact_versions where owner_id=$1 and source->>'kind'='publication'",[f.owner])).rows[0].total,0)
})
test('旧发布版本及其普通副本保持独立目标，迁移不重新连接原资料也不产生新发布',async t=>{
 const f=await fixture(t);await f.read();const original=await f.save(),publications=new ArtifactPublicationService(f.pool,identity)
 const preview=await publications.preview(f.owner,{artifactId:original.artifactId,version:1}),published=await publications.publish(f.owner,{requestId:randomUUID(),source:preview.source,contentHash:preview.contentHash,target:{kind:'team',scope:'general'}})
 const session=f.session();await f.consume(session,published.artifactId)
 const copied=await f.save(session,'已发布版本的普通副本'),base=await legacyFrozen(f,copied.artifactId)
 await initializeArtifactProvenance(f.pool)
 const sources=await readArtifactProvenance(f.pool,f.owner,{artifactId:copied.artifactId,version:1})
 assert.deepEqual(sources.parents,[{artifactId:published.artifactId,version:1}]);assert.equal(sources.resources,undefined)
 await f.resources.withdraw(f.human,{resourceId:f.copy.document.resource.id,expectedVersion:1})
 await f.consume(f.session(),published.artifactId);await f.consume(f.session(),copied.artifactId)
 assert.deepEqual((await f.pool.query('select * from teloa_artifact_source_snapshots where owner_id=$1 and artifact_id=$2 order by number',[f.owner,copied.artifactId])).rows,base)
 assert.equal((await f.pool.query("select count(*)::integer total from teloa_artifact_versions where owner_id=$1 and source->>'kind'='publication'",[f.owner])).rows[0].total,1)
 const fixed=(await f.artifacts.list(f.owner,{artifactId:published.artifactId}))[0]!
 await f.artifacts.withdraw(f.owner,{requestId:randomUUID(),artifactId:published.artifactId,expectedVersion:1,source:fixed.source})
 await assert.rejects(f.consume(f.session(),copied.artifactId),{code:'teloa/source-unavailable'})
})
test('旧经验输入已失去固定知识依据时单独标为不可用，全库初始化继续且不改原账本',async t=>{
 const f=await fixture(t),memory=await f.memories.createForRun({ownerId:f.owner,kind:'agent',roleId:f.role.id},{requestId:randomUUID(),roleId:f.role.id,expectedRoleVersion:f.role.version,title:'显式知识依据',markdown:'核对退款窗口',source:{kind:'knowledge',id:f.copy.document.knowledgeId,version:f.copy.document.bodyVersion},visibility:{kind:'role',scopeIds:['general']}},{runId:f.run.id,sessionId:f.sessionId})
 const confirmed=await f.memories.confirm(f.human,{requestId:randomUUID(),memoryId:memory.id,expectedStateVersion:memory.stateVersion}),session=f.session()
 await f.consume(session,undefined,confirmed)
 const artifact=await f.save(session);await legacyFrozen(f,artifact.artifactId)
 await f.pool.query('alter table teloa_role_memory_input_sources disable trigger teloa_role_memory_inputs_immutable; alter table teloa_role_memory_knowledge_sources disable trigger teloa_role_memory_knowledge_sources_immutable')
 try{
  await f.pool.query("update teloa_role_memory_input_sources set provenance=provenance-'resources' where owner_id=$1",[f.owner])
  await f.pool.query('delete from teloa_role_memory_knowledge_sources where owner_id=$1',[f.owner])
  await f.pool.query("update teloa_role_memories set source_snapshot=jsonb_set(source_snapshot,'{source,version}','999'),request_spec=jsonb_set(request_spec,'{source,version}','999') where owner_id=$1 and id=$2",[f.owner,memory.id])
 }finally{await f.pool.query('alter table teloa_role_memory_input_sources enable trigger teloa_role_memory_inputs_immutable; alter table teloa_role_memory_knowledge_sources enable trigger teloa_role_memory_knowledge_sources_immutable')}
 const inputs=(await f.pool.query('select * from teloa_role_memory_input_sources where owner_id=$1',[f.owner])).rows
 await initializeTeloaDatabase(f.pool);await initializeTeloaDatabase(f.pool)
 assert.equal((await f.pool.query('select provenance from teloa_artifact_input_backfills where owner_id=$1 and artifact_id=$2',[f.owner,artifact.artifactId])).rows[0].provenance,null)
 await assert.rejects(f.consume(f.session(),artifact.artifactId),{code:'teloa/source-unavailable'})
 assert.deepEqual((await f.pool.query('select * from teloa_role_memory_input_sources where owner_id=$1',[f.owner])).rows,inputs)
 assert.deepEqual((await f.artifacts.list(f.owner,{artifactId:artifact.artifactId}))[0],artifact)
})
test('当前已登记的来源快照丢失时停止引用，不退回旧版本回溯而掩盖存储损坏',async t=>{
 const f=await fixture(t);await f.read();const artifact=await f.save()
 await f.pool.query('alter table teloa_artifact_source_snapshots disable trigger teloa_artifact_source_snapshots_immutable')
 try{await f.pool.query('delete from teloa_artifact_source_snapshots where owner_id=$1 and artifact_id=$2',[f.owner,artifact.artifactId])}finally{await f.pool.query('alter table teloa_artifact_source_snapshots enable trigger teloa_artifact_source_snapshots_immutable')}
 await initializeArtifactProvenance(f.pool)
 await assert.rejects(f.consume(f.session(),artifact.artifactId),{code:'teloa/storage-corrupt'})
 assert.deepEqual((await f.artifacts.list(f.owner,{artifactId:artifact.artifactId}))[0],artifact)
})
