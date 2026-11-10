import test,{type TestContext} from 'node:test'
import assert from 'node:assert/strict'
import {randomUUID} from 'node:crypto'
import {WorkError,readApplicationConnection,encodedForms} from '@teloa/contract'
import {createApplicationHttpTransport} from '../src/application-http.ts'
import {applicationTestCertificate} from './fixtures/application-tls-certificate.ts'
import {applicationOAuthServer} from './fixtures/application-oauth-server.ts'
import {applicationProxyServer} from './fixtures/application-proxy-server.ts'

async function fixture(t:TestContext){
 const certificate=await applicationTestCertificate(t),server=await applicationOAuthServer(certificate),http=createApplicationHttpTransport();t.after(async()=>{http.dispose();await server.close()})
 const c=readApplicationConnection({id:randomUUID(),version:1,authorizationVersion:1,libraryEntryId:randomUUID(),name:'OAuth',environment:'验收',baseUrl:'https://application.invalid',network:'public',state:'active',oauth:{grant:'client_credentials',tokenEndpoint:server.url,network:'private',clientAuthentication:'client_secret_basic',tls:{caBundle:certificate.cert}},definition:{format:'teloa.application/v1',identity:{namespace:'example.apps',name:'oauth'},version:'1.0.0',title:'OAuth',description:'客户端凭据',authentication:{kind:'oauth2',scopes:['logs.read']},capabilities:{kind:'http',operations:[],restrictedHttp:true},companionSkills:[]}})
 const permit={clientId:'client:甲 +',clientSecret:'secret:+"/测试',credentialId:randomUUID(),materialId:randomUUID(),recheck:async()=>{}};server.accounts.set(permit.clientId,{secret:permit.clientSecret,scopes:['logs.read']})
 return {server,http,c,permit,resolve:(input=permit,signal=AbortSignal.timeout(5000))=>http.oauth!.resolve(c,input,signal)}
}
test('真实 OAuth 端点接受正确 Basic 编码，合并并发取令牌；改名复用，轮换与其他身份隔离',async t=>{
 const f=await fixture(t),tokens=await Promise.all(Array.from({length:8},()=>f.resolve()));assert.equal(f.server.requests.length,1);assert.equal(new Set(tokens.map(x=>x.accessToken)).size,1)
 assert.equal(f.server.requests[0]!.authorization,'Basic '+Buffer.from('client%3A%E7%94%B2+%2B:secret%3A%2B%22%2F%E6%B5%8B%E8%AF%95').toString('base64'))
 assert.equal(f.server.requests[0]!.body,'grant_type=client_credentials&scope=logs.read')
 f.c.version++;f.c.name='更名';assert.equal((await f.resolve()).accessToken,tokens[0]!.accessToken);assert.equal(f.server.requests.length,1)
 const rotated={...f.permit,clientSecret:'rotated-secret',materialId:randomUUID()};f.server.accounts.get(f.permit.clientId)!.secret=rotated.clientSecret;assert.notEqual((await f.resolve(rotated)).accessToken,tokens[0]!.accessToken)
 const other={...rotated,clientId:'other',credentialId:randomUUID()};f.server.accounts.set(other.clientId,{secret:other.clientSecret,scopes:['logs.read']});await f.resolve(other);assert.equal(f.server.requests.length,3)
 f.http.oauth!.invalidate(tokens[0]!.accessToken);await assert.rejects(f.resolve(),error=>{for(const value of encodedForms(f.permit.clientSecret))assert.equal(String(error).includes(value),false);return true});assert.equal(f.server.requests.length,4)
})
test('表单认证及代理沿固定配置；令牌服务证书不借用业务服务信任',async t=>{
 const f=await fixture(t),proxy=await applicationProxyServer();t.after(()=>proxy.close());proxy.targets.set(new URL(f.server.url).host,{host:'127.0.0.1',port:Number(new URL(f.server.url).port)})
 f.c.proxy={url:proxy.url,network:'private'};f.c.oauth!.clientAuthentication='client_secret_post';await f.resolve();assert.equal(f.server.requests[0]!.authorization,'');assert.equal(new URLSearchParams(f.server.requests[0]!.body).get('client_secret'),f.permit.clientSecret);assert.ok(proxy.requests.length>0)
 const untrusted={...f.c,oauth:{...f.c.oauth!}};delete untrusted.oauth.tls;await assert.rejects(f.http.oauth!.resolve(untrusted,f.permit,AbortSignal.timeout(5000)),{code:'teloa/dependency-unavailable'});assert.equal(f.server.requests.length,1)
})
test('未知有效期不缓存，过期重新取令牌；无效响应和重定向不重试、不回显密钥',async t=>{
 const f=await fixture(t);delete f.server.control.expiresIn;assert.notEqual((await f.resolve()).accessToken,(await f.resolve()).accessToken);assert.equal(f.server.requests.length,2)
 f.server.control.expiresIn=1;const first=await f.resolve();await new Promise(resolve=>setTimeout(resolve,920));assert.notEqual((await f.resolve()).accessToken,first.accessToken)
 const replies=[{status:302,body:f.permit.clientSecret,headers:{location:'https://other.invalid'}},{status:401,body:{error_description:f.permit.clientSecret}},{status:200,body:{access_token:'secret',token_type:'MAC'}},{status:200,body:{access_token:'invalid token',token_type:'Bearer'}},{status:200,body:{access_token:'good',token_type:'Bearer',expires_in:0}},{status:200,body:{access_token:'good',token_type:'Bearer',scope:'logs.read admin'}},{status:200,body:'x'.repeat(65537)},{status:200,body:'invalid JSON'}]
 for(const reply of replies){f.server.control.reply=reply;const before:number=f.server.requests.length;await assert.rejects(f.resolve({...f.permit,materialId:randomUUID()}),error=>{assert.equal((error as WorkError).code,'teloa/dependency-unavailable');assert.equal(String(error).includes(f.permit.clientSecret),false);return true});assert.equal(f.server.requests.length,before+1)}
})
test('撤权阻止使用缓存和迟到的令牌，取消一名等待者不取消另一名；释放后拒绝取令牌',async t=>{
 const f=await fixture(t);let entered!:()=>void,release!:()=>void;const ready=new Promise<void>(r=>{entered=r}),blocked=new Promise<void>(r=>{release=r});f.server.control.beforeReply=async()=>{entered();await blocked}
 const controller=new AbortController(),first=f.resolve(f.permit,controller.signal),rejected=assert.rejects(first),second=f.resolve();await ready;controller.abort();await rejected;release();await second;assert.equal(f.server.requests.length,1)
 const denied={...f.permit,recheck:async()=>{throw new WorkError('teloa/forbidden','授权已撤销')}};await assert.rejects(f.resolve(denied),{code:'teloa/forbidden'});assert.equal(f.server.requests.length,1)
 let allowed=true;f.server.control.beforeReply=async()=>{allowed=false};await assert.rejects(f.resolve({...f.permit,materialId:randomUUID(),recheck:async()=>{if(!allowed)throw new WorkError('teloa/forbidden','等待期间撤权')}}),{code:'teloa/forbidden'})
 // 全部等待者取消后，即使服务稍后发放令牌也不能进入缓存；下一次明确调用须重新交换。
 const gate=()=>{let enter!:()=>void,release!:()=>void;return {entered:new Promise<void>(r=>{enter=r}),blocked:new Promise<void>(r=>{release=r}),enter:()=>enter(),release:()=>release()}}
 const cancelled=gate(),cancel=new AbortController(),input={...f.permit,materialId:randomUUID()},before=f.server.requests.length
 f.server.control.beforeReply=async()=>{cancelled.enter();await cancelled.blocked}
 const waiting=f.resolve(input,cancel.signal),aborted=assert.rejects(waiting);await cancelled.entered;cancel.abort();await aborted;cancelled.release();delete f.server.control.beforeReply
 await f.resolve(input);assert.equal(f.server.requests.length,before+2)
 const disposing=gate();f.server.control.beforeReply=async()=>{disposing.enter();await disposing.blocked}
 const pending=f.resolve({...f.permit,materialId:randomUUID()}),stopped=assert.rejects(pending);await disposing.entered;f.http.dispose();await stopped;disposing.release()
 await assert.rejects(f.resolve(),{code:'teloa/dependency-unavailable'})
})
