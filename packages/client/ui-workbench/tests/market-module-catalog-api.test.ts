import test from 'node:test'
import assert from 'node:assert/strict'
import {createMarketModuleCatalogApi} from '../src/client/market-module-catalog-api.ts'
import {moduleFixture,pageFixture} from '../../../contract/tests/fixtures/market-module-catalog.ts'
test('完整远程模块读取合并并发、绑定快照，返回复用；失败保留旧索引且不跨本人连接',async()=>{
 let calls=0,fail=false
 const second={...moduleFixture,key:'f'.repeat(64),id:'second',via:{...moduleFixture.via,resourceId:'second'}}
 const api=createMarketModuleCatalogApi(async(_endpoint,input:any)=>{calls++;if(fail)throw Error('offline');if(input.cursor){assert.equal(input.revision,pageFixture.revision);return {...pageFixture,items:[second],total:2}}return {...pageFixture,nextCursor:moduleFixture.key,total:2}})
 const first=api.refresh();assert.equal(first,api.refresh());assert.equal((await first).length,2);assert.equal(calls,2)
 await api.refresh();assert.equal(calls,2)
 fail=true;await assert.rejects(api.refresh(true),/offline/);assert.equal(api.getSnapshot().items?.length,2)
 assert.ok(api.getSnapshot().error);assert.equal(createMarketModuleCatalogApi(async()=>null).getSnapshot().items,undefined)
})
test('目录修订变化、重复条目或缺页都不能展示成完整结果',async()=>{
 for(const mode of ['revision','duplicate','missing']){
  const api=createMarketModuleCatalogApi(async(_endpoint,input:any)=>input.cursor?{...pageFixture,revision:mode==='revision'?'f'.repeat(64):pageFixture.revision,items:mode==='missing'?[]:[moduleFixture],total:2}:{...pageFixture,nextCursor:moduleFixture.key,total:2})
  await assert.rejects(api.refresh());assert.equal(api.getSnapshot().items,undefined)
 }
})
