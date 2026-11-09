import test,{before,after} from 'node:test'
import assert from 'node:assert/strict'
import {randomUUID} from 'node:crypto'
import {identity} from './role-work-test-fixture.ts'
import {setupDerivedResourceTest,derivedResourceFixture} from './derived-resource-test-fixture.ts'
import {RoleMemoryService} from '../src/work/role-memory.ts'
import {initializeRoleMemorySources,readRoleMemorySources} from '../src/work/role-memory-sources.ts'
import {readArtifactProvenance} from '../src/work/artifact-provenance.ts'
import {ArtifactPublicationService} from '../src/work/artifact-publications.ts'
import {previewEmployeeKnowledgeImportResetInTransaction,confirmEmployeeKnowledgeImportResetInTransaction} from '../src/capabilities/employee-knowledge.ts'
import {assertDerivedResourceSources,readDerivedResourceInputs} from '../src/work/derived-resource-sources.ts'
import {BusinessRecordSourceService} from '../src/work/business-record-provenance.ts'
import {captureRoleMemoryKnowledgeSource} from '../src/work/role-memory-knowledge-sources.ts'

let environment:Awaited<ReturnType<typeof setupDerivedResourceTest>>
before(async()=>{environment=await setupDerivedResourceTest()},{timeout:180000})
after(async()=>{await environment?.close()})
type Fixture=Awaited<ReturnType<typeof derivedResourceFixture>>
const fixture=(t:{after:(cb:()=>unknown)=>void})=>derivedResourceFixture(environment,t)
const source=(f:Fixture)=>({kind:'knowledge' as const,id:f.copy.document.knowledgeId!,version:f.copy.document.bodyVersion})
const propose=(f:Fixture,title='显式知识经验',basis=source(f))=>f.memories.createForRun({ownerId:f.owner,kind:'agent',roleId:f.role.id},{requestId:randomUUID(),roleId:f.role.id,expectedRoleVersion:f.role.version,title,markdown:'核对原订单与七天退款窗口。',source:basis,visibility:{kind:'role',scopeIds:['general']}},{runId:f.run.id,sessionId:f.sessionId})
const confirm=(f:Fixture,memory:Awaited<ReturnType<typeof propose>>)=>f.memories.confirm(f.human,{requestId:randomUUID(),memoryId:memory.id,expectedStateVersion:memory.stateVersion})

test('显式知识依据独立冻结，普通更新保留原Run、经验和历史，后续工作按当前实际采用检查',async t=>{
 const f=await fixture(t),memory=await confirm(f,await propose(f)),next=f.session()
 assert.deepEqual(await readDerivedResourceInputs(f.pool,f.owner,[f.sessionId]),[],'显式引用本身不伪造正文读取回执')
 const refs=(await readRoleMemorySources(f.pool,f.owner,memory.id)).resources!
 assert.equal(refs.length,1);assert.equal(refs[0]!.kind,'knowledge');assert.equal(refs[0]!.id,source(f).id);assert.equal(refs[0]!.sourceVersion,f.copy.document.contentHash)
 await f.consume(next,undefined,memory)
 const artifact=await f.save(next)
 assert.deepEqual((await readArtifactProvenance(f.pool,f.owner,{artifactId:artifact.artifactId,version:1})).resources,refs)
 const records=new BusinessRecordSourceService(f.pool,identity.now),db=await f.pool.connect()
 try{await db.query('begin');assert.deepEqual((await records.capture(db,{ownerId:f.owner,scopeIds:['general'],sessionId:next},'general',next)).resources,refs);await db.query('commit')}finally{db.release()}
 const updated=await f.employee.revise(f.human,{requestId:randomUUID(),roleId:f.role.id,resourceId:f.original.id,expectedBodyVersion:f.copy.document.bodyVersion,expectedContentHash:f.copy.document.contentHash,markdown:'# 新规则\n退款窗口为 3 天。'})
 assert.equal((await f.memories.list(f.human,{roleId:f.role.id}))[0]!.sourceAvailable,true,'普通头版本更新不等于知识撤回')
 await f.consume(f.sessionId,artifact.artifactId,memory)
 assert.deepEqual(await f.memories.confirmedForRun(f.pool,f.owner,{scope:'general',sessionId:f.session()},f.role),[])
 await assert.rejects(f.consume(f.session(),artifact.artifactId),{code:'teloa/forbidden'})
 await assert.rejects(f.consume(f.session(false),artifact.artifactId),{code:'teloa/source-unavailable'})
 const continued=await propose(f,'旧版本续办');assert.equal(continued.sourceAvailable,true)
 await assert.rejects(propose(f,'不能换用新版',{kind:'knowledge',id:updated.document.knowledgeId!,version:updated.document.bodyVersion}),{code:'teloa/forbidden'},'原Run不能以相同知识编号换取新版正文')
 const listed=await f.memories.list(f.human,{roleId:f.role.id});assert.equal(listed.length,2,'失败候选及其来源整次回滚')
 assert.equal((await f.memories.readVersion(f.human,{roleId:f.role.id,memoryId:memory.id,version:1})).content.markdown,memory.content.markdown)
})
test('显式知识归档保留原Run，当前授权撤回阻止旧经验；明确发布副本独立保留',async t=>{
 const f=await fixture(t),memory=await confirm(f,await propose(f)),next=f.session()
 await f.consume(next,undefined,memory);const artifact=await f.save(next),publications=new ArtifactPublicationService(f.pool,identity)
 const preview=await publications.preview(f.owner,{artifactId:artifact.artifactId,version:1}),published=await publications.publish(f.owner,{requestId:randomUUID(),source:preview.source,contentHash:preview.contentHash,target:{kind:'team',scope:'general'}})
 const scope={roleIds:[f.role.id],originResourceIds:[f.original.id]},reset=await previewEmployeeKnowledgeImportResetInTransaction(f.pool,f.owner,scope),db=await f.pool.connect()
 try{await db.query('begin');await confirmEmployeeKnowledgeImportResetInTransaction(db,f.owner,{...scope,expectedDigest:reset.digest,resetId:randomUUID(),now:identity.now()});await db.query('commit')}finally{db.release()}
 await f.consume(f.sessionId,artifact.artifactId,memory)
 await assert.rejects(f.consume(f.session(false),artifact.artifactId),{code:'teloa/source-unavailable'})
 await f.resources.withdraw(f.human,{resourceId:f.copy.document.resource.id,expectedVersion:1})
 await assert.rejects(f.consume(f.sessionId,artifact.artifactId))
 await assert.rejects(f.consume(next),{code:'teloa/forbidden'},'已读记忆的无标记重放仍按当前授权复核')
 await f.consume(f.session(),published.artifactId)
 const fixed=(await f.artifacts.list(f.owner,{artifactId:published.artifactId}))[0]!
 await f.artifacts.withdraw(f.owner,{requestId:randomUUID(),artifactId:published.artifactId,expectedVersion:1,source:fixed.source})
 await assert.rejects(f.consume(f.session(),published.artifactId),{code:'teloa/source-unavailable'})
})
test('未绑定的同内容知识、收窄资料集合和伪造能力不能获得原知识授权',async t=>{
 const f=await fixture(t),memory=await confirm(f,await propose(f)),refs=(await readRoleMemorySources(f.pool,f.owner,memory.id)).resources!
 const other=await f.knowledge.createPaste(f.human,{requestId:randomUUID(),title:'相同正文的新资料',markdown:f.copy.document.markdown,category:'sop',topics:[],scopeIds:['general']})
 assert.equal(other.version.contentHash,f.copy.document.contentHash)
 await assert.rejects(propose(f,'未绑定的独立知识',{kind:'knowledge',id:other.item.id,version:1}),{code:'teloa/forbidden'})
 assert.deepEqual(await f.memories.confirmedForRun(f.pool,f.owner,{scope:'general',sessionId:f.session(),knowledgeIds:[]},f.role),[])
 await f.employee.revise(f.human,{requestId:randomUUID(),roleId:f.role.id,resourceId:f.original.id,expectedBodyVersion:f.copy.document.bodyVersion,expectedContentHash:f.copy.document.contentHash,markdown:'新采用正文'})
 await assert.rejects(assertDerivedResourceSources(f.pool,f.owner,refs,{scope:'general',ids:[f.copy.document.resource.id],fixedKnowledgeRead:{} as never}),{code:'teloa/forbidden'})
 await f.pool.query("update teloa_knowledge_items set scope_ids='[\"sales\"]' where owner_id=$1 and id=$2",[f.owner,source(f).id])
 assert.equal((await f.memories.list(f.human,{roleId:f.role.id}))[0]!.sourceAvailable,false)
 await assert.rejects(f.consume(f.sessionId,undefined,memory),{code:'teloa/source-unavailable'})
})
test('旧知识依据按原版本和时间追加迁移，缺失依据保持不可用，不修改基础快照或正文',async t=>{
 const f=await fixture(t),good=await confirm(f,await propose(f)),unknown=await confirm(f,await propose(f,'旧来源缺少当时版本'))
 const prior=f.session(),missing=f.session();await f.consume(prior,undefined,good);await f.consume(missing,undefined,unknown)
 const before=(await f.pool.query('select * from teloa_role_memory_versions where owner_id=$1 order by memory_id,number',[f.owner])).rows
 // 模拟功能发布前已冻结但没有知识来源的真实存储形状；仅在隔离测试库暂时解除不可变触发器。
 await f.pool.query('alter table teloa_role_memory_source_snapshots disable trigger teloa_role_memory_sources_immutable')
 try{await f.pool.query("update teloa_role_memory_source_snapshots set provenance=provenance-'resources' where owner_id=$1",[f.owner])}finally{await f.pool.query('alter table teloa_role_memory_source_snapshots enable trigger teloa_role_memory_sources_immutable')}
 await f.pool.query('alter table teloa_role_memory_input_sources disable trigger teloa_role_memory_inputs_immutable')
 try{await f.pool.query("update teloa_role_memory_input_sources set provenance=provenance-'resources' where owner_id=$1",[f.owner])}finally{await f.pool.query('alter table teloa_role_memory_input_sources enable trigger teloa_role_memory_inputs_immutable')}
 await f.pool.query("update teloa_role_memories set source_snapshot=jsonb_set(source_snapshot,'{source,version}','999'),request_spec=jsonb_set(request_spec,'{source,version}','999') where owner_id=$1 and id=$2",[f.owner,unknown.id])
 await assert.rejects(captureRoleMemoryKnowledgeSource(f.pool,f.owner,source(f),['general'],new Date(Date.parse(good.candidateAt)-86400000)),{code:'teloa/source-unavailable'},'不能将后来才存在的版本补入旧候选')
 const base=(await f.pool.query('select * from teloa_role_memory_source_snapshots where owner_id=$1 order by memory_id',[f.owner])).rows
 await initializeRoleMemorySources(f.pool);await initializeRoleMemorySources(f.pool)
 assert.equal((await readRoleMemorySources(f.pool,f.owner,good.id)).resources?.[0]?.kind,'knowledge')
 await assert.rejects(readRoleMemorySources(f.pool,f.owner,unknown.id),{code:'teloa/source-unavailable'})
 assert.equal((await new RoleMemoryService(f.pool,identity).list(f.human,{roleId:f.role.id})).find(row=>row.id===unknown.id)?.sourceAvailable,false)
 assert.equal((await f.pool.query('select count(*)::int n from teloa_role_memory_knowledge_sources where owner_id=$1',[f.owner])).rows[0].n,2)
 assert.deepEqual((await f.pool.query('select * from teloa_role_memory_source_snapshots where owner_id=$1 order by memory_id',[f.owner])).rows,base)
 assert.deepEqual((await f.pool.query('select * from teloa_role_memory_versions where owner_id=$1 order by memory_id,number',[f.owner])).rows,before)
 await assert.rejects(f.pool.query('delete from teloa_role_memory_knowledge_sources where owner_id=$1',[f.owner]),/immutable/)
 await f.consume(f.session(),undefined,good)
 const output=await f.save(prior,'旧输入后产生的新成果')
 assert.equal((await readArtifactProvenance(f.pool,f.owner,{artifactId:output.artifactId,version:1})).resources?.[0]?.kind,'knowledge','旧输入账本的缺项不能继续产生无限制成果')
 await assert.rejects(f.save(missing,'无法核验旧输入的新成果'),{code:'teloa/source-unavailable'})
 assert.ok((await f.pool.query('select provenance from teloa_role_memory_input_sources where owner_id=$1 and session_id=$2',[f.owner,prior])).rows.every(row=>row.provenance.resources===undefined),'迁入不改写旧输入账本')
})
test('旧运行经验依赖缺失知识时记录不可用结论，其余记忆仍可完成初始化',async t=>{
 const f=await fixture(t),knowledge=await confirm(f,await propose(f)),sessionId=f.sessionId
 await f.consume(sessionId,undefined,knowledge)
 const memory=await confirm(f,await f.memories.create(f.human,{requestId:randomUUID(),roleId:f.role.id,expectedRoleVersion:f.role.version,title:'旧运行派生经验',markdown:'保留原来的经验正文。',source:{kind:'run',id:f.run.id,version:1},visibility:{kind:'role',scopeIds:['general']}}))
 // 旧库的输入没有知识来源，任务经验尚未登记来源；原显式知识版本已无法找到。
 await f.pool.query('alter table teloa_role_memory_input_sources disable trigger teloa_role_memory_inputs_immutable; alter table teloa_role_memory_source_snapshots disable trigger teloa_role_memory_sources_immutable; alter table teloa_role_memories disable trigger teloa_role_memory_source_record')
 try{
  await f.pool.query("update teloa_role_memory_input_sources set provenance=provenance-'resources' where owner_id=$1",[f.owner])
  await f.pool.query('delete from teloa_role_memory_source_snapshots where owner_id=$1 and memory_id=$2',[f.owner,memory.id])
  await f.pool.query('update teloa_role_memories set source_recorded=false where owner_id=$1 and id=$2',[f.owner,memory.id])
  await f.pool.query("update teloa_role_memories set source_snapshot=jsonb_set(source_snapshot,'{source,version}','999'),request_spec=jsonb_set(request_spec,'{source,version}','999') where owner_id=$1 and id=$2",[f.owner,knowledge.id])
 }finally{await f.pool.query('alter table teloa_role_memory_input_sources enable trigger teloa_role_memory_inputs_immutable; alter table teloa_role_memory_source_snapshots enable trigger teloa_role_memory_sources_immutable; alter table teloa_role_memories enable trigger teloa_role_memory_source_record')}
 await initializeRoleMemorySources(f.pool);await initializeRoleMemorySources(f.pool)
 assert.equal((await f.pool.query('select provenance from teloa_role_memory_source_snapshots where owner_id=$1 and memory_id=$2',[f.owner,memory.id])).rows[0].provenance,null)
 const current=(await f.memories.list(f.human,{roleId:f.role.id})).find(row=>row.id===memory.id)!
 assert.equal(current.sourceAvailable,false);assert.equal(current.content.markdown,memory.content.markdown)
 await assert.rejects(f.consume(f.session(),undefined,memory),{code:'teloa/source-unavailable'})
})
