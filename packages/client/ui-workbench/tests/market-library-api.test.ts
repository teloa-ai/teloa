import test from 'node:test'
import assert from 'node:assert/strict'
import {randomUUID} from 'node:crypto'
import {createMarketLibraryApi} from '../src/client/market-library-api.ts'
import {readMarketLibraryInstall,type MarketLibraryEntry,type MarketLibraryInspection} from '@teloa/contract'
const target={contentId:randomUUID(),contentHash:'a'.repeat(64)}
const entry:MarketLibraryEntry={id:randomUUID(),resourceKey:'b'.repeat(64),identity:{namespace:'example',name:'method'},kind:'skill',version:'1.0.0',artifactHash:'c'.repeat(64),title:'方法',source:{...target,resourceId:'method'},installedAt:'2026-11-08T12:00:00.000Z'}
const inspection=(installed:MarketLibraryEntry|null=null):MarketLibraryInspection=>({...target,items:[{localId:'alias',resourceKey:entry.resourceKey,identity:entry.identity!,kind:entry.kind,version:entry.version,artifactHash:entry.artifactHash,title:entry.title,installed}]})
const receipt=(input:unknown)=>{const request=readMarketLibraryInstall(input);return {...target,requestId:request.requestId,resources:[{localId:'alias',entry}],createdAt:entry.installedAt}}

test('完整资源库只加载一次且合并并发分页，分类返回复用缓存；失败不丢失记录',async()=>{
 const another={...entry,id:randomUUID(),resourceKey:'d'.repeat(64),identity:{namespace:'example',name:'another'}}
 let calls=0,fail=false
 const api=createMarketLibraryApi(async(_endpoint,input:any)=>{calls++;if(fail)throw Error('offline');return input.cursor?{items:[another],nextCursor:null,total:2}:{items:[entry],nextCursor:entry.id,total:2}})
 const first=api.refreshCollection(),second=api.refreshCollection();assert.equal(first,second);assert.equal((await first).length,2);assert.equal(calls,2)
 await api.refreshCollection();assert.equal(calls,2)
 fail=true;await assert.rejects(api.refreshCollection(true),/offline/);assert.equal(api.getCollectionSnapshot().items?.length,2);assert.ok(api.getCollectionSnapshot().error)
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
