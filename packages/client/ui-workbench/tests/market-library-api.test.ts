import test from 'node:test'
import assert from 'node:assert/strict'
import {randomUUID} from 'node:crypto'
import {createMarketLibraryApi} from '../src/client/market-library-api.ts'
import {readMarketLibraryInstall,readMarketLibraryInstallRequest,type MarketLibraryEntry,type MarketLibraryInspection} from '@teloa/contract'
const target={contentId:randomUUID(),contentHash:'a'.repeat(64)}
const entry:MarketLibraryEntry={id:randomUUID(),resourceKey:'b'.repeat(64),identity:{namespace:'example',name:'method'},kind:'skill',version:'1.0.0',artifactHash:'c'.repeat(64),title:'方法',source:{...target,resourceId:'method'},installedAt:'2026-11-08T12:00:00.000Z'}
const inspection=(installed:MarketLibraryEntry|null=null):MarketLibraryInspection=>({...target,items:[{localId:'alias',resourceKey:entry.resourceKey,identity:entry.identity!,kind:entry.kind,version:entry.version,artifactHash:entry.artifactHash,title:entry.title,installed}]})
const receipt=(input:unknown)=>{const request=readMarketLibraryInstall(input);return {...target,requestId:request.requestId,resources:[{localId:'alias',entry}],createdAt:entry.installedAt}}

test('并发分页共享资源库，采用变更复用已知安装；远端新增时继续分页，失败保留结果',async()=>{
 const another={...entry,id:randomUUID(),resourceKey:'d'.repeat(64),identity:{namespace:'example',name:'another'},installedAt:'2026-11-08T11:00:00.000Z'}
 const added={...entry,id:randomUUID(),resourceKey:'e'.repeat(64),identity:{namespace:'example',name:'added'},installedAt:'2026-11-08T13:00:00.000Z'}
 let fail=false,total=2
 const limits:number[]=[]
 const api=createMarketLibraryApi(async(_endpoint,input:any)=>{
  limits.push(input.limit)
  if(fail)throw Error('offline')
  if(input.cursor)return {items:total===2?[another]:[entry,another],nextCursor:null,total}
  const head=total===2?entry:added
  return {items:[head],nextCursor:head.id,total,configurationAdoptions:[],moduleAdoptions:[]}
 })
 const first=api.refreshCollection(),second=api.refreshCollection();assert.equal(first,second);assert.equal((await first).length,2)
 await api.refreshCollection();assert.deepEqual(limits,[100,100])
 api.invalidateAdoptions();assert.equal((await api.refreshCollection()).length,2);assert.deepEqual(limits,[100,100,1])
 assert.deepEqual(api.getCollectionSnapshot().moduleAdoptions,[])
 total=3;api.invalidateAdoptions()
 assert.deepEqual((await api.refreshCollection()).map(row=>row.id),[added.id,entry.id,another.id])
 assert.deepEqual(limits,[100,100,1,1,100])
 fail=true;await assert.rejects(api.refreshCollection(true),/offline/);assert.equal(api.getCollectionSnapshot().items?.length,3);assert.ok(api.getCollectionSnapshot().error)
 assert.equal(createMarketLibraryApi(async()=>null).getCollectionSnapshot().items,undefined)
})

test('资源库翻页期间变化、重复行及游标循环不能把不完整集合标为完整',async()=>{
 for(const scenario of ['changed','duplicate','missing']){
  const api=createMarketLibraryApi(async(_endpoint,input:any)=>input.cursor?{items:scenario==='missing'?[]:[entry],nextCursor:null,total:scenario==='changed'?3:2}:{items:[entry],nextCursor:entry.id,total:2})
  await assert.rejects(api.refreshCollection());assert.equal(api.getCollectionSnapshot().items,undefined)
 }
})

test('安装回执立即更新资源库缓存，迟到列表不覆盖新安装，也不重新请求全量目录',async()=>{
 let resolve!:(value:unknown)=>void,calls=0
 const api=createMarketLibraryApi(async(endpoint,input)=>endpoint.endsWith('/list')?(calls++,new Promise(done=>{resolve=done})):receipt(input))
 const reading=api.refreshCollection();await Promise.resolve();await api.install(target,['alias']);resolve({items:[],nextCursor:null,total:0});await reading
 assert.equal(api.getCollectionSnapshot().items?.[0]?.id,entry.id)
 await api.refreshCollection();assert.equal(calls,1)
})

test('固定内容读取合并且返回不重复读取；安装后迟到的未安装响应不能覆盖已确认事实',async()=>{
 let reads=0,resolve!:(value:unknown)=>void
 const api=createMarketLibraryApi(async(endpoint,input)=>endpoint.endsWith('/inspect')?(reads++,new Promise(done=>{resolve=done})):receipt(input))
 const first=api.refresh(target),second=api.refresh(target);assert.equal(first,second);await Promise.resolve()
 await api.install(target,['alias']);resolve(inspection());await first
 assert.equal(api.getSnapshot(target).value?.items[0]?.installed?.id,entry.id)
 await api.refresh(target);assert.equal(reads,1)
})

test('刷新失败保留当前状态，另一个本人连接不借用该缓存',async()=>{
 let fail=false
 const api=createMarketLibraryApi(async()=>{if(fail)throw Error('offline');return inspection(entry)})
 await api.refresh(target);fail=true;await assert.rejects(api.refresh(target,true),/offline/)
 const state=api.getSnapshot(target);assert.equal(state.value?.items[0]?.installed?.id,entry.id);assert.ok(state.error);assert.equal(state.loading,false)
 const other=createMarketLibraryApi(async()=>inspection());assert.equal(other.getSnapshot(target).value,undefined)
})

test('别名来源的缓存共用同一安装事实；回执只能对应原模块清单',async()=>{
 const alternate={contentId:randomUUID(),contentHash:'d'.repeat(64)}
 const api=createMarketLibraryApi(async(endpoint,input)=>endpoint.endsWith('/inspect')?{...inspection(),...(input as object)}:receipt(input))
 await api.refresh(target);await api.refresh(alternate);await api.install(target,['alias'])
 assert.equal(api.getSnapshot(alternate).value?.items[0]?.installed?.id,entry.id)
 const bad=createMarketLibraryApi(async(_endpoint,input)=>({...receipt(input),resources:[{localId:'different',entry}]}))
 await assert.rejects(bad.install(target,['alias']),{code:'teloa/invalid-host-response'});assert.ok(bad.getStatus().pending)
})

test('明确拒绝允许重新选择，未知结果保留原请求；日志写入失败不发送安装',async()=>{
 let calls=0,saved:string|null=null
 const journal={read:()=>saved,write:(value:string)=>{saved=value},clear:()=>{saved=null}}
 const api=createMarketLibraryApi(async()=>{calls++;throw Object.assign(Error('changed'),{rejected:true,code:'teloa/source-unavailable'})},journal)
 await assert.rejects(api.install(target,['alias']),{code:'teloa/source-unavailable'});assert.equal(api.getStatus().pending,undefined);assert.equal(saved,null)
 const offline=createMarketLibraryApi(async()=>{calls++;throw Error('lost')},journal)
 await assert.rejects(offline.install(target,['alias']),/lost/);assert.ok(saved)
 assert.throws(()=>offline.install(target,['alias']),{code:'teloa/conflict'})
 const blocked=createMarketLibraryApi(async()=>{calls++;return inspection()}, {read:()=>null,write:()=>{throw Error('disk full')},clear:()=>{}})
 assert.throws(()=>blocked.install(target,['alias']),/disk full/);assert.equal(calls,2)
})

test('批次全部核对后才更新缓存，浏览器连接失效仍保留原请求',async()=>{
 const alternate={contentId:randomUUID(),contentHash:'d'.repeat(64)},second={...entry,id:randomUUID(),resourceKey:'e'.repeat(64),source:{...alternate,resourceId:'method'}}
 const requested=[{...target,resourceIds:['alias']},{...alternate,resourceIds:['alias']}]
 let saved:string|null=null,stage='forbidden'
 const journal={read:()=>saved,write:(value:string)=>{saved=value},clear:()=>{saved=null}}
 const api=createMarketLibraryApi(async(endpoint,input)=>{
  if(endpoint==='market-library/list')return {items:[],nextCursor:null,total:0}
  if(endpoint==='market-library/inspect')return (input as typeof target).contentId===target.contentId?inspection():{...alternate,items:[{...inspection().items[0],resourceKey:second.resourceKey}]}
  if(stage==='forbidden')throw Object.assign(Error('browser changed'),{rejected:true,code:'teloa/forbidden',details:{reason:'market-install-result-unconfirmed'}})
  const request=readMarketLibraryInstallRequest(input);assert.ok('targets'in request)
  return {requestId:request.requestId,createdAt:entry.installedAt,targets:request.targets.map(({resourceIds:[localId],...pin})=>({
   ...pin,resources:[{localId,entry:pin.contentId===target.contentId||stage==='mismatch'?entry:second}],
  }))}
 },journal)
 await Promise.all([api.refreshCollection(),api.refresh(target),api.refresh(alternate)])
 await assert.rejects(api.installBatch(requested),{code:'teloa/forbidden'})
 const original=saved;assert.ok(original)
 stage='mismatch';await assert.rejects(api.retry(),{code:'teloa/invalid-host-response'})
 assert.deepEqual(api.getCollectionSnapshot().items,[])
 assert.equal(api.getSnapshot(target).value?.items[0]?.installed,null)
 assert.equal(saved,original)
 stage='success';await api.retry()
 assert.equal(saved,null);assert.equal(api.getCollectionSnapshot().items?.length,2)
})
