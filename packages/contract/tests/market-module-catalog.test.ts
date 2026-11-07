import test from 'node:test'
import assert from 'node:assert/strict'
import {readMarketModuleCatalogRequest,readMarketModuleCatalogPage} from '../src/market-module-catalog.ts'
import {moduleFixture,pageFixture} from './fixtures/market-module-catalog.ts'
test('模块目录游标绑定快照，拒绝权限/身份参数与不完整响应',()=>{
 assert.deepEqual(readMarketModuleCatalogRequest({}),{limit:100})
 for(const request of [{cursor:'a'.repeat(64)},{limit:null},{limit:101},{ownerId:'other'},{roleId:'employee'},{grant:true}])assert.throws(()=>readMarketModuleCatalogRequest(request))
 assert.deepEqual(readMarketModuleCatalogPage(pageFixture),pageFixture)
 for(const patch of [{total:0},{nextCursor:'b'.repeat(64)},{items:[moduleFixture,moduleFixture]},{items:[{...moduleFixture,artifactHash:undefined}]},{items:[{...moduleFixture,source:{...moduleFixture.source,token:'secret'}}]},{items:[{...moduleFixture,via:{...moduleFixture.via,resourceId:'another'}}]}])assert.throws(()=>readMarketModuleCatalogPage({...pageFixture,...patch}))
})
