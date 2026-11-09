import test,{before,after} from 'node:test'
import assert from 'node:assert/strict'
import {randomUUID} from 'node:crypto'
import {identity} from './role-work-test-fixture.ts'
import {setupDerivedResourceTest,derivedResourceFixture} from './derived-resource-test-fixture.ts'
import {previewEmployeeKnowledgeImportResetInTransaction,confirmEmployeeKnowledgeImportResetInTransaction} from '../src/capabilities/employee-knowledge.ts'
import {ArtifactPublicationService} from '../src/work/artifact-publications.ts'
import {readRoleMemorySources} from '../src/work/role-memory-sources.ts'
import {captureWorkSourceProvenance,readArtifactProvenance} from '../src/work/artifact-provenance.ts'
import {BusinessRecordSourceService,businessRecordSourcesRestricted,mergeBusinessRecordSources} from '../src/work/business-record-provenance.ts'
import {initializeDerivedResourceSources,readDerivedResourceInputs} from '../src/work/derived-resource-sources.ts'
let environment:Awaited<ReturnType<typeof setupDerivedResourceTest>>
before(async()=>{environment=await setupDerivedResourceTest()},{timeout:180000})
after(async()=>{await environment?.close()})
const fixture=(t:{after:(cb:()=>unknown)=>void})=>derivedResourceFixture(environment,t)
test('真实知识文件经TaskRun按需读取进入经验与成果；目录不算正文，后续复制和业务记录保留来源',async t=>{
 const f=await fixture(t)
 const before=await f.save(f.sessionId,'只浏览目录')
 assert.equal((await readArtifactProvenance(f.pool,f.owner,{artifactId:before.artifactId,version:1})).resources,undefined)
 assert.equal((await f.read()).text,f.copy.document.markdown)
 const refs=await readDerivedResourceInputs(f.pool,f.owner,[f.sessionId]);assert.equal(refs.length,1);assert.equal(refs[0]!.id,f.copy.document.resource.id);assert.ok(!('text'in refs[0]!))
 const memory=await f.propose(),artifact=await f.save(),next=f.session()
 assert.deepEqual(await f.memories.confirmedForRun(f.pool,f.owner,{scope:'general',sessionId:f.session(),knowledgeIds:[]},f.role),[],'任务收窄资料范围不能借经验扩大')
 assert.deepEqual((await readRoleMemorySources(f.pool,f.owner,memory.id)).resources,refs)
 await f.consume(next,artifact.artifactId,memory)
 const copied=await f.save(next,'继续普通复制')
 const recordSources=new BusinessRecordSourceService(f.pool,identity.now),db=await f.pool.connect()
 try{await db.query('begin');const captured=await recordSources.capture(db,{ownerId:f.owner,scopeIds:['general'],sessionId:next},'general',next),merged=mergeBusinessRecordSources([captured]);assert.equal(businessRecordSourcesRestricted(merged),true);assert.deepEqual((await recordSources.resolve(db,f.owner,merged)).resources,refs);await db.query('commit')}finally{db.release()}
 await f.resources.withdraw(f.human,{resourceId:f.copy.document.resource.id,expectedVersion:1})
 await assert.rejects(f.consume(next),{code:'teloa/source-unavailable'},'无结构化标记的旧上下文仍检查已读资料')
 await assert.rejects(f.consume(f.session(),copied.artifactId),{code:'teloa/source-unavailable'})
 await assert.rejects(f.consume(f.session(),undefined,memory),{code:'teloa/source-unavailable'})
 assert.deepEqual(await f.memories.confirmedForExperience(f.pool,f.owner,'general',f.role,f.session()),[])
 assert.equal((await f.memories.readVersion(f.human,{roleId:f.role.id,memoryId:memory.id,version:1})).content.markdown,memory.content.markdown)
 await assert.rejects(f.pool.query('delete from teloa_derived_resource_inputs where owner_id=$1',[f.owner]),/immutable/)
})
test('普通修订和导入归档保留原Run固定来源，新工作不能借旧经验读取已不再采用的版本',async t=>{
 const f=await fixture(t);await f.read();const memory=await f.propose(),artifact=await f.save()
 await f.employee.revise(f.human,{requestId:randomUUID(),roleId:f.role.id,resourceId:f.original.id,expectedBodyVersion:2,expectedContentHash:f.copy.document.contentHash,markdown:'# 新规则\n退款窗口为 3 天。'})
 assert.equal((await f.read()).text,f.copy.document.markdown)
 await f.consume(f.sessionId,artifact.artifactId,memory)
 assert.deepEqual((await f.memories.confirmedForRun(f.pool,f.owner,{scope:'general',taskId:f.run.taskId,sessionId:f.sessionId},f.role)).map(row=>row.id),[memory.id],'已有Run的复核不能被当成新准备而改用当前采用')
 await assert.rejects(f.consume(f.session(),artifact.artifactId),{code:'teloa/forbidden'})
 const scope={roleIds:[f.role.id],originResourceIds:[f.original.id]},preview=await previewEmployeeKnowledgeImportResetInTransaction(f.pool,f.owner,scope),db=await f.pool.connect()
 try{await db.query('begin');await confirmEmployeeKnowledgeImportResetInTransaction(db,f.owner,{...scope,expectedDigest:preview.digest,resetId:randomUUID(),now:identity.now()});await db.query('commit')}finally{db.release()}
 assert.equal((await f.read()).text,f.copy.document.markdown)
 await f.consume(f.sessionId,artifact.artifactId,memory)
 await assert.rejects(f.consume(f.session(false),artifact.artifactId),{code:'teloa/source-unavailable'},'本人普通模型工作不能借历史摘要取得归档读取许可')
 await f.resources.withdraw(f.human,{resourceId:f.copy.document.resource.id,expectedVersion:1})
 await assert.rejects(f.read(),{code:'teloa/resource-withdrawn'})
 await assert.rejects(f.consume(f.sessionId,artifact.artifactId))
})
test('明确发布的固定成果独立于原知识，但仍检查发布副本自身撤回',async t=>{
 const f=await fixture(t);await f.read();const artifact=await f.save(),publications=new ArtifactPublicationService(f.pool,identity),preview=await publications.preview(f.owner,{artifactId:artifact.artifactId,version:1})
 const published=await publications.publish(f.owner,{requestId:randomUUID(),source:preview.source,contentHash:preview.contentHash,target:{kind:'team',scope:'general'}})
 await f.resources.withdraw(f.human,{resourceId:f.copy.document.resource.id,expectedVersion:1})
 await f.consume(f.session(),published.artifactId)
 const fixed=(await f.artifacts.list(f.owner,{artifactId:published.artifactId}))[0]!
 await f.artifacts.withdraw(f.owner,{requestId:randomUUID(),artifactId:published.artifactId,expectedVersion:1,source:fixed.source})
 await assert.rejects(f.consume(f.session(),published.artifactId),{code:'teloa/source-unavailable'})
})
test('真实消息引用回执迁入一次、按原时间裁切，失败和未来读取不污染已有经验',async t=>{
 const f=await fixture(t),id=f.session(false),messageId=randomUUID(),at=new Date()
 const provided=await f.resources.resolve(f.human,{sessionId:id,scopeIds:['general']},{messageId,references:[{id:f.original.id,version:1}]})
 // 用真实成功回执构造迁移前的存储夹具；没有预先登记新输入账本。
 const legacy=f.session(false),snapshotId=randomUUID()
 await f.pool.query('insert into teloa_message_snapshots select $2,owner_id,$3,$4,request_id,scope_ids,refs,created_at from teloa_message_snapshots where id=$1',[provided.snapshot.id,snapshotId,legacy,randomUUID()])
 await f.pool.query('insert into teloa_resource_reads select $3,$2,outcome,result,created_at from teloa_resource_reads where snapshot_id=$1',[provided.snapshot.id,snapshotId,randomUUID()])
 assert.deepEqual(await readDerivedResourceInputs(f.pool,f.owner,[legacy]),[])
 await initializeDerivedResourceSources(f.pool);await initializeDerivedResourceSources(f.pool)
 assert.equal((await readDerivedResourceInputs(f.pool,f.owner,[id])).length,1)
 assert.deepEqual(await readDerivedResourceInputs(f.pool,f.owner,[legacy]),await readDerivedResourceInputs(f.pool,f.owner,[id]))
 assert.deepEqual(await readDerivedResourceInputs(f.pool,f.owner,[id],new Date(at.getTime()-1000)),[])
 const cutoff=(await f.pool.query('select created_at from teloa_derived_resource_inputs where owner_id=$1 and session_id=$2',[f.owner,id])).rows[0].created_at
 const source={kind:'session' as const,id,scope:'general',title:'原消息',version:'fixed'},snapshot=await captureWorkSourceProvenance(f.pool,f.owner,source,[],cutoff)
 await assert.rejects(f.resources.resolve(f.human,{sessionId:id,scopeIds:['general']},{messageId:randomUUID(),references:[{id:f.original.id,version:99}]}),{code:'teloa/version-conflict'})
 assert.deepEqual((await captureWorkSourceProvenance(f.pool,f.owner,source,[])).resources,snapshot.resources)
 await f.resources.resolve(f.human,{sessionId:id,scopeIds:['general']},{messageId:randomUUID(),references:[{id:f.copy.document.resource.id,version:1}]})
 assert.equal((await readDerivedResourceInputs(f.pool,f.owner,[id])).length,2)
 assert.deepEqual((await captureWorkSourceProvenance(f.pool,f.owner,source,[],cutoff)).resources,snapshot.resources,'后来成功的真实读取不追溯改变原候选时的来源')
})
