import test from 'node:test'
import assert from 'node:assert/strict'
import {randomUUID} from 'node:crypto'
import {createBusinessBuilderApi} from '../src/client/business-builder-api.ts'

const row=()=>({draftId:randomUUID(),scope:'support',title:'客户支持',revision:1,sessionId:'session-support'})
test('业务方案目录只接受固定本人业务的有界唯一身份，不以任意字符串导航',async()=>{
 const item=row(),api=createBusinessBuilderApi(async()=>({items:[item]}))
 assert.deepEqual(await api.setupPlans({scope:'support'}),{items:[item]})
 for(const mutation of [{draftId:'fake'},{scope:'other'},{revision:0},{revision:1.5},{sessionId:''},{sessionId:'x'.repeat(201)},{sessionId:' target '},{title:''},{title:'x'.repeat(121)},{ownerId:'other'}]){
  await assert.rejects(createBusinessBuilderApi(async()=>({items:[{...item,...mutation}]})).setupPlans({scope:'support'}),{code:'teloa/invalid-host-response'})
 }
 for(const result of [{items:[item,item]},{items:[item,{...row(),sessionId:item.sessionId}]},{items:[],extra:true}])await assert.rejects(createBusinessBuilderApi(async()=>result).setupPlans({scope:'support'}),{code:'teloa/invalid-host-response'})
})
test('目录请求的未知字段及通用/非法范围在请求前拒绝',async()=>{
 let calls=0;const api=createBusinessBuilderApi(async()=>{calls++;return {items:[]}})
 for(const input of [{scope:'general'},{scope:'客户支持'},{scope:'support',ownerId:'other'}])await assert.rejects(api.setupPlans(input),{code:'teloa/invalid-host-response'})
 assert.equal(calls,0)
})
test('历史资源详情绑定请求范围、固定版本与摘要；非法请求不访问宿主',async()=>{
 const input={scope:'support',version:1,expectedHash:'a'.repeat(64)},detail={scope:input.scope,version:1,hash:input.expectedHash,currentVersion:2,currentHash:'b'.repeat(64),resources:[]}
 let calls=0
 const api=createBusinessBuilderApi(async(endpoint,request)=>{calls++;assert.equal(endpoint,'business-setup-plan/history-version');assert.deepEqual(request,input);return detail})
 assert.deepEqual(await api.setupHistoryVersion(input),detail)
 for(const change of [{scope:'general'},{version:0},{expectedHash:'wrong'},{ownerId:'other'}])await assert.rejects(api.setupHistoryVersion({...input,...change}),{code:'teloa/invalid-host-response'})
 assert.equal(calls,1)
 for(const change of [{scope:'other'},{version:2},{hash:'c'.repeat(64)}])await assert.rejects(createBusinessBuilderApi(async()=>({...detail,...change})).setupHistoryVersion(input),{code:'teloa/invalid-host-response'})
})
test('恢复回包必须对应原历史版本和单项/批量选择，不能沿用别的恢复结果',async()=>{
 const draftId=randomUUID(),hash='a'.repeat(64),selection={kind:'resources' as const,resources:[{kind:'page' as const,localId:'tickets'}]}
 const input={sessionId:'builder',draftId,requestId:randomUUID(),expectedRevision:0 as const,configurationRevision:1,configurationHash:hash,version:1,expectedHash:hash,selection}
 const plan={format:'teloa.business-setup-plan/v1',draftId,scope:'support',revision:1,configurationRevision:2,configurationHash:hash,contentId:randomUUID(),contentHash:hash,title:'工单',description:'恢复',resources:[],roleEdits:[],rejected:[],state:'draft',updatedAt:'2026-11-08T00:00:00Z',restoration:{sourceVersion:1,sourceHash:hash,selection,status:'customized'}}
 assert.deepEqual(await createBusinessBuilderApi(async()=>plan).setupRestore(input),plan)
 const {restoration:_,...legacy}=plan
 assert.deepEqual(await createBusinessBuilderApi(async()=>legacy).setupRestore({...input,selection:{kind:'all'}}),legacy)
 await assert.rejects(createBusinessBuilderApi(async()=>legacy).setupRestore(input),{code:'teloa/invalid-host-response'})
 for(const change of [{sourceVersion:2},{sourceHash:'b'.repeat(64)},{selection:{kind:'all'}}])await assert.rejects(createBusinessBuilderApi(async()=>({...plan,restoration:{...plan.restoration,...change}})).setupRestore(input),{code:'teloa/invalid-host-response'})
})
