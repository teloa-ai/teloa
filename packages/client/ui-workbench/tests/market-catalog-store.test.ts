import test from 'node:test'
import assert from 'node:assert/strict'
import {randomUUID} from 'node:crypto'
import {readMarketCatalogEntry,emptyMarketCatalogCounts} from '@teloa/contract'
import {catalogEntry,solutionEntry} from './market-catalog-fixture.ts'
import {marketCatalogStore} from '../src/client/market-catalog-store.ts'
import {createMarketCatalogApi,loadCatalogListing,type MarketCatalogItem,type MarketCatalogListing} from '../src/client/market-catalog-api.ts'

const item=(index=0):MarketCatalogItem=>({entry:readMarketCatalogEntry({...catalogEntry(),id:'example.skill-'+index}),artifact:{files:[{path:'SKILL.md',size:1,sha256:'a'.repeat(64)}],treeHash:'b'.repeat(64)},addedContentId:null,addedRoleId:null,secretGroup:null})
const page=(items:MarketCatalogItem[]=[item()],extra:Partial<MarketCatalogListing>={}):MarketCatalogListing=>({catalogVersion:'test-1',revision:'c'.repeat(64),items,nextCursor:null,counts:{...emptyMarketCatalogCounts(),skill:items.length},skipped:{unknownKind:0,newerApp:0},...extra})
const deferred=<T>()=>{let resolve!:(value:T)=>void,reject!:(error:unknown)=>void;const promise=new Promise<T>((a,b)=>{resolve=a;reject=b});return {promise,resolve,reject}}

test('客户端读取固定包摘要，拒绝把身份摘要扩成安装或授权事实',async()=>{
 const summary={contentHash:'e'.repeat(64),identity:{namespace:'example',name:'team'}},team={...item(),entry:readMarketCatalogEntry(solutionEntry()),packageSummary:summary}
 assert.deepEqual((await createMarketCatalogApi(async()=>page([team])).list()).items[0]?.packageSummary,summary)
 for(const invalid of [{...team,packageSummary:{...summary,installed:true}},{...team,packageSummary:{...summary,contentHash:'bad'}},{...team,entry:catalogEntry()}])await assert.rejects(createMarketCatalogApi(async()=>({...page(),items:[invalid]})).list(),/格式不正确/)
})

test('目录读取共享完整分页、详情返回复用；刷新失败保留旧内容，其他本人端口不共享',async()=>{
 const first=deferred<MarketCatalogListing>();let calls=0,fail=false
 const api={list:async()=>{calls++;if(fail)throw Error('offline');return first.promise}},store=marketCatalogStore(api)
 assert.equal(marketCatalogStore(api),store)
 const one=store.refresh(),two=store.refresh();assert.equal(one,two);assert.equal(calls,1)
 first.resolve(page());await one
 await store.refresh();assert.equal(calls,1)
 fail=true;await assert.rejects(store.refresh(true),/offline/)
 assert.equal(store.getSnapshot().listing?.items.length,1);assert.equal(store.getSnapshot().loading,false);assert.ok(store.getSnapshot().error)
 const other=marketCatalogStore({list:async()=>page([])});assert.equal(other.getSnapshot().listing,undefined);await other.refresh();assert.equal(other.getSnapshot().listing?.items.length,0)
})

test('读取期间添加的固定工件不被迟到回包覆盖；后续权威刷新可撤销关联，另一版本不套用旧回执',async()=>{
 let pending=deferred<MarketCatalogListing>()
 const store=marketCatalogStore({list:()=>pending.promise}),source=item(),contentId=randomUUID(),reading=store.refresh()
 store.recordContent(source,contentId);pending.resolve(page());await reading
 assert.equal(store.getSnapshot().listing?.items[0]?.addedContentId,contentId)
 pending=deferred();const refresh=store.refresh(true);pending.resolve(page());await refresh
 assert.equal(store.getSnapshot().listing?.items[0]?.addedContentId,null,'下一次读取为准，不永久保留已删除内容的旧关联')
 pending=deferred();const changed=store.refresh(true);store.recordContent(source,contentId)
 pending.resolve(page([{...source,artifact:{...source.artifact!,treeHash:'d'.repeat(64)}}]));await changed
 assert.equal(store.getSnapshot().listing?.items[0]?.addedContentId,null)
 store.recordContent({...source,artifact:null},contentId);assert.equal(store.getSnapshot().listing?.items[0]?.addedContentId,null)
})

test('超时后的明确重试开启新读取，迟到的旧结果不能覆盖新目录',async()=>{
 const old=deferred<MarketCatalogListing>(),current=deferred<MarketCatalogListing>();let reads=0
 const store=marketCatalogStore({list:()=>++reads===1?old.promise:current.promise}),first=store.refresh(),retry=store.refresh(true,true)
 assert.equal(reads,2);current.resolve(page([item(2)]));await retry
 old.resolve(page([item(1)]));await first
 assert.equal(store.getSnapshot().listing?.items[0]?.entry.id,'example.skill-2')
 await store.refresh();assert.equal(reads,2)
})

test('全目录可超过一千项；跨页修订、数量和重复条目变化均拒绝，不发布混合页',async()=>{
 const items=Array.from({length:1051},(_,i)=>item(i));let calls=0
 const api={list:async(input?:{cursor?:string})=>{calls++;const offset=Number(input?.cursor??0);return page(items.slice(offset,offset+50),{counts:{...emptyMarketCatalogCounts(),skill:items.length},nextCursor:offset+50<items.length?String(offset+50):null})}}
 assert.equal((await loadCatalogListing(api)).items.length,1051);assert.equal(calls,22)
 for(const extra of [{revision:'d'.repeat(64)},{counts:emptyMarketCatalogCounts()},{skipped:{unknownKind:1,newerApp:0}},{items:[item()]}]){
  let index=0;const store=marketCatalogStore({list:async()=>++index===1?page([item()],{nextCursor:'next'}):page([item(1)],extra)})
  await assert.rejects(store.refresh(),/source-unavailable/);assert.equal(store.getSnapshot().listing,undefined)
 }
})

test('新修订和固定模块关联严格校验，旧宿主不带可选字段仍可读取',async()=>{
 const value=page([{...item(),moduleKey:'d'.repeat(64)}])
 const parsed=await createMarketCatalogApi(async()=>value).list();assert.equal(parsed.revision,value.revision);assert.equal(parsed.items[0]?.moduleKey,'d'.repeat(64))
 for(const broken of [{...value,revision:'unknown'},{...value,items:[{...item(),moduleKey:'name'}]},{...value,items:[{...item(),moduleKey:'d'.repeat(64),extra:1}]}])await assert.rejects(createMarketCatalogApi(async()=>broken).list(),/格式不正确/)
 const {revision:_,...old}=page();assert.equal((await createMarketCatalogApi(async()=>old).list()).revision,undefined)
})
