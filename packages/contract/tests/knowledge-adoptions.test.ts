import test from 'node:test'
import assert from 'node:assert/strict'
import {readKnowledgeAdoptionDirectory,readKnowledgeAdoptionPreview,readKnowledgeAdoptionReceipt,readKnowledgeAdoptionSource} from '../src/index.ts'
import {knowledgeAdoptionFixture} from './fixtures/knowledge-adoptions.ts'
test('知识采用目录只接受闭合候选与版本，拒绝跨本人和重复映射',()=>{
 const f=knowledgeAdoptionFixture();assert.deepEqual(readKnowledgeAdoptionDirectory(f.directory),f.directory)
 for(const patch of [{versions:[]},{candidates:[...f.directory.candidates,f.directory.candidates[0]]},{targets:[f.directory.targets[0],f.directory.targets[0]]},{items:f.directory.items.map(s=>({...s,current:{...s.current,ownerId:'other'}}))}])assert.throws(()=>readKnowledgeAdoptionDirectory({...f.directory,...patch}))
})
test('知识采用预览和回执拒绝影响伪造、重复选择及错误采用代次',()=>{
 const f=knowledgeAdoptionFixture();assert.deepEqual(readKnowledgeAdoptionPreview(f.preview),f.preview);assert.deepEqual(readKnowledgeAdoptionReceipt(f.receipt),f.receipt)
 for(const patch of [{target:f.directory.items[0]!.current},{available:'yes'},{employees:[{...f.preview.changes[0]!.employees[0],targetResourceId:f.directory.items[0]!.current.id}]},{scope:'other'}])assert.throws(()=>readKnowledgeAdoptionPreview({...f.preview,changes:[{...f.preview.changes[0],...patch},f.preview.changes[1]]}))
 assert.throws(()=>readKnowledgeAdoptionReceipt({...f.receipt,results:f.receipt.results.map(r=>({...r,revision:2}))}))
 assert.throws(()=>readKnowledgeAdoptionSource({kind:'select',changes:[f.source.kind==='select'&&f.source.changes[0],f.source.kind==='select'&&f.source.changes[0]]}))
})
