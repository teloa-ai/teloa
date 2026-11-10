import test from 'node:test'
import assert from 'node:assert/strict'
import {randomUUID} from 'node:crypto'
import {createServer as httpServer,type ServerResponse} from 'node:http'
import {createServer as httpsServer} from 'node:https'
import {setTimeout as delay} from 'node:timers/promises'
import {readApplicationConnection,type ApplicationConnection,WorkError} from '@teloa/contract'
import {createApplicationHttpTransport,applicationHttpResponse} from '../src/application-http.ts'
import {applicationProxyServer} from './fixtures/application-proxy-server.ts'
import {applicationTestCertificate} from './fixtures/application-tls-certificate.ts'

const connection=(baseUrl:string,proxy:ApplicationConnection['proxy']):ApplicationConnection=>readApplicationConnection({id:randomUUID(),version:1,libraryEntryId:randomUUID(),name:'代理验收',environment:'验收',baseUrl,network:'private',proxy,state:'active',definition:{format:'teloa.application/v1',identity:{namespace:'example.apps',name:'proxy'},version:'1.0.0',title:'代理验收',description:'读取测试响应',authentication:{kind:'none'},capabilities:{kind:'http',operations:[],restrictedHttp:true},companionSkills:[]}})
const waitFor=async(check:()=>boolean)=>{const end=Date.now()+4000;while(!check()){if(Date.now()>end)throw Error('未观察到代理状态');await delay(10)}}

test('代理按固定私网名称转发，隔离身份并复用隧道；不发送业务密钥到 CONNECT 或回退直连',async t=>{
 const proxy=await applicationProxyServer(),transport=createApplicationHttpTransport(),received:{auth:string;host:string;path:string;port:number}[]=[]
 const server=httpServer((req,res)=>{received.push({auth:req.headers.authorization!,host:req.headers.host!,path:req.url!,port:req.socket.remotePort!});res.writeHead(req.url==='/redirect'?302:200,{'content-type':'text/plain',...(req.url==='/redirect'?{location:'/secret'}:{})});res.end('ok')})
 await new Promise<void>(resolve=>server.listen(0,'127.0.0.1',resolve));const port=(server.address() as {port:number}).port
 proxy.targets.set('proxy-only.invalid:8089',{host:'127.0.0.1',port});proxy.targets.set('127.0.0.1:'+port,{host:'127.0.0.1',port})
 t.after(async()=>{transport.dispose();await proxy.close();server.closeAllConnections();await new Promise<void>(resolve=>server.close(()=>resolve()))})
 const c=connection('http://proxy-only.invalid:8089',{url:proxy.url,network:'private'})
 const request=(target=c,identity='employee-a:1',path='/',beforeSend?:()=>Promise<void>)=>transport.request(target,{url:new URL(path,target.baseUrl),method:'GET',headers:{authorization:'Bearer test-secret'}},AbortSignal.timeout(5000),identity,beforeSend)
 for(const identity of ['employee-a:1','employee-a:1','employee-b:1','employee-a:2'])assert.equal(await(await request(c,identity)).text(),'ok')
 assert.equal(proxy.requests.length,3);assert.equal(received[0]!.port,received[1]!.port);assert.notEqual(received[0]!.port,received[2]!.port)
 assert.ok(received.every(row=>row.host==='proxy-only.invalid:8089'&&row.auth==='Bearer test-secret'))
 assert.ok(proxy.requests.every(row=>row.authority==='proxy-only.invalid:8089'&&!row.headers.authorization&&!row.headers['proxy-authorization']))
 await assert.rejects(request(c,'revoked','/',async()=>{throw new WorkError('teloa/forbidden','已撤权')}),{code:'teloa/forbidden'});assert.equal(received.length,4)
 await assert.rejects(applicationHttpResponse(await request(c,'employee-a:1','/redirect'),{}),{code:'teloa/forbidden'});assert.equal(received.filter(row=>row.path==='/secret').length,0)
 const count=received.length
 for(const status of [302,407,502]){proxy.setStatus(status);await assert.rejects(request(connection('http://127.0.0.1:'+port,c.proxy)),{code:'teloa/dependency-unavailable'})}
 assert.equal(received.length,count,'代理错误未绕过代理直连可达的源站')
 // 目标与代理各自独立检查网络范围，不能借内网代理越过公网目标限制。
 const before=proxy.requests.length
 await assert.rejects(request({...connection('https://127.0.0.1:'+port,c.proxy),network:'public'}),{code:'teloa/forbidden'})
 await assert.rejects(request({...c,id:randomUUID(),proxy:{url:proxy.url.replace('http:','https:'),network:'public'}}),{code:'teloa/forbidden'})
 assert.equal(proxy.requests.length,before)
 await assert.rejects(transport.request(c,{url:new URL('http://other.invalid/'),method:'GET',headers:{}},AbortSignal.timeout(5000),'employee-a:1'),{code:'teloa/forbidden'})
})

test('HTTPS 代理和服务独立校验证书及主机名，不能互相借用信任',async t=>{
 const proxyCert=await applicationTestCertificate(t),targetCert=await applicationTestCertificate(t,'DNS:proxy-only.invalid'),wrongCert=await applicationTestCertificate(t,'DNS:other.invalid'),proxy=await applicationProxyServer(proxyCert),transport=createApplicationHttpTransport()
 let count=0;const server=httpsServer(targetCert,(_req,res)=>{count++;res.end('ok')}),wrong=httpsServer(wrongCert,(_req,res)=>{count++;res.end('wrong')})
 await Promise.all([new Promise<void>(resolve=>server.listen(0,'127.0.0.1',resolve)),new Promise<void>(resolve=>wrong.listen(0,'127.0.0.1',resolve))])
 proxy.targets.set('proxy-only.invalid:443',{host:'127.0.0.1',port:(server.address() as {port:number}).port})
 proxy.targets.set('wrong.invalid:443',{host:'127.0.0.1',port:(wrong.address() as {port:number}).port})
 t.after(async()=>{transport.dispose();await proxy.close();server.closeAllConnections();wrong.closeAllConnections();await Promise.all([new Promise<void>(resolve=>server.close(()=>resolve())),new Promise<void>(resolve=>wrong.close(()=>resolve()))])})
 const c={...connection('https://proxy-only.invalid',{url:proxy.url,network:'private',tls:{caBundle:proxyCert.cert}}),tls:{caBundle:targetCert.cert}}
 const request=(target:ApplicationConnection)=>transport.request(target,{url:new URL(target.baseUrl),method:'GET',headers:{authorization:'Bearer protected'}},AbortSignal.timeout(5000),'employee-a')
 assert.equal(await(await request(c)).text(),'ok');assert.equal(await(await request(c)).text(),'ok');assert.equal(proxy.requests.length,1)
 const {tls:_,...withoutTrust}=c
 await assert.rejects(request({...withoutTrust,id:randomUUID()}));assert.equal(count,2)
 const before=proxy.requests.length;await assert.rejects(request({...c,id:randomUUID(),proxy:{url:proxy.url,network:'private'}}));assert.equal(proxy.requests.length,before)
 await assert.rejects(request({...c,id:randomUUID(),baseUrl:'https://wrong.invalid',tls:{caBundle:wrongCert.cert}}),{code:'ERR_TLS_CERT_ALTNAME_INVALID'});assert.equal(count,2)
 await assert.rejects(request({...c,id:randomUUID(),proxy:{url:proxy.url.replace('127.0.0.1','localhost'),network:'private',tls:{caBundle:proxyCert.cert}}}));assert.equal(count,2)
})

test('代理握手等待中取消或释放执行器会关闭套接字',async t=>{
 const proxy=await applicationProxyServer(),transport=createApplicationHttpTransport(),c=connection('http://proxy-only.invalid:8089',{url:proxy.url,network:'private'})
 t.after(async()=>{transport.dispose();await proxy.close()});proxy.setHold(true)
 const request=(signal:AbortSignal)=>transport.request(c,{url:new URL(c.baseUrl),method:'GET',headers:{authorization:'Bearer protected'}},signal,'employee-a')
 const cancelled=new AbortController(),first=request(cancelled.signal);void first.catch(()=>{});await waitFor(()=>proxy.requests.length===1);cancelled.abort();await assert.rejects(first);await waitFor(()=>proxy.socketCount===0)
 const second=request(AbortSignal.timeout(5000));void second.catch(()=>{});await waitFor(()=>proxy.requests.length===2);transport.dispose();await assert.rejects(second);await waitFor(()=>proxy.socketCount===0)
})

test('代理连接池排队后复核授权，第五个请求撤权后不发送密钥或正文',async t=>{
 const proxy=await applicationProxyServer(),transport=createApplicationHttpTransport(),waiting:ServerResponse[]=[]
 let received=0,allowed=true,checks=0
 const server=httpServer((req,res)=>{req.resume();received++;waiting.push(res)})
 await new Promise<void>(resolve=>server.listen(0,'127.0.0.1',resolve));proxy.targets.set('proxy-only.invalid:8089',{host:'127.0.0.1',port:(server.address() as {port:number}).port})
 t.after(async()=>{transport.dispose();await proxy.close();server.closeAllConnections();await new Promise<void>(resolve=>server.close(()=>resolve()))})
 const c=connection('http://proxy-only.invalid:8089',{url:proxy.url,network:'private'}),signal=AbortSignal.timeout(5000),request={url:new URL(c.baseUrl),method:'POST',headers:{authorization:'Bearer queue-secret'},body:'protected-body'}
 const first=Array.from({length:4},()=>transport.request(c,request,signal,'employee-a').then(response=>response.text()))
 await waitFor(()=>waiting.length===4)
 const pending=transport.request(c,request,signal,'employee-a',async()=>{checks++;if(!allowed)throw new WorkError('teloa/forbidden','已撤权')}),denied=assert.rejects(pending,{code:'teloa/forbidden'})
 assert.equal(checks,0);allowed=false;for(const response of waiting)response.end('ok')
 await Promise.all([...first,denied]);assert.equal(checks,1);assert.equal(received,4);assert.equal(proxy.requests.length,4)
})

test('公网目标通过代理连接固定 IP，TLS 主机名仍按原目标验证',async t=>{
 const cert=await applicationTestCertificate(t,'IP:8.8.8.8'),proxy=await applicationProxyServer(),transport=createApplicationHttpTransport(),server=httpsServer(cert,(_req,res)=>res.end('ok'))
 await new Promise<void>(resolve=>server.listen(0,'127.0.0.1',resolve));proxy.targets.set('8.8.8.8:443',{host:'127.0.0.1',port:(server.address() as {port:number}).port})
 t.after(async()=>{transport.dispose();await proxy.close();server.closeAllConnections();await new Promise<void>(resolve=>server.close(()=>resolve()))})
 const c={...connection('https://8.8.8.8',{url:proxy.url,network:'private'}),network:'public' as const,tls:{caBundle:cert.cert}}
 assert.equal(await(await transport.request(c,{url:new URL(c.baseUrl),method:'GET',headers:{}},AbortSignal.timeout(5000),'employee-a')).text(),'ok')
 assert.equal(proxy.requests[0]!.authority,'8.8.8.8:443')
})

test('代理认证在 CONNECT 前和业务发送前复核；不把密码带给源站或无认证连接',async t=>{
 const proxy=await applicationProxyServer(),transport=createApplicationHttpTransport();let received=0
 const server=httpServer((req,res)=>{received++;assert.equal(req.headers['proxy-authorization'],undefined);res.end('ok')})
 await new Promise<void>(resolve=>server.listen(0,'127.0.0.1',resolve));proxy.targets.set('proxy-only.invalid:8089',{host:'127.0.0.1',port:(server.address() as {port:number}).port})
 t.after(async()=>{transport.dispose();await proxy.close();server.closeAllConnections();await new Promise<void>(resolve=>server.close(()=>resolve()))})
 const c=connection('http://proxy-only.invalid:8089',{url:proxy.url,network:'private',authentication:{kind:'basic',username:'proxy-user'}}),authorization='Basic '+Buffer.from('proxy-user:proxy-secret').toString('base64'),request={url:new URL(c.baseUrl),method:'GET',headers:{authorization:'Bearer business-secret'}},signal=AbortSignal.timeout(5000)
 proxy.requireAuthorization(authorization)
 await assert.rejects(transport.request(c,request,signal,'employee-a'),{code:'teloa/forbidden'})
 await assert.rejects(transport.request(c,request,signal,'employee-a',undefined,{authorization,materialId:'proxy-material-1',recheck:async()=>{throw new WorkError('teloa/forbidden','代理已撤销')}}),{code:'teloa/forbidden'});assert.equal(proxy.requests.length,0)
 const cancel=new AbortController();let started!:()=>void;const checking=new Promise<void>(resolve=>{started=resolve})
 const pending=transport.request(c,request,cancel.signal,'cancelled-guard',undefined,{authorization,materialId:'proxy-material-1',recheck:async()=>{started();await new Promise(()=>{})}});void pending.catch(()=>{})
 await checking;cancel.abort();await assert.rejects(pending);assert.equal(proxy.requests.length,0,'复核等待中取消不发送代理密码')
 let checks=0
 await assert.rejects(transport.request(c,request,signal,'employee-b',undefined,{authorization,materialId:'proxy-material-1',recheck:async()=>{if(++checks===2)throw new WorkError('teloa/forbidden','握手后撤销')}}),{code:'teloa/forbidden'})
 assert.equal(checks,2);assert.equal(proxy.requests.length,1);assert.equal(received,0)
 const result=await transport.request(c,request,signal,'employee-c',undefined,{authorization,materialId:'proxy-material-1',recheck:async()=>{}});assert.equal(await result.text(),'ok');assert.equal(received,1)
 const {authentication:_,...withoutAuthentication}=c.proxy!
 await assert.rejects(transport.request({...c,id:randomUUID(),proxy:withoutAuthentication},request,signal,'employee-a',undefined,{authorization,materialId:'proxy-material-1',recheck:async()=>{}}),{code:'teloa/forbidden'})
})
