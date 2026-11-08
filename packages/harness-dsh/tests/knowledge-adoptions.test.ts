import test from 'node:test'
import assert from 'node:assert/strict'
import {WorkError} from '@teloa/contract'
import {createKnowledgeAdoptionHandler} from '../src/knowledge-adoptions.ts'
import {knowledgeAdoptionFixture} from '../../contract/tests/fixtures/knowledge-adoptions.ts'
test('本人知识采用入口校验主体、范围及固定回包，等待期间断开拒绝迟到结果',async()=>{
 const f=knowledgeAdoptionFixture();let current=true,calls=0
 const seal={assertCurrent:()=>{if(!current)throw new WorkError('teloa/forbidden','本人连接已变化')}},service={directory:async()=>{calls++;return f.directory},preview:async()=>f.preview,change:async()=>f.receipt,history:async()=>({items:[f.receipt]})}
 const handler=createKnowledgeAdoptionHandler(f.owner,async()=>[f.scope],async()=>service)
 assert.deepEqual(await handler('knowledge-adoptions/directory',{loadId:f.loadId},seal),f.directory);assert.deepEqual(await handler('knowledge-adoptions/change',f.command,seal),f.receipt)
 await assert.rejects(handler('knowledge-adoptions/change',f.command,undefined as never),{code:'teloa/forbidden'})
 const wrong=createKnowledgeAdoptionHandler(f.owner,async()=>['other'],async()=>service);await assert.rejects(wrong('knowledge-adoptions/preview',{source:f.source},seal),{code:'teloa/invalid-host-response'})
 const late=createKnowledgeAdoptionHandler(f.owner,async()=>[f.scope],async()=>({...service,directory:async()=>{current=false;return f.directory}}));await assert.rejects(late('knowledge-adoptions/directory',{loadId:f.loadId},seal),{code:'teloa/forbidden'});assert.equal(calls,1)
})
