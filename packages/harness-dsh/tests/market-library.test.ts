import test from 'node:test'
import assert from 'node:assert/strict'
import {randomUUID} from 'node:crypto'
import {readFile} from 'node:fs/promises'
import {WorkError} from '@teloa/contract'
import {createMarketLibraryHandler} from '../src/market-library.ts'

test('资源库接口拒绝伪造本人、团队或授权字段，在取得服务前验证请求',async()=>{
 let gets=0
 const handler=createMarketLibraryHandler('owner',async()=>{gets++;return {} as never})
 for(const input of [{ownerId:'other'},{scope:'soc'},{roleId:randomUUID()},{grant:true}])await assert.rejects(handler('market-library/install',{requestId:randomUUID(),contentId:randomUUID(),contentHash:'a'.repeat(64),resourceIds:['method'],...input}),{code:'teloa/invalid-input'})
 assert.equal(gets,0)
 await assert.rejects(handler('market-library/unknown',{}),{code:'teloa/not-found'})
})

test('当前浏览器在服务取得后改变时不执行安装；正式注册不进入通用模型端点',async()=>{
 let active=true,writes=0
 const handler=createMarketLibraryHandler('owner',async()=>{active=false;return {install:async()=>{writes++}} as never})
 await assert.rejects(handler('market-library/install',{requestId:randomUUID(),contentId:randomUUID(),contentHash:'a'.repeat(64),resourceIds:['method']},()=>{if(!active)throw new WorkError('teloa/forbidden','changed')}),{code:'teloa/forbidden'})
 assert.equal(writes,0)
 const source=await readFile(new URL('../src/index.ts',import.meta.url),'utf8')
 const endpoints=source.slice(source.indexOf('const endpointSet='),source.indexOf('\n',source.indexOf('const endpointSet=')))
 assert.doesNotMatch(endpoints,/marketLibraryEndpoints/)
 const browser=source.slice(source.indexOf('if((marketLibraryEndpoints as readonly string[]).includes(endpoint))'))
 assert.match(browser.slice(0,550),/peer!==connection\.browserPeer/)
 assert.match(browser.slice(0,550),/marketLibraryHandler\(endpoint,payload,assertCurrent\)/)
})
