import test from 'node:test'
import assert from 'node:assert/strict'
import {defaultMarketCategoryConfiguration,applyMarketCategoryChanges,readMarketCategoryMutation} from '@teloa/contract'
import {createMarketCategoryApi} from '../src/client/market-category-api.ts'
const category={key:'incident-review',label:'事件复盘',labels:{},description:'',order:0,enabled:true}
const changes=[{dimension:'functions' as const,kind:'save' as const,category}]
test('共享分类读取合并请求，保存后迟到的旧响应不能覆盖较新修订',async()=>{
 let reads=0,release!:(value:unknown)=>void
 const api=createMarketCategoryApi(async(endpoint,input)=>{
  if(endpoint.endsWith('/read')){reads++;return new Promise(resolve=>{release=resolve})}
  return applyMarketCategoryChanges(defaultMarketCategoryConfiguration(),readMarketCategoryMutation(input))
 })
 const first=api.refresh(),second=api.refresh();assert.equal(first,second)
 await Promise.resolve();await api.configure(changes,0)
 release(defaultMarketCategoryConfiguration());await first
 assert.equal(reads,1);assert.equal(api.getSnapshot().configuration.revision,1)
 assert.equal(api.getSnapshot().configuration.functions.find(row=>row.key===category.key)!.label,category.label)
 const late=api.refresh();await Promise.resolve();release(defaultMarketCategoryConfiguration());await late
 assert.equal(api.getSnapshot().configuration.revision,1);assert.equal(api.getSnapshot().loading,false)
})
test('保存回包丢失后沿原请求恢复；读失败保留现有列表并提供错误',async()=>{
 let journalValue:string|null=null,calls=0,stored=defaultMarketCategoryConfiguration()
 const journal={read:()=>journalValue,write:(value:string)=>{journalValue=value},clear:()=>{journalValue=null}}
 const requests:string[]=[]
 const call=async(endpoint:string,input:unknown)=>{
  if(endpoint.endsWith('/read'))throw Error('offline')
  const request=readMarketCategoryMutation(input);requests.push(request.requestId)
  if(++calls===1){stored=applyMarketCategoryChanges(stored,request);throw Error('response lost')}
  return stored
 }
 const original=createMarketCategoryApi(call,journal)
 await assert.rejects(original.configure(changes,0),/response lost/)
 const recovered=createMarketCategoryApi(call,journal)
 await recovered.retry();assert.equal(journalValue,null);assert.equal(requests[0],requests[1])
 await assert.rejects(recovered.refresh(),/offline/)
 assert.equal(recovered.getSnapshot().loaded,true);assert.equal(recovered.getSnapshot().configuration.revision,1);assert.ok(recovered.getSnapshot().error)
})
test('配置冲突不会覆盖新值，确认拒绝可重新编辑；另一个连接不共享缓存',async()=>{
 const api=createMarketCategoryApi(async()=>{throw Object.assign(Error('changed'),{code:'teloa/version-conflict',rejected:true})})
 await assert.rejects(api.configure(changes,0),{code:'teloa/version-conflict'})
 assert.equal(api.pending(),undefined)
 const independent=createMarketCategoryApi(async()=>defaultMarketCategoryConfiguration())
 assert.equal(independent.getSnapshot().loaded,false)
})
