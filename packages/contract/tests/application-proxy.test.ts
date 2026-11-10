import test from 'node:test'
import assert from 'node:assert/strict'
import {randomUUID} from 'node:crypto'
import {readApplicationProxy,readApplicationProxyCredential} from '../src/application-proxy.ts'
import {readApplicationConnection,applicationConnectionExecutionIdentity} from '../src/application-access.ts'

test('代理配置只保存固定端点及独立网络范围，不允许密钥、路径或任意选项',()=>{
 assert.deepEqual(readApplicationProxy({url:'HTTP://localhost:7890/',network:'private'}),{url:'http://localhost:7890',network:'private'})
 assert.deepEqual(readApplicationProxy({url:'https://proxy.example:443',network:'public'}),{url:'https://proxy.example',network:'public'})
 for(const url of ['http://proxy.example','https://user:secret@proxy.example','https://@proxy.example/a','https://proxy.example/a/..','https://proxy.example/?token=secret','https://proxy.example/#secret','socks5://proxy.example:1080','https://proxy.example/path','https://proxy.example\\other','https://proxy.example/%2e','https://proxy.example\n'])assert.throws(()=>readApplicationProxy({url,network:'public'}),{code:'teloa/invalid-input'})
 for(const extra of [{username:'user'},{password:'secret'},{headers:{}},{rejectUnauthorized:false},{noProxy:'*'},{network:'auto'},{tls:{caBundle:'-----BEGIN CERTIFICATE-----\nYWJjZA==\n-----END CERTIFICATE-----'}}])assert.throws(()=>readApplicationProxy({url:'http://localhost:7890',network:'private',...extra}),{code:'teloa/invalid-input'})
})
test('代理属于连接执行身份；旧连接不自动继承代理',()=>{
 const original={id:randomUUID(),version:1,libraryEntryId:randomUUID(),name:'日志',environment:'内网',baseUrl:'https://127.0.0.1:8089',network:'private',state:'active',definition:{format:'teloa.application/v1',identity:{namespace:'example.apps',name:'logs'},version:'1.0.0',title:'日志',description:'读取日志',authentication:{kind:'none'},capabilities:{kind:'http',operations:[],restrictedHttp:true},companionSkills:[]}}
 const plain=readApplicationConnection(original),proxied=readApplicationConnection({...original,proxy:{url:'http://localhost:7890',network:'private'}})
 assert.deepEqual(plain,original);assert.notDeepEqual(applicationConnectionExecutionIdentity(plain),applicationConnectionExecutionIdentity(proxied))
 assert.deepEqual(applicationConnectionExecutionIdentity(proxied),applicationConnectionExecutionIdentity({...proxied,name:'更名',authorizationVersion:1,version:2}))
})

test('代理 Basic 账号是固定连接配置，密码只允许进入独立材料；状态仅返回元数据',()=>{
 const proxy={url:'https://proxy.example',network:'public',authentication:{kind:'basic',username:'proxy-user'}}
 assert.deepEqual(readApplicationProxy(proxy),proxy)
 for(const authentication of [{kind:'basic',username:'a:b'},{kind:'basic',username:'a\nb'},{kind:'basic',username:'u',password:'secret'},{kind:'bearer',username:'u'},{kind:'basic',username:''}])assert.throws(()=>readApplicationProxy({...proxy,authentication}),{code:'teloa/invalid-input'})
 const record={connectionId:randomUUID(),username:'proxy-user',version:2,materialRevision:1,state:'confirmed'}
 assert.deepEqual(readApplicationProxyCredential(record),record)
 for(const patch of [{password:'secret'},{materialId:randomUUID()},{materialRevision:3},{state:'active'},{version:0}])assert.throws(()=>readApplicationProxyCredential({...record,...patch}),{code:'teloa/invalid-input'})
})
