import test,{before,after} from 'node:test'
import assert from 'node:assert/strict'
import {randomUUID} from 'node:crypto'
import * as api from '../src/index.ts'
import {identity,insertRoleRun} from './role-work-test-fixture.ts'
import {setupDerivedResourceTest,derivedResourceFixture} from './derived-resource-test-fixture.ts'
import {legacyRoleMemoryInputs} from './role-memory-input-test-fixture.ts'
import {initializeRoleMemorySources,readRoleMemorySources} from '../src/work/role-memory-sources.ts'
import {readArtifactProvenance} from '../src/work/artifact-provenance.ts'
import {BusinessDefinitionSourceReader} from '../src/work/business-definition-source.ts'
import {businessObjectReference} from '@teloa/contract'
import {readBusinessRecordSources} from '../src/work/business-record-provenance.ts'

let environment:Awaited<ReturnType<typeof setupDerivedResourceTest>>
before(async()=>{environment=await setupDerivedResourceTest()},{timeout:180000})
after(async()=>{await environment?.close()})
type Fixture=Awaited<ReturnType<typeof derivedResourceFixture>>
const fixture=(t:{after:(cb:()=>unknown)=>void})=>derivedResourceFixture(environment,t)
async function legacyRun(f:Fixture,session:string){
 const task=await new api.TaskService(f.pool,identity).create(f.owner,{requestId:randomUUID(),fields:{title:'旧经验衍生工作',goal:'核对历史输入',scope:'general'},assignee:{roleId:f.role.id,expectedVersion:f.role.version}})
 const id=await insertRoleRun(f.pool,f.owner,f.role.id,task.id)
 await f.pool.query('update teloa_task_runs set session_id=$3,input_text=$4 where owner_id=$1 and id=$2',[f.owner,id,session,JSON.stringify({task:{id:task.id,version:1,title:'旧经验衍生工作',goal:'核对历史输入',scope:'general'},knowledge:{contents:[]}})]);return id
}
async function localRecords(f:Fixture){
 const actor={ownerId:f.owner,scopeIds:[] as string[]},unavailable=async():Promise<never>=>{throw Error('不读取外部来源')}
 const drafts=new api.BusinessConfigurationDraftService(f.pool,identity),store=new api.BusinessConfigurationStore(f.pool)
 const definitions=new BusinessDefinitionSourceReader({get:unavailable,getInTransaction:unavailable},{get:unavailable,getInTransaction:unavailable,listInTransaction:async()=>({items:[],hasMore:false})},{activeSourceIds:unavailable},undefined,store)
 const configuration=new api.BusinessConfigurationService(f.pool,identity,{drafts,store,definitions,runtime:new api.BusinessRuntimeService(f.pool,identity),spaces:new api.BusinessSpaceService(f.pool,identity)}),preview=new api.BusinessConfigurationPreviewService(f.pool,drafts,definitions,identity)
 let draft=await drafts.begin(actor,{requestId:randomUUID(),title:'经验派生业务记录'})
 const definition={format:'teloa.business-object-type/v1',id:'ticket',version:'1.0.0',domain:draft.scope,title:'工单',unit:'条',lead:'核对经验',sourceId:draft.candidate.sources[0]!.sourceId,fields:[{name:'status',label:'状态',from:'状态',type:'text',required:true}]}
 draft=await drafts.revise(actor,{requestId:randomUUID(),draftId:draft.id,expectedRevision:draft.revision,patch:{upsertDefinitions:[{kind:'object-type',definition}],upsertPages:[{id:'records',title:'记录',kind:'records',objectType:'ticket',fields:['status'],allowCreate:true,allowEdit:true,allowArchive:true}],homePageId:'records'}})
 await configuration.apply(actor,{requestId:randomUUID(),draftId:draft.id,expectedRevision:draft.revision,expectedBaseVersion:0,previewReceipt:(await preview.preview(actor,{draftId:draft.id,expectedRevision:draft.revision})).receipt})
 actor.scopeIds=[draft.scope,'general']
 return {scope:draft.scope,actor,records:new api.BusinessRecordService(f.pool,identity,{definitions,warehouse:new api.BusinessWarehouseService(f.pool,identity),references:new api.BusinessSnapshotReferenceService(f.pool,identity)})}
}
test('旧Run经验及其输入追加资料依据，后来输入不污染旧候选；实际成果和业务记录继续继承并受撤回约束',async t=>{
 const f=await fixture(t);await f.read();const memory=await f.propose(),records=await localRecords(f),session=f.session(false,records.scope)
 await f.consume(session,undefined,memory)
 await legacyRoleMemoryInputs(f.pool,f.owner,[memory.id])
 const base=(await f.pool.query('select * from teloa_role_memory_source_snapshots where owner_id=$1',[f.owner])).rows,inputs=(await f.pool.query('select * from teloa_role_memory_input_sources where owner_id=$1',[f.owner])).rows
 await f.resources.resolve(f.human,{sessionId:f.sessionId,scopeIds:['general']},{messageId:randomUUID(),references:[{id:f.original.id,version:1}]})
 await initializeRoleMemorySources(f.pool);await initializeRoleMemorySources(f.pool)
 const source=await readRoleMemorySources(f.pool,f.owner,memory.id)
 assert.deepEqual(source.resources?.map(ref=>ref.id),[f.copy.document.resource.id])
 const artifact=await f.save(session,'旧经验之后保存的成果')
 assert.deepEqual((await readArtifactProvenance(f.pool,f.owner,{artifactId:artifact.artifactId,version:1})).resources,source.resources)
 const actor={...records.actor,sessionId:session},record=await records.records.create(actor,{requestId:randomUUID(),scope:records.scope,type:'ticket',title:'经验对应工单',summary:'',fields:[{name:'status',value:'核对中'}]})
 const db=await f.pool.connect();try{assert.deepEqual((await readBusinessRecordSources(db,f.owner,businessObjectReference({scope:record.scope,type:record.type,id:record.id,version:record.version,snapshotHash:record.snapshotHash}))).resources,source.resources)}finally{db.release()}
 assert.deepEqual((await f.pool.query('select * from teloa_role_memory_source_snapshots where owner_id=$1',[f.owner])).rows,base)
 assert.deepEqual((await f.pool.query('select * from teloa_role_memory_input_sources where owner_id=$1',[f.owner])).rows,inputs)
 await f.resources.withdraw(f.human,{resourceId:f.copy.document.resource.id,expectedVersion:1})
 await assert.rejects(f.consume(session),{code:'teloa/source-unavailable'})
 await assert.rejects(f.consume(f.session(),artifact.artifactId),{code:'teloa/source-unavailable'})
 await assert.rejects(records.records.get(actor,{scope:record.scope,type:record.type,id:record.id}),{code:'teloa/source-unavailable'})
 assert.deepEqual(await records.records.get(records.actor,{scope:record.scope,type:record.type,id:record.id}),record)
 assert.equal((await f.memories.readVersion(f.human,{roleId:f.role.id,memoryId:memory.id,version:1})).content.markdown,memory.content.markdown)
 await assert.rejects(f.pool.query('delete from teloa_role_memory_input_backfills where owner_id=$1',[f.owner]),/immutable/)
})
test('旧员工候选缺失实际生成运行时保持历史且拒绝新使用，不从显式Run引用猜测生产者',async t=>{
 const f=await fixture(t);await f.read();const memory=await f.propose(),session=f.session();await f.consume(session,undefined,memory)
 await legacyRoleMemoryInputs(f.pool,f.owner,[memory.id])
 await f.pool.query("update teloa_role_memories set source_snapshot=source_snapshot-'producer',request_spec=request_spec-'producer' where owner_id=$1 and id=$2",[f.owner,memory.id])
 await initializeRoleMemorySources(f.pool)
 assert.equal((await f.pool.query('select provenance from teloa_role_memory_input_backfills where owner_id=$1 and memory_id=$2',[f.owner,memory.id])).rows[0].provenance,null)
 assert.equal((await f.memories.list(f.human,{roleId:f.role.id})).find(row=>row.id===memory.id)?.sourceAvailable,false)
 await assert.rejects(f.consume(session),{code:'teloa/source-unavailable'})
 await assert.rejects(f.save(session),{code:'teloa/source-unavailable'})
 assert.equal((await f.memories.readVersion(f.human,{roleId:f.role.id,memoryId:memory.id,version:1})).content.markdown,memory.content.markdown)
})
test('多层旧经验输入按原候选递归核对，先初始化成果也不遗漏；已完成首代成果补迁仍追加新依据',async t=>{
 const f=await fixture(t);await f.read();const first=await f.propose(),session=f.session();await f.consume(session,undefined,first)
 // 第二个历史Run仅作持久存储夹具；它自身没有知识正文，只有真实读入的第一份经验。
 const runId=await legacyRun(f,session)
 const candidate=await f.memories.create(f.human,{requestId:randomUUID(),roleId:f.role.id,expectedRoleVersion:f.role.version,title:'第二层旧经验',markdown:'沿原经验核对退款。',source:{kind:'run',id:runId,version:1},visibility:{kind:'role',scopeIds:['general']}})
 const second=await f.memories.confirm(f.human,{requestId:randomUUID(),memoryId:candidate.id,expectedStateVersion:candidate.stateVersion}),last=f.session();await f.consume(last,undefined,second)
 const artifact=await f.save(last),zero=await f.save(f.session(false),'首代已记录的零输入成果')
 await legacyRoleMemoryInputs(f.pool,f.owner,[first.id,second.id])
 await f.pool.query('alter table teloa_artifact_source_snapshots disable trigger teloa_artifact_source_snapshots_immutable; alter table teloa_artifact_input_backfills disable trigger teloa_artifact_input_backfills_immutable')
 try{
  await f.pool.query("update teloa_artifact_source_snapshots set provenance=provenance-'resources' where owner_id=$1 and artifact_id=$2",[f.owner,artifact.artifactId])
  await f.pool.query('update teloa_artifact_input_backfills set generation=1 where owner_id=$1',[f.owner])
 }finally{await f.pool.query('alter table teloa_artifact_source_snapshots enable trigger teloa_artifact_source_snapshots_immutable; alter table teloa_artifact_input_backfills enable trigger teloa_artifact_input_backfills_immutable')}
 const prior=(await f.pool.query('select * from teloa_artifact_input_backfills where owner_id=$1 and generation=1 order by artifact_id',[f.owner])).rows
 await api.initializeTeloaDatabase(f.pool);await api.initializeTeloaDatabase(f.pool)
 assert.deepEqual((await readRoleMemorySources(f.pool,f.owner,second.id)).resources?.map(ref=>ref.id),[f.copy.document.resource.id])
 assert.deepEqual((await readArtifactProvenance(f.pool,f.owner,{artifactId:artifact.artifactId,version:1})).resources?.map(ref=>ref.id),[f.copy.document.resource.id])
 assert.deepEqual((await f.pool.query('select * from teloa_artifact_input_backfills where owner_id=$1 and generation=1 order by artifact_id',[f.owner])).rows,prior)
 await f.consume(f.session(),zero.artifactId)
 await f.resources.withdraw(f.human,{resourceId:f.copy.document.resource.id,expectedVersion:1})
 await assert.rejects(f.consume(last),{code:'teloa/source-unavailable'})
 await assert.rejects(f.consume(f.session(),artifact.artifactId),{code:'teloa/source-unavailable'})
})
test('输入早于所引用经验的固定版本时不能作为历史依据，其他经验仍完成补迁',async t=>{
 const f=await fixture(t);await f.read();const first=await f.propose(),session=f.session();await f.consume(session,undefined,first)
 const runId=await legacyRun(f,session)
 const memory=await f.memories.create(f.human,{requestId:randomUUID(),roleId:f.role.id,expectedRoleVersion:f.role.version,title:'依据时间无法核验',markdown:'保留旧正文。',source:{kind:'run',id:runId,version:1},visibility:{kind:'role',scopeIds:['general']}})
 await legacyRoleMemoryInputs(f.pool,f.owner,[first.id,memory.id])
 await f.pool.query('alter table teloa_role_memory_input_sources disable trigger teloa_role_memory_inputs_immutable')
 try{await f.pool.query("update teloa_role_memory_input_sources set created_at=$3::timestamptz-interval '1 day' where owner_id=$1 and session_id=$2",[f.owner,session,first.candidateAt])}finally{await f.pool.query('alter table teloa_role_memory_input_sources enable trigger teloa_role_memory_inputs_immutable')}
 await initializeRoleMemorySources(f.pool)
 assert.equal((await f.pool.query('select provenance from teloa_role_memory_input_backfills where owner_id=$1 and memory_id=$2',[f.owner,memory.id])).rows[0].provenance,null)
 assert.equal((await readRoleMemorySources(f.pool,f.owner,first.id)).resources?.length,1)
})
for(const kind of ['daily-digest','habit-digest'] as const)test(kind+'旧日志经验按日志时点补输入，原日志来源记录和后来的输入保持不变',async t=>{
 const f=await fixture(t);await f.read();const id=randomUUID(),at=identity.now()
 // 旧日志存储夹具只固定真实Run的依据；日志生成流程由日结与习惯服务测试覆盖。
 await f.pool.query(`insert into teloa_role_daily_logs(id,owner_id,role_id,role_version,kind,day,state,run_id,title,markdown,scope_ids,evidence,prune_hints,request_id,request_spec,created_at,discarded_at)
  values($1,$2,$3,$4,$5,$6::date,'kept',$7,'固定日志','旧日志正文',$8,$9,'[]',$10,'{}',$11,null)`,[id,f.owner,f.role.id,f.role.version,kind,at.slice(0,10),kind==='daily-digest'?f.run.id:null,JSON.stringify(['general']),JSON.stringify([{kind:'run',id:f.run.id,version:1,title:'固定运行'}]),randomUUID(),at])
 await f.resources.resolve(f.human,{sessionId:f.sessionId,scopeIds:['general']},{messageId:randomUUID(),references:[{id:f.original.id,version:1}]})
 const memory=await f.memories.remember(f.human,{requestId:randomUUID(),roleId:f.role.id,expectedRoleVersion:f.role.version,title:'旧日志经验',markdown:'按日志形成时的规则工作。',source:{kind,id,version:1},visibility:{kind:'role',scopeIds:['general']}}),session=f.session()
 await f.consume(session,undefined,memory);await legacyRoleMemoryInputs(f.pool,f.owner,[memory.id])
 await f.pool.query('alter table teloa_role_memory_log_sources disable trigger teloa_role_memory_log_sources_immutable')
 try{await f.pool.query("update teloa_role_memory_log_sources set provenance=provenance-'resources' where owner_id=$1 and memory_id=$2",[f.owner,memory.id])}finally{await f.pool.query('alter table teloa_role_memory_log_sources enable trigger teloa_role_memory_log_sources_immutable')}
 const prior=(await f.pool.query('select * from teloa_role_memory_log_sources where owner_id=$1',[f.owner])).rows
 await initializeRoleMemorySources(f.pool);await initializeRoleMemorySources(f.pool)
 assert.deepEqual((await readRoleMemorySources(f.pool,f.owner,memory.id)).resources?.map(ref=>ref.id),[f.copy.document.resource.id])
 assert.deepEqual((await f.pool.query('select * from teloa_role_memory_log_sources where owner_id=$1',[f.owner])).rows,prior)
 const artifact=await f.save(session)
 await f.resources.withdraw(f.human,{resourceId:f.copy.document.resource.id,expectedVersion:1})
 await assert.rejects(f.consume(session),{code:'teloa/source-unavailable'})
 await assert.rejects(f.consume(f.session(),artifact.artifactId),{code:'teloa/source-unavailable'})
})
