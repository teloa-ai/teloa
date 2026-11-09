import test,{before,after} from 'node:test'
import assert from 'node:assert/strict'
import {randomUUID} from 'node:crypto'
import type {BusinessChangeSet} from '@teloa/contract'
import * as api from '../src/index.ts'
import {identity,insertRoleRun} from './role-work-test-fixture.ts'
import {setupDerivedResourceTest,derivedResourceFixture} from './derived-resource-test-fixture.ts'
import {localInputRecords,legacyBusinessRecordInputs} from './business-record-input-test-fixture.ts'
import {legacyBusinessChangeInputs} from './business-change-input-test-fixture.ts'
import {legacyRoleMemoryInputs} from './role-memory-input-test-fixture.ts'
import {readBusinessChangeSources,readBusinessChangeInputs} from '../src/work/business-change-sources.ts'
import {readBusinessRecordSources} from '../src/work/business-record-provenance.ts'
import {readArtifactProvenance} from '../src/work/artifact-provenance.ts'
import {readRoleMemorySources} from '../src/work/role-memory-sources.ts'
import {recordReference} from './record-publication-fixture.ts'

let environment:Awaited<ReturnType<typeof setupDerivedResourceTest>>
before(async()=>{environment=await setupDerivedResourceTest()},{timeout:180000})
after(async()=>{await environment?.close()})
async function setup(t:{after:(cb:()=>unknown)=>void}){
 const f=await derivedResourceFixture(environment,t,{extraKnowledge:true});await f.read()
 const memory=await f.propose(),r=await localInputRecords(f),session=f.session(false,r.scope),actor={...r.actor,sessionId:session}
 await f.consume(session,undefined,memory)
 const changes=new api.BusinessChangeSetService(f.pool,identity,r.records),origin={sessionId:session,messageId:randomUUID(),seq:1,fingerprint:randomUUID()}
 const input={scope:r.scope,requestId:randomUUID(),operations:[{operation:'create',type:'ticket',title:'资料核对',summary:'沿固定依据',fields:[{name:'status',value:'待核对'}]}]}
 const prepare=()=>changes.prepare(actor,input,origin)
 const later=()=>f.resources.resolve(f.human,{sessionId:session,scopeIds:['general']},{messageId:randomUUID(),references:[{id:f.extra!.id,version:1}]})
 const apply=(draft:BusinessChangeSet)=>changes.apply(actor,{changeSetId:draft.id,expectedRevision:draft.revision,expectedDigest:draft.digest},async()=>origin.fingerprint)
 const source=(draft:BusinessChangeSet)=>readBusinessChangeSources(f.pool,f.owner,draft)
 return {f,r,memory,session,actor,changes,origin,input,prepare,later,apply,source}
}
const ids=(source:{resources?:Array<{id:string}>})=>source.resources?.map(row=>row.id).sort()??[]
async function legacyArtifact(f:Awaited<ReturnType<typeof setup>>['f'],id:string){
 await f.pool.query('alter table teloa_artifact_source_snapshots disable trigger teloa_artifact_source_snapshots_immutable;alter table teloa_artifact_input_backfills disable trigger teloa_artifact_input_backfills_immutable')
 try{
  await f.pool.query("update teloa_artifact_source_snapshots set provenance=provenance-'resources' where owner_id=$1 and artifact_id=$2",[f.owner,id])
  await f.pool.query('update teloa_artifact_input_backfills set generation=3 where owner_id=$1 and artifact_id=$2',[f.owner,id])
 }finally{await f.pool.query('alter table teloa_artifact_source_snapshots enable trigger teloa_artifact_source_snapshots_immutable;alter table teloa_artifact_input_backfills enable trigger teloa_artifact_input_backfills_immutable')}
}
test('同修订的准备与采用分别固定输入；采用回包继承新增来源，早先只读草稿的工作不混入未来资料',async t=>{
 const s=await setup(t),{f,r,changes}=s,draft=await s.prepare(),consumer=f.session(false,r.scope),actor={...r.actor,sessionId:consumer}
 await changes.get(actor,{changeSetId:draft.id});const early=await f.save(consumer)
 await s.later();const applied=await s.apply(draft);await changes.get(actor,{changeSetId:draft.id})
 assert.deepEqual(ids(await s.source(draft)),[f.copy.document.resource.id]);assert.deepEqual(ids(await s.source(applied)),[f.copy.document.resource.id,f.extra!.id].sort())
 const inputs=(await f.pool.query('select phase from teloa_business_change_input_versions where owner_id=$1 and session_id=$2 order by phase',[f.owner,consumer])).rows
 assert.deepEqual(inputs,[{phase:'applied'},{phase:'definition'}])
 assert.deepEqual(ids(await readArtifactProvenance(f.pool,f.owner,{artifactId:early.artifactId,version:1})),[f.copy.document.resource.id])
 const late=await f.save(consumer)
 await f.resources.withdraw(f.human,{resourceId:f.extra!.id,expectedVersion:1})
 await assert.rejects(f.consume(consumer),{code:'teloa/source-unavailable'});await assert.rejects(f.consume(f.session(),late.artifactId),{code:'teloa/source-unavailable'})
 await f.consume(f.session(),early.artifactId);assert.deepEqual(await changes.get(r.actor,{changeSetId:draft.id}),applied)
 await assert.rejects(f.pool.query('delete from teloa_business_change_input_versions where owner_id=$1',[f.owner]),/immutable/)
 await assert.rejects(f.pool.query('delete from teloa_business_change_source_snapshots where owner_id=$1',[f.owner]),/immutable/)
})
test('旧冻结草稿按原准备时间补迁，拒绝不改变来源截止；再修订与原请求重放保留各自依据',async t=>{
 const s=await setup(t),{f,r,changes}=s,draft=await s.prepare(),consumer=f.session(false,r.scope)
 await changes.get({...r.actor,sessionId:consumer},{changeSetId:draft.id});await s.later()
 const rejected=await changes.reject(s.actor,{changeSetId:draft.id,expectedRevision:1})
 await legacyBusinessChangeInputs(f.pool,f.owner,[draft.id])
 const oldRequests=(await f.pool.query('select * from teloa_business_change_requests where owner_id=$1',[f.owner])).rows,oldInputs=(await f.pool.query('select * from teloa_business_change_input_sources where owner_id=$1',[f.owner])).rows
 await api.initializeBusinessChangeSets(f.pool);const migrated=(await f.pool.query('select * from teloa_business_change_source_snapshots where owner_id=$1 order by change_id,revision,phase',[f.owner])).rows
 await api.initializeBusinessChangeSets(f.pool);assert.deepEqual((await f.pool.query('select * from teloa_business_change_source_snapshots where owner_id=$1 order by change_id,revision,phase',[f.owner])).rows,migrated)
 assert.deepEqual(ids(await s.source(rejected)),[f.copy.document.resource.id]);assert.deepEqual(await changes.get(r.actor,{changeSetId:draft.id}),rejected)
 assert.deepEqual((await f.pool.query('select * from teloa_business_change_requests where owner_id=$1',[f.owner])).rows,oldRequests)
 assert.deepEqual((await f.pool.query('select * from teloa_business_change_input_sources where owner_id=$1',[f.owner])).rows,oldInputs)
 const nextSession=f.session(false,r.scope),next=await changes.prepare({...r.actor,sessionId:nextSession},{...s.input,requestId:randomUUID(),changeSetId:draft.id,expectedRevision:1},{...s.origin,sessionId:nextSession,messageId:randomUUID()})
 assert.equal(next.revision,2);assert.deepEqual(ids(await s.source(next)),[f.copy.document.resource.id])
 assert.deepEqual(await changes.prepare(s.actor,s.input,s.origin),draft)
 await f.resources.withdraw(f.human,{resourceId:f.copy.document.resource.id,expectedVersion:1})
 await assert.rejects(f.consume(consumer),{code:'teloa/source-unavailable'});await assert.rejects(changes.get({...r.actor,sessionId:nextSession},{changeSetId:draft.id}),{code:'teloa/source-unavailable'})
 assert.deepEqual(await changes.get(r.actor,{changeSetId:draft.id}),next)
})
test('旧首次读取不能冒充采用结果读取；早期成果仍按早期草稿补迁，新精确读取可独立使用已采用阶段',async t=>{
 const s=await setup(t),{f,r,changes}=s,draft=await s.prepare(),consumer=f.session(false,r.scope)
 await changes.get({...r.actor,sessionId:consumer},{changeSetId:draft.id});const early=await f.save(consumer)
 await s.later();const applied=await s.apply(draft)
 await changes.get({...r.actor,sessionId:consumer},{changeSetId:draft.id});const after=f.session(false,r.scope)
 await changes.get({...r.actor,sessionId:after},{changeSetId:draft.id})
 await legacyBusinessChangeInputs(f.pool,f.owner,[draft.id]);await legacyArtifact(f,early.artifactId)
 await api.initializeTeloaDatabase(f.pool)
 assert.deepEqual(ids(await s.source(applied)),[f.copy.document.resource.id,f.extra!.id].sort())
 assert.deepEqual(ids(await readArtifactProvenance(f.pool,f.owner,{artifactId:early.artifactId,version:1})),[f.copy.document.resource.id])
 await assert.rejects(f.consume(consumer),{code:'teloa/source-unavailable'});await f.consume(after)
 const exact=f.session(false,r.scope);assert.deepEqual(await changes.get({...r.actor,sessionId:exact},{changeSetId:draft.id}),applied);await f.consume(exact)
 await f.resources.withdraw(f.human,{resourceId:f.extra!.id,expectedVersion:1});await assert.rejects(f.consume(after),{code:'teloa/source-unavailable'});await assert.rejects(f.consume(exact),{code:'teloa/source-unavailable'})
 await f.consume(f.session(),early.artifactId)
})
test('缺少原准备回执的旧草稿只保留本人历史；不可核验条目不阻断其他草稿，当前零输入正常使用',async t=>{
 const s=await setup(t),{f,r,changes}=s,bad=await s.prepare(),goodSession=f.session(false,r.scope)
 await f.consume(goodSession,undefined,s.memory)
 const good=await changes.prepare({...r.actor,sessionId:goodSession},{...s.input,requestId:randomUUID()},{...s.origin,sessionId:goodSession,messageId:randomUUID()})
 const zeroSession=f.session(false,r.scope),zero=await changes.prepare({...r.actor,sessionId:zeroSession},{...s.input,requestId:randomUUID()},{...s.origin,sessionId:zeroSession,messageId:randomUUID()})
 await legacyBusinessChangeInputs(f.pool,f.owner,[bad.id,good.id])
 await f.pool.query("delete from teloa_business_change_requests where owner_id=$1 and document->>'id'=$2",[f.owner,bad.id])
 await api.initializeBusinessChangeSets(f.pool)
 assert.deepEqual(ids(await s.source(good)),[f.copy.document.resource.id]);assert.deepEqual(ids(await s.source(zero)),[])
 assert.deepEqual(await changes.get(r.actor,{changeSetId:bad.id}),bad);assert.equal((await changes.listPage(r.actor,{scope:r.scope})).items.length,3)
 await assert.rejects(changes.get({...r.actor,sessionId:f.session(false,r.scope)},{changeSetId:bad.id}),{code:'teloa/source-unavailable'})
 await assert.rejects(changes.prepare(r.actor,{...s.input,requestId:randomUUID(),changeSetId:bad.id,expectedRevision:1},s.origin),{code:'teloa/source-unavailable'})
 await assert.rejects(s.apply(bad),{code:'teloa/source-unavailable'});assert.equal((await r.records.list(r.actor,{scope:r.scope,type:'ticket',limit:10})).items.length,0)
 assert.equal((await changes.reject(r.actor,{changeSetId:bad.id,expectedRevision:1})).state,'rejected');await f.consume(zeroSession)
})
test('旧草稿来源贯通已冻结成果、经验和记录，初始化顺序不影响追加；旧代次与原输入保持',async t=>{
 const s=await setup(t),{f,r,changes}=s,draft=await s.prepare(),consumer=f.session(),actor={...r.actor,sessionId:consumer}
 await changes.get(actor,{changeSetId:draft.id})
 const artifact=await f.save(consumer),record=(await r.records.batch(actor,{...s.input,requestId:randomUUID()},{sessionId:consumer,messageId:randomUUID(),seq:1})).items[0]!
 const task=await new api.TaskService(f.pool,identity).create(f.owner,{requestId:randomUUID(),fields:{title:'旧草稿总结',goal:'核对',scope:'general'},assignee:{roleId:f.role.id,expectedVersion:f.role.version}}),run=await insertRoleRun(f.pool,f.owner,f.role.id,task.id)
 await f.pool.query('update teloa_task_runs set session_id=$3,input_text=$4 where owner_id=$1 and id=$2',[f.owner,run,consumer,JSON.stringify({task:{id:task.id,version:1,title:'旧草稿总结',goal:'核对',scope:'general'},knowledge:{contents:[]}})])
 const memory=await f.memories.create(f.human,{requestId:randomUUID(),roleId:f.role.id,expectedRoleVersion:f.role.version,title:'旧草稿经验',markdown:'按原依据核对。',source:{kind:'run',id:run,version:1},visibility:{kind:'role',scopeIds:['general']}})
 await legacyBusinessChangeInputs(f.pool,f.owner,[draft.id]);await legacyArtifact(f,artifact.artifactId);await legacyRoleMemoryInputs(f.pool,f.owner,[memory.id]);await legacyBusinessRecordInputs(f.pool,f.owner,[record.id])
 const empty=JSON.stringify({projects:[],parents:[]})
 await f.pool.query("insert into teloa_role_memory_input_backfills values($1,$2,2,'captured',$3)",[f.owner,memory.id,empty])
 await f.pool.query("insert into teloa_business_record_input_backfills values($1,$2,$3,$4,$5,1,'captured',$6,$7)",[f.owner,record.scope,record.type,record.id,record.version,record.snapshotHash,empty])
 const previous=(await f.pool.query('select * from teloa_business_record_input_backfills where owner_id=$1 and generation=1',[f.owner])).rows
 await api.initializeTeloaDatabase(f.pool);await api.initializeTeloaDatabase(f.pool)
 assert.deepEqual(ids(await readArtifactProvenance(f.pool,f.owner,{artifactId:artifact.artifactId,version:1})),[f.copy.document.resource.id]);assert.deepEqual(ids(await readRoleMemorySources(f.pool,f.owner,memory.id)),[f.copy.document.resource.id])
 const db=await f.pool.connect();try{assert.deepEqual(ids(await readBusinessRecordSources(db,f.owner,recordReference(record))),[f.copy.document.resource.id])}finally{db.release()}
 assert.deepEqual((await f.pool.query('select * from teloa_business_record_input_backfills where owner_id=$1 and generation=1',[f.owner])).rows,previous)
 assert.deepEqual((await f.pool.query('select generation from teloa_artifact_input_backfills where owner_id=$1 and artifact_id=$2 order by generation',[f.owner,artifact.artifactId])).rows,[{generation:3},{generation:4}])
 assert.deepEqual((await f.pool.query('select generation from teloa_role_memory_input_backfills where owner_id=$1 and memory_id=$2 order by generation',[f.owner,memory.id])).rows,[{generation:2},{generation:3}])
 await f.resources.withdraw(f.human,{resourceId:f.copy.document.resource.id,expectedVersion:1});await assert.rejects(f.consume(consumer),{code:'teloa/source-unavailable'});await assert.rejects(f.consume(f.session(),artifact.artifactId),{code:'teloa/source-unavailable'})
})
test('发布版本派生草稿保持发布目标独立性；输入时间或摘要不一致停止模型重放，保留本人历史',async t=>{
 const s=await setup(t),{f,r,changes}=s,artifact=await f.save(),publications=new api.ArtifactPublicationService(f.pool,identity),preview=await publications.preview(f.owner,{artifactId:artifact.artifactId,version:1})
 const published=await publications.publish(f.owner,{requestId:randomUUID(),source:preview.source,contentHash:preview.contentHash,target:{kind:'team',scope:r.scope}}),session=f.session(false,r.scope),actor={...r.actor,sessionId:session}
 await f.consume(session,published.artifactId)
 const draft=await changes.prepare(actor,{...s.input,requestId:randomUUID()},{...s.origin,sessionId:session,messageId:randomUUID()})
 await legacyBusinessChangeInputs(f.pool,f.owner,[draft.id]);await api.initializeBusinessChangeSets(f.pool)
 assert.deepEqual(ids(await s.source(draft)),[]);assert.deepEqual((await s.source(draft)).parents,[{artifactId:published.artifactId,version:1}])
 await f.resources.withdraw(f.human,{resourceId:f.copy.document.resource.id,expectedVersion:1});assert.deepEqual(await changes.get(actor,{changeSetId:draft.id}),draft);await f.consume(session)
 const invalid=f.session(false,r.scope);await changes.get({...r.actor,sessionId:invalid},{changeSetId:draft.id})
 await f.pool.query('alter table teloa_business_change_input_versions disable trigger teloa_business_change_input_versions_immutable')
 try{await f.pool.query("update teloa_business_change_input_versions set created_at='2000-01-01' where owner_id=$1 and session_id=$2",[f.owner,invalid])}finally{await f.pool.query('alter table teloa_business_change_input_versions enable trigger teloa_business_change_input_versions_immutable')}
 await assert.rejects(f.consume(invalid),{code:'teloa/source-unavailable'})
 const fixed=(await f.artifacts.list(f.owner,{artifactId:published.artifactId}))[0]!
 await f.artifacts.withdraw(f.owner,{requestId:randomUUID(),artifactId:published.artifactId,expectedVersion:1,source:fixed.source})
 await assert.rejects(f.consume(session),{code:'teloa/source-unavailable'});assert.deepEqual(await changes.get(r.actor,{changeSetId:draft.id}),draft)
})
test('旧采用回执与实际记录不一致时不补成可信来源，原准备内容和本人历史仍保留',async t=>{
 const s=await setup(t),{f,r,changes}=s,draft=await s.prepare(),applied=await s.apply(draft)
 await legacyBusinessChangeInputs(f.pool,f.owner,[draft.id])
 const damaged=structuredClone(applied);damaged.receipt!.items[0]!.title='与原记录不同的内容'
 await f.pool.query('update teloa_business_change_sets set document=$3 where owner_id=$1 and id=$2',[f.owner,draft.id,JSON.stringify(damaged)])
 await api.initializeBusinessChangeSets(f.pool)
 assert.deepEqual(ids(await s.source(draft)),[f.copy.document.resource.id]);await assert.rejects(s.source(damaged),{code:'teloa/source-unavailable'})
 assert.deepEqual(await changes.get(r.actor,{changeSetId:draft.id}),damaged)
 await assert.rejects(changes.get({...r.actor,sessionId:f.session(false,r.scope)},{changeSetId:draft.id}),{code:'teloa/source-unavailable'})
 assert.deepEqual(await r.records.get(r.actor,{scope:r.scope,type:'ticket',id:applied.receipt!.items[0]!.id}),applied.receipt!.items[0])
})
test('批量回放及重复初始化50份草稿与1份使用相同查询次数，每份固定来源仍完整验证',async t=>{
 const s=await setup(t),{f,r,changes}=s,consumer=f.session(false,r.scope),actor={...r.actor,sessionId:consumer},draft=await s.prepare()
 await changes.get(actor,{changeSetId:draft.id})
 const capture=async()=>{
  let calls=0
  const db=new Proxy(f.pool,{get(target,name){const value=Reflect.get(target,name);if(name==='query')return (...args:any[])=>{calls++;return Reflect.apply(value,target,args)};return typeof value==='function'?value.bind(target):value}})
  const inputs=await readBusinessChangeInputs(db,f.owner,[consumer]);return {calls,inputs}
 }
 const reinitialize=async()=>{
  let calls=0
  const count=(target:any)=>new Proxy(target,{get(value,name){const item=Reflect.get(value,name);if(name==='query')return (...args:any[])=>{calls++;return Reflect.apply(item,value,args)};return typeof item==='function'?item.bind(value):item}})
  const pool=new Proxy(f.pool,{get(target,name){if(name==='connect')return async()=>count(await target.connect());return Reflect.get(count(target),name)}})
  await api.initializeBusinessChangeSets(pool);return calls
 }
 const one=await capture(),initialized=await reinitialize();assert.equal(one.inputs.length,1)
 for(let index=1;index<50;index++){
  const next=await changes.prepare(s.actor,{...s.input,requestId:randomUUID()},s.origin)
  await changes.get(actor,{changeSetId:next.id})
 }
 const many=await capture();assert.equal(many.inputs.length,50);assert.equal(many.calls,one.calls);assert.ok(many.calls<=4)
 assert.equal(await reinitialize(),initialized)
 for(const input of many.inputs)assert.deepEqual(ids(input.provenance),[f.copy.document.resource.id])
 // 批量读取不能因其余49份正确而漏掉一份身份摘要不一致的输入。
 await f.pool.query('alter table teloa_business_change_input_versions disable trigger teloa_business_change_input_versions_immutable')
 try{await f.pool.query("update teloa_business_change_input_versions set snapshot_hash=repeat('0',64) where owner_id=$1 and session_id=$2 and change_id=$3",[f.owner,consumer,draft.id])}finally{await f.pool.query('alter table teloa_business_change_input_versions enable trigger teloa_business_change_input_versions_immutable')}
 await assert.rejects(capture(),{code:'teloa/storage-corrupt'})
})
