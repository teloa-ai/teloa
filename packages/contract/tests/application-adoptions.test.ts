import test from 'node:test'
import assert from 'node:assert/strict'
import {readApplicationAdoptionSource,readApplicationAdoptionPreview,readApplicationAdoptionReceipt,readApplicationAdoptionHistory} from '../src/application-adoptions.ts'
import {readIndustryApplicationUpgradePreview,industryApplicationUpgradeFromError} from '../src/industry-application-upgrade.ts'
import {applicationAdoptionFixture,adoptionId} from './fixtures/application-adoptions.ts'
test('应用定义采用仅接受固定资源与修订，不接受密钥、授权或跨应用替换',()=>{
 const f=applicationAdoptionFixture();assert.deepEqual(readApplicationAdoptionPreview(f.preview),f.preview);assert.deepEqual(readApplicationAdoptionReceipt(f.receipt),f.receipt)
 for(const mutate of [(v:any)=>v.changes[0].target.credentialId=adoptionId(50),(v:any)=>v.changes[0].target.definition.identity.name='other',(v:any)=>v.changes[0].target=v.changes[0].current,(v:any)=>v.changes[0].employees[0].authorized=true,(v:any)=>v.changes[0].revision=-1,(v:any)=>v.changes.push(v.changes[0]),(v:any)=>v.source.changes[0].libraryEntryId=adoptionId(999)]){const value=structuredClone(f.preview);mutate(value);assert.throws(()=>readApplicationAdoptionPreview(value))}
 assert.throws(()=>readApplicationAdoptionSource({...f.source,ownerId:'other'}));assert.throws(()=>readApplicationAdoptionReceipt({...f.receipt,results:[{...f.receipt.results[0],revision:7},f.receipt.results[1]]}));assert.throws(()=>readApplicationAdoptionHistory({items:[f.receipt,f.receipt],nextBefore:null}))
})
test('整包升级清单明确实际采用与目标，保留当前不能暗换版本，跳过不能夹带目标',()=>{
 const f=applicationAdoptionFixture(),state=f.directory.items[0]!,item={localId:'logs-0',itemInstanceId:state.itemInstanceId,title:state.title,packageVersion:'1.0.0',revision:1,current:state.current,target:state.current,action:'keep'},value={loadId:f.loadId,candidateContentId:adoptionId(21),digest:'a'.repeat(64),items:[item]}
 assert.deepEqual(readIndustryApplicationUpgradePreview(value),value)
 assert.deepEqual(industryApplicationUpgradeFromError({rejected:true,code:'teloa/conflict',details:{reason:'industry-application-adoption-review',applicationAdoptions:value}}),value)
 for(const patch of [{action:'skip'},{target:f.candidates[0]},{revision:-1},{credentialId:adoptionId(50)}])assert.throws(()=>readIndustryApplicationUpgradePreview({...value,items:[{...item,...patch}]}))
 assert.equal(industryApplicationUpgradeFromError({rejected:true,code:'teloa/conflict',details:{reason:'another',applicationAdoptions:value}}),undefined)
})

test('应用采用历史游标固定本页最后一项，空页或错误游标不能继续翻页',()=>{
 const f=applicationAdoptionFixture(),items=Array.from({length:20},(_,i)=>({...f.receipt,requestId:adoptionId(6000+i)})),page={items,nextBefore:items.at(-1)!.requestId};assert.deepEqual(readApplicationAdoptionHistory(page),page)
 for(const value of [{items:[],nextBefore:page.nextBefore},{items:items.slice(0,19),nextBefore:page.nextBefore},{...page,nextBefore:items[0]!.requestId}])assert.throws(()=>readApplicationAdoptionHistory(value))
})
