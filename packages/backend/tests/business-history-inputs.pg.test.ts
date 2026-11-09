import test,{before,after} from 'node:test'
import assert from 'node:assert/strict'
import {randomUUID} from 'node:crypto'
import {setupDerivedResourceTest,derivedResourceFixture} from './derived-resource-test-fixture.ts'
import {localInputRecords} from './business-record-input-test-fixture.ts'
import {BusinessChangeSetService} from '../src/work/business-change-sets.ts'
import {bindBusinessHistoryInputs,type BusinessHistoryInput} from '../src/work/business-history-inputs.ts'
import {readArtifactProvenance} from '../src/work/artifact-provenance.ts'

let env:Awaited<ReturnType<typeof setupDerivedResourceTest>>
before(async()=>{env=await setupDerivedResourceTest()},{timeout:120000});after(async()=>env?.close())
const operation=(title='来源工单')=>({operation:'create' as const,type:'ticket',title,summary:'固定资料来源',fields:[{name:'status',value:'待核对'}]})
async function fixture(t:Parameters<typeof derivedResourceFixture>[1]){
 const f=await derivedResourceFixture(env,t),r=await localInputRecords(f);await f.read();const memory=await f.propose(),origin=f.session(false,r.scope);await f.consume(origin,undefined,memory)
 const records=(await r.records.batch({...r.actor,sessionId:origin},{requestId:randomUUID(),scope:r.scope,operations:[operation()]},{sessionId:origin,messageId:randomUUID(),seq:1})).items
 return {...f,r,records}
}
const input=(snapshot:Awaited<ReturnType<typeof fixture>>['records'][number],readAt=new Date().toISOString()):BusinessHistoryInput=>({kind:'record',reference:{scope:snapshot.scope,type:snapshot.type,id:snapshot.id,version:snapshot.version,snapshotHash:snapshot.snapshotHash},snapshot,readAt})
test('旧结果重新消费后才登记当前输入，固定摘要与时间核对，后续成果继承来源而历史不倒写',async t=>{
 const f=await fixture(t),session=f.session(),snapshot=f.records[0]!,historical=input(snapshot),early=await f.save(session,'读取登记前已保存的内容')
 assert.equal((await f.pool.query('select 1 from teloa_business_record_input_sources where owner_id=$1 and session_id=$2',[f.owner,session])).rowCount,0)
 const now=new Date().toISOString(),lease=await f.availability.admitInput(f.owner,{sessionId:session,references:[]},undefined,[historical]);await lease.release()
 const registered=(await f.pool.query('select * from teloa_business_record_input_sources where owner_id=$1 and session_id=$2',[f.owner,session])).rows
 assert.equal(registered.length,1);assert.ok(registered[0].created_at.toISOString()>=now)
 const later=await f.save(session,'重新核验后的内容')
 assert.equal((await readArtifactProvenance(f.pool,f.owner,{artifactId:early.artifactId,version:1})).resources?.length??0,0)
 assert.equal((await readArtifactProvenance(f.pool,f.owner,{artifactId:later.artifactId,version:1})).resources?.length,1)
 await assert.rejects(f.availability.admitInput(f.owner,{sessionId:session,references:[]},undefined,[{...historical,snapshot:{...snapshot,title:'被换过的正文'}} as BusinessHistoryInput]),{code:'teloa/source-unavailable'})
 await assert.rejects(f.availability.admitInput(f.owner,{sessionId:session,references:[]},undefined,[{...historical,readAt:'2000-01-01T00:00:00.000Z'}]),{code:'teloa/source-unavailable'})
 await assert.rejects(f.availability.admitInput(f.owner,{sessionId:session,references:[]},undefined,[{...historical,readAt:'2100-01-01T00:00:00.000Z'}]),{code:'teloa/source-unavailable'})
 await f.resources.withdraw(f.human,{resourceId:f.copy.document.resource.id,expectedVersion:1})
 await assert.rejects(f.consume(f.session(),later.artifactId),error=>!!error&&typeof error==='object'&&'code'in error&&['teloa/resource-withdrawn','teloa/source-unavailable','teloa/forbidden'].includes(String(error.code)))
 assert.equal((await f.r.records.get(f.r.actor,{scope:snapshot.scope,type:snapshot.type,id:snapshot.id})).title,snapshot.title)
})
test('草稿准备和采用阶段分别核验并登记，伪造回执不会成为原生输入',async t=>{
 const f=await fixture(t),session=f.session(false,f.r.scope),actor={...f.r.actor,sessionId:session},changes=new BusinessChangeSetService(f.pool,{id:randomUUID,now:()=>new Date().toISOString()},f.r.records),record=f.records[0]!
 const draft=await changes.prepare(actor,{requestId:randomUUID(),scope:f.r.scope,operations:[{operation:'edit',type:'ticket',id:record.id,expectedVersion:1,title:'核对完成',fields:[{name:'status',value:'完成'},{name:'related',value:''}]}]},{sessionId:session,messageId:randomUUID(),seq:1,fingerprint:'native-fixture'})
 const applied=await changes.apply(actor,{changeSetId:draft.id,expectedRevision:1,expectedDigest:draft.digest},async()=> 'native-fixture'),target=f.session()
 const history:BusinessHistoryInput[]=[{kind:'change',document:draft,readAt:new Date().toISOString()},{kind:'change',document:applied,readAt:new Date().toISOString()}]
 const lease=await f.availability.admitInput(f.owner,{sessionId:target,references:[]},undefined,history);await lease.release()
 assert.deepEqual((await f.pool.query('select phase from teloa_business_change_input_versions where owner_id=$1 and session_id=$2 order by phase',[f.owner,target])).rows.map(row=>row.phase),['applied','definition'])
 await assert.rejects(f.availability.admitInput(f.owner,{sessionId:target,references:[]},undefined,[{kind:'change',document:{...applied,receipt:{...applied.receipt!,items:[]}},readAt:new Date().toISOString()}]),{code:'teloa/storage-corrupt'})
 await assert.rejects(f.availability.admitInput(f.owner,{sessionId:target,references:[]},undefined,[{kind:'change',document:draft,readAt:'2000-01-01T00:00:00.000Z'}]),{code:'teloa/source-unavailable'})
})
test('50条固定记录及50份草稿批量核验与单项使用相同SQL次数，重复登记不改写原时间',async t=>{
 const f=await derivedResourceFixture(env,t),r=await localInputRecords(f),origin=f.session(false,r.scope),records=(await r.records.batch({...r.actor,sessionId:origin},{requestId:randomUUID(),scope:r.scope,operations:Array.from({length:50},(_,i)=>operation('零输入工单'+i))},{sessionId:origin,messageId:randomUUID(),seq:1})).items
 const changes=new BusinessChangeSetService(f.pool,{id:randomUUID,now:()=>new Date().toISOString()},r.records),drafts=[]
 for(let i=0;i<50;i++)drafts.push(await changes.prepare({...r.actor,sessionId:origin},{requestId:randomUUID(),scope:r.scope,operations:[operation('零输入草稿'+i)]},{sessionId:origin,messageId:randomUUID(),seq:i+2,fingerprint:'fixture-'+i}))
 const measure=async(inputs:BusinessHistoryInput[])=>{const db=await f.pool.connect(),query=db.query.bind(db);let count=0;db.query=((...args:any[])=>{count++;return (query as any)(...args)}) as typeof db.query
  try{await query('begin');await bindBusinessHistoryInputs(f.pool,db,f.owner,f.session(),inputs,new Date().toISOString());await query('rollback');return count}finally{db.query=query;db.release()}}
 const recordInputs=records.map(record=>input(record)),changeInputs:BusinessHistoryInput[]=drafts.map(document=>({kind:'change',document,readAt:new Date().toISOString()}))
 assert.equal(await measure(recordInputs),await measure(recordInputs.slice(0,1)));assert.equal(await measure(changeInputs),await measure(changeInputs.slice(0,1)))
 const target=f.session(),first=await f.availability.admitInput(f.owner,{sessionId:target,references:[]},undefined,recordInputs);await first.release()
 const rows=()=>f.pool.query('select object_id,created_at from teloa_business_record_input_sources where owner_id=$1 and session_id=$2 order by object_id',[f.owner,target]),before=(await rows()).rows
 const second=await f.availability.admitInput(f.owner,{sessionId:target,references:[]},undefined,recordInputs);await second.release();assert.deepEqual((await rows()).rows,before)
})
