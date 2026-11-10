import test from 'node:test'
import assert from 'node:assert/strict'
import {randomUUID} from 'node:crypto'
import {readApplicationTls,applicationTlsCertificates} from '../src/application-tls.ts'
import {readApplicationConnection,applicationConnectionExecutionIdentity} from '../src/application-access.ts'

// 此处只验证传输契约的 PEM 外形；真实 X.509 与 TLS 握手另有数据库、执行器回归。
const pem='-----BEGIN CERTIFICATE-----\nYWJjZA==\n-----END CERTIFICATE-----'
const base=()=>({id:randomUUID(),version:1,libraryEntryId:randomUUID(),name:'日志',environment:'内网',baseUrl:'https://127.0.0.1:8089',network:'private',state:'active',definition:{format:'teloa.application/v1',identity:{namespace:'example.apps',name:'logs'},version:'1.0.0',title:'日志',description:'读取日志',authentication:{kind:'none'},capabilities:{kind:'http',operations:[],restrictedHttp:true},companionSkills:[]}})
test('连接证书规范化、去重且保持连接身份的一部分，旧无证书连接继续读取',()=>{
 const tls=readApplicationTls({caBundle:'\n'+pem.replace(/\n/g,'\r\n')+'\n'+pem+'\n'})
 assert.deepEqual(tls,{caBundle:pem});assert.deepEqual(applicationTlsCertificates(tls),[pem])
 const original=base(),plain=readApplicationConnection(original),custom=readApplicationConnection({...original,tls})
 assert.deepEqual(plain,original);assert.notDeepEqual(applicationConnectionExecutionIdentity(plain),applicationConnectionExecutionIdentity(custom))
 assert.throws(()=>readApplicationConnection({...original,baseUrl:'http://127.0.0.1',tls}),{code:'teloa/invalid-input'})
})
test('连接只接受有界的公开证书，不允许私钥、主机名覆盖或关闭 TLS 校验',()=>{
 for(const value of [{},{caBundle:''},{caBundle:pem,key:'private'},{caBundle:pem,rejectUnauthorized:false},{caBundle:pem,servername:'other.example'},{caBundle:pem,checkServerIdentity:'ignore'},{caFile:'/host/private.pem'}])assert.throws(()=>readApplicationTls(value),{code:'teloa/invalid-input'})
 for(const caBundle of [pem+'\nPRIVATE VALUE','header\n'+pem,pem.replace('YWJjZA==','YWJjZ==='),pem.replace('YWJjZA==','YW JjZA=='),pem+'\n-----BEGIN PRIVATE KEY-----\nYWJjZA==\n-----END PRIVATE KEY-----',pem.repeat(17),'x'.repeat(65537)])assert.throws(()=>readApplicationTls({caBundle}),{code:'teloa/invalid-input'})
})
