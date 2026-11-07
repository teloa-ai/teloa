import test from 'node:test'
import assert from 'node:assert/strict'
import {createMarketModuleCatalogHandler} from '../src/market-module-catalog.ts'
import {pageFixture} from '../../contract/tests/fixtures/market-module-catalog.ts'
test('模块来源接口只接受本人固定参数，校验发生在服务取得前，连接变化后不返回旧本人结果',async()=>{
 let reads=0,current=true
 const handler=createMarketModuleCatalogHandler('owner',async()=>{reads++;return {listModules:async(actor,request)=>{assert.deepEqual(actor,{ownerId:'owner',kind:'human'});assert.equal(request.limit,100);current=false;return pageFixture}}})
 await assert.rejects(handler({ownerId:'other'}));assert.equal(reads,0)
 await assert.rejects(handler({},()=>{if(!current)throw Error('connection changed')}),/connection changed/)
 assert.equal(reads,1)
})
