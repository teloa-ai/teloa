import test,{before,after} from 'node:test'
import assert from 'node:assert/strict'
import {randomUUID} from 'node:crypto'
import * as api from '../src/index.ts'
import {identity,insertRoleRun} from './role-work-test-fixture.ts'
import {setupDerivedResourceTest,derivedResourceFixture} from './derived-resource-test-fixture.ts'
import {localInputRecords,legacyBusinessRecordInputs} from './business-record-input-test-fixture.ts'
import {legacyRoleMemoryInputs} from './role-memory-input-test-fixture.ts'
import {readBusinessRecordSources} from '../src/work/business-record-provenance.ts'
import {readRoleMemorySources} from '../src/work/role-memory-sources.ts'
import {readArtifactProvenance} from '../src/work/artifact-provenance.ts'
import {recordReference} from './record-publication-fixture.ts'
import {currentVersionSubquery} from '../src/work/business-warehouse.ts'

let environment:Awaited<ReturnType<typeof setupDerivedResourceTest>>
before(async()=>{environment=await setupDerivedResourceTest()},{timeout:180000})
after(async()=>{await environment?.close()})
type Fixture=Awaited<ReturnType<typeof derivedResourceFixture>>
const fixture=(t:{after:(cb:()=>unknown)=>void})=>derivedResourceFixture(environment,t)
const input=(scope:string)=>({requestId:randomUUID(),scope,type:'ticket',title:'旧工单',summary:'沿原资料核对',fields:[{name:'status',value:'待核对'}]})
const target=(item:{scope:string;type:string;id:string})=>({scope:item.scope,type:item.type,id:item.id})
async function batch(f:Awaited<ReturnType<typeof localInputRecords>>,sessionId:string,operation:Record<string,unknown>={operation:'create',type:'ticket',title:'旧工单',summary:'沿原资料核对',fields:[{name:'status',value:'待核对'}]}){
 return (await f.records.batch({...f.actor,sessionId},{requestId:randomUUID(),scope:f.scope,operations:[operation]},{sessionId,messageId:randomUUID(),seq:1})).items[0]!
}
async function source(f:Fixture,item:Parameters<typeof recordReference>[0]){const db=await f.pool.connect();try{return await readBusinessRecordSources(db,f.owner,recordReference(item))}finally{db.release()}}
async function setup(t:{after:(cb:()=>unknown)=>void}){
 const f=await fixture(t);await f.read();const memory=await f.propose(),r=await localInputRecords(f),origin=f.session(false,r.scope)
 await f.consume(origin,undefined,memory);return {f,r,origin}
}
test('旧冻结记录补齐实际输入，原快照和输入不改写；详情、分页、关联复制与无标记重放统一受撤回约束',async t=>{
 const {f,r,origin}=await setup(t),item=await batch(r,origin),consumer=f.session(false,r.scope),actor={...r.actor,sessionId:consumer}
 await r.records.get(actor,target(item));await legacyBusinessRecordInputs(f.pool,f.owner,[item.id])
 const bases=(await f.pool.query('select * from teloa_business_record_source_snapshots where owner_id=$1',[f.owner])).rows,inputs=(await f.pool.query('select * from teloa_business_record_input_sources where owner_id=$1',[f.owner])).rows
 await f.resources.resolve(f.human,{sessionId:origin,scopeIds:['general']},{messageId:randomUUID(),references:[{id:f.original.id,version:1}]})
 await api.initializeBusinessRecords(f.pool);const migrated=(await f.pool.query('select * from teloa_business_record_input_backfills where owner_id=$1 order by object_id,object_version',[f.owner])).rows
 await api.initializeBusinessRecords(f.pool);assert.deepEqual((await f.pool.query('select * from teloa_business_record_input_backfills where owner_id=$1 order by object_id,object_version',[f.owner])).rows,migrated)
 assert.deepEqual((await source(f,item)).resources?.map(row=>row.id),[f.copy.document.resource.id])
 assert.deepEqual((await f.pool.query('select * from teloa_business_record_source_snapshots where owner_id=$1',[f.owner])).rows,bases)
 assert.deepEqual((await f.pool.query('select * from teloa_business_record_input_sources where owner_id=$1',[f.owner])).rows,inputs)
 const artifact=await f.save(consumer),copy=await r.records.create({...r.actor,sessionId:f.session(false,r.scope)},{...input(r.scope),fields:[{name:'status',value:'关联副本'},{name:'related',value:item.id}]})
 assert.deepEqual((await source(f,copy)).resources,(await source(f,item)).resources)
 assert.deepEqual((await readArtifactProvenance(f.pool,f.owner,{artifactId:artifact.artifactId,version:1})).resources,(await source(f,item)).resources)
 assert.deepEqual((await r.records.list(actor,{scope:r.scope,type:'ticket',limit:10})).items.map(row=>row.id).sort(),[item.id,copy.id].sort())
 await f.resources.withdraw(f.human,{resourceId:f.copy.document.resource.id,expectedVersion:1})
 await assert.rejects(r.records.get(actor,target(item)),{code:'teloa/source-unavailable'});await assert.rejects(f.consume(consumer),{code:'teloa/source-unavailable'})
 assert.deepEqual((await r.records.list(actor,{scope:r.scope,type:'ticket',limit:10})).items,[])
 assert.equal((await r.records.list(r.actor,{scope:r.scope,type:'ticket',limit:10})).items.length,2);assert.deepEqual(await r.records.get(r.actor,target(item)),item)
 await assert.rejects(f.consume(f.session(),artifact.artifactId),{code:'teloa/source-unavailable'})
 await assert.rejects(f.pool.query('delete from teloa_business_record_input_backfills where owner_id=$1',[f.owner]),/immutable/)
})
test('无可核验生成批次的旧记录保留本人历史并停止使用，已登记零输入不被混为旧缺失',async t=>{
 const {f,r,origin}=await setup(t),item=await r.records.create({...r.actor,sessionId:origin},input(r.scope)),zero=await r.records.create(r.actor,input(r.scope)),consumer=f.session(false,r.scope),actor={...r.actor,sessionId:consumer}
 await r.records.get(actor,target(item));await legacyBusinessRecordInputs(f.pool,f.owner,[item.id]);await api.initializeBusinessRecords(f.pool)
 assert.equal((await f.pool.query('select provenance from teloa_business_record_input_backfills where owner_id=$1 and object_id=$2',[f.owner,item.id])).rows[0].provenance,null)
 await assert.rejects(r.records.get(actor,target(item)),{code:'teloa/source-unavailable'});await assert.rejects(f.consume(consumer),{code:'teloa/source-unavailable'});await assert.rejects(f.save(consumer),{code:'teloa/source-unavailable'})
 assert.deepEqual(await r.records.get(r.actor,target(item)),item);assert.deepEqual(await r.records.get(actor,target(zero)),zero)
 assert.deepEqual((await r.records.list(actor,{scope:r.scope,type:'ticket',limit:10})).items.map(row=>row.id),[zero.id])
 assert.deepEqual((await f.pool.query('select object_id from '+currentVersionSubquery(false)+' rows',[f.owner,r.scope,'ticket'])).rows.map(row=>row.object_id),[zero.id])
 const before=(await f.pool.query('select * from teloa_business_record_input_backfills where owner_id=$1 order by object_id',[f.owner])).rows
 await api.initializeBusinessRecords(f.pool);assert.deepEqual((await f.pool.query('select * from teloa_business_record_input_backfills where owner_id=$1 order by object_id',[f.owner])).rows,before)
})
test('历史修改沿前一固定版本继承，不扩大回滚或改写历史',async t=>{
 const {f,r,origin}=await setup(t),first=await batch(r,origin),second=await batch(r,f.session(false,r.scope),{operation:'edit',type:'ticket',id:first.id,expectedVersion:1,fields:[{name:'status',value:'旧修订'}]})
 await legacyBusinessRecordInputs(f.pool,f.owner,[first.id]);await api.initializeBusinessRecords(f.pool)
 assert.deepEqual((await source(f,second)).resources,(await source(f,first)).resources)
 await f.resources.withdraw(f.human,{resourceId:f.copy.document.resource.id,expectedVersion:1})
 await assert.rejects(r.records.get({...r.actor,sessionId:f.session(false,r.scope)},target(second)),{code:'teloa/source-unavailable'})
 assert.deepEqual(await r.records.get(r.actor,{...target(first),version:1}),first);assert.deepEqual(await r.records.get(r.actor,target(second)),second)
})
test('旧批次摘要或来源损坏仅使该记录不可用，全局旧迁移回执与其他可核验记录保留',async t=>{
 const {f,r,origin}=await setup(t),good=await batch(r,origin),bad=await batch(r,origin),damaged=await batch(r,origin)
 await legacyBusinessRecordInputs(f.pool,f.owner,[good.id,bad.id,damaged.id])
 await f.pool.query("update teloa_business_record_receipts set result_reference=jsonb_set(result_reference,'{snapshotHash}',to_jsonb(repeat('0',64))) where owner_id=$1 and result_reference->>'id'=$2",[f.owner,bad.id])
 await f.pool.query('alter table teloa_business_record_source_snapshots disable trigger teloa_business_record_source_snapshots_immutable')
 try{await f.pool.query("update teloa_business_record_source_snapshots set provenance='{}' where owner_id=$1 and object_id=$2",[f.owner,damaged.id])}finally{await f.pool.query('alter table teloa_business_record_source_snapshots enable trigger teloa_business_record_source_snapshots_immutable')}
 await f.pool.query('insert into teloa_business_record_source_migrations values(1,now()) on conflict do nothing')
 const previous=(await f.pool.query('select * from teloa_business_record_source_migrations')).rows
 await api.initializeBusinessRecords(f.pool)
 assert.deepEqual((await f.pool.query('select * from teloa_business_record_source_migrations')).rows,previous)
 assert.deepEqual((await source(f,good)).resources?.map(row=>row.id),[f.copy.document.resource.id]);await assert.rejects(source(f,bad),{code:'teloa/source-unavailable'})
 assert.deepEqual(await r.records.get(r.actor,target(bad)),bad);assert.deepEqual(await r.records.get(r.actor,target(damaged)),damaged)
 await assert.rejects(source(f,damaged),{code:'teloa/source-unavailable'})
 assert.deepEqual((await r.records.list({...r.actor,sessionId:f.session(false,r.scope)},{scope:r.scope,type:'ticket',limit:10})).items.map(row=>row.id),[good.id])
})
test('记录补迁先于或晚于成果和经验初始化均继承旧输入，旧代次追加而不覆盖，时间倒置不可用',async t=>{
 const {f,r,origin}=await setup(t),item=await batch(r,origin),session=f.session(),actor={...r.actor,sessionId:session}
 await r.records.get(actor,target(item))
 // 第二个Run只模拟旧持久状态，其输入只有实际读取的这份记录。
 const task=await new api.TaskService(f.pool,identity).create(f.owner,{requestId:randomUUID(),fields:{title:'旧记录总结',goal:'核对记录',scope:'general'},assignee:{roleId:f.role.id,expectedVersion:f.role.version}}),run=await insertRoleRun(f.pool,f.owner,f.role.id,task.id)
 await f.pool.query('update teloa_task_runs set session_id=$3,input_text=$4 where owner_id=$1 and id=$2',[f.owner,run,session,JSON.stringify({task:{id:task.id,version:1,title:'旧记录总结',goal:'核对记录',scope:'general'},knowledge:{contents:[]}})])
 const memory=await f.memories.create(f.human,{requestId:randomUUID(),roleId:f.role.id,expectedRoleVersion:f.role.version,title:'旧记录经验',markdown:'沿工单核对。',source:{kind:'run',id:run,version:1},visibility:{kind:'role',scopeIds:['general']}}),artifact=await f.save(session)
 await legacyBusinessRecordInputs(f.pool,f.owner,[item.id]);await legacyRoleMemoryInputs(f.pool,f.owner,[memory.id])
 await f.pool.query('alter table teloa_artifact_source_snapshots disable trigger teloa_artifact_source_snapshots_immutable;alter table teloa_artifact_input_backfills disable trigger teloa_artifact_input_backfills_immutable')
 try{await f.pool.query("update teloa_artifact_source_snapshots set provenance=provenance-'resources' where owner_id=$1 and artifact_id=$2",[f.owner,artifact.artifactId]);await f.pool.query('update teloa_artifact_input_backfills set generation=2 where owner_id=$1 and artifact_id=$2',[f.owner,artifact.artifactId])}finally{await f.pool.query('alter table teloa_artifact_source_snapshots enable trigger teloa_artifact_source_snapshots_immutable;alter table teloa_artifact_input_backfills enable trigger teloa_artifact_input_backfills_immutable')}
 await f.pool.query("insert into teloa_role_memory_input_backfills values($1,$2,1,'historical',$3)",[f.owner,memory.id,JSON.stringify({projects:[],parents:[]})])
 const priorArtifact=(await f.pool.query('select * from teloa_artifact_input_backfills where owner_id=$1 and generation=2',[f.owner])).rows,priorMemory=(await f.pool.query('select * from teloa_role_memory_input_backfills where owner_id=$1 and generation=1',[f.owner])).rows
 await api.initializeTeloaDatabase(f.pool);await api.initializeTeloaDatabase(f.pool)
 assert.deepEqual((await readArtifactProvenance(f.pool,f.owner,{artifactId:artifact.artifactId,version:1})).resources?.map(row=>row.id),[f.copy.document.resource.id]);assert.deepEqual((await readRoleMemorySources(f.pool,f.owner,memory.id)).resources?.map(row=>row.id),[f.copy.document.resource.id])
 assert.deepEqual((await f.pool.query('select * from teloa_artifact_input_backfills where owner_id=$1 and generation=2',[f.owner])).rows,priorArtifact);assert.deepEqual((await f.pool.query('select * from teloa_role_memory_input_backfills where owner_id=$1 and generation=1',[f.owner])).rows,priorMemory)
 await f.pool.query('alter table teloa_business_record_input_sources disable trigger teloa_business_record_input_sources_immutable')
 try{await f.pool.query("update teloa_business_record_input_sources set created_at='2000-01-01' where owner_id=$1 and session_id=$2",[f.owner,session])}finally{await f.pool.query('alter table teloa_business_record_input_sources enable trigger teloa_business_record_input_sources_immutable')}
 await assert.rejects(f.consume(session),{code:'teloa/source-unavailable'})
})
test('发布版本派生的旧记录仍只受发布目标约束，原资料撤回不连带撤回发布及普通派生',async t=>{
 const f=await fixture(t);await f.read();const artifact=await f.save(),r=await localInputRecords(f),publications=new api.ArtifactPublicationService(f.pool,identity),preview=await publications.preview(f.owner,{artifactId:artifact.artifactId,version:1})
 const published=await publications.publish(f.owner,{requestId:randomUUID(),source:preview.source,contentHash:preview.contentHash,target:{kind:'team',scope:r.scope}}),session=f.session(false,r.scope)
 await f.consume(session,published.artifactId);const item=await batch(r,session)
 await legacyBusinessRecordInputs(f.pool,f.owner,[item.id]);await api.initializeBusinessRecords(f.pool)
 assert.equal((await source(f,item)).resources?.length??0,0);assert.deepEqual((await source(f,item)).parents,[{artifactId:published.artifactId,version:1}])
 await f.resources.withdraw(f.human,{resourceId:f.copy.document.resource.id,expectedVersion:1});assert.deepEqual(await r.records.get({...r.actor,sessionId:session},target(item)),item)
 const fixed=(await f.artifacts.list(f.owner,{artifactId:published.artifactId}))[0]!
 await f.artifacts.withdraw(f.owner,{requestId:randomUUID(),artifactId:published.artifactId,expectedVersion:1,source:fixed.source})
 await assert.rejects(r.records.get({...r.actor,sessionId:session},target(item)),{code:'teloa/source-unavailable'});assert.deepEqual(await r.records.get(r.actor,target(item)),item)
})
