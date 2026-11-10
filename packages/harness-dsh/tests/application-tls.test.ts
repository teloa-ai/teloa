import test from 'node:test'
import assert from 'node:assert/strict'
import {randomUUID} from 'node:crypto'
import {createServer} from 'node:https'
import {getCACertificates} from 'node:tls'
import {readApplicationConnection,readApplicationTls,type ApplicationConnection} from '@teloa/contract'
import {validateApplicationTls} from '@teloa/backend'
import {createApplicationHttpTransport,applicationHttpResponse} from '../src/application-http.ts'
import {applicationTestCertificate} from './fixtures/application-tls-certificate.ts'

const connection=(baseUrl:string):ApplicationConnection=>readApplicationConnection({id:randomUUID(),version:1,libraryEntryId:randomUUID(),name:'内网服务',environment:'验收',baseUrl,network:'private',state:'active',definition:{format:'teloa.application/v1',identity:{namespace:'example.apps',name:'tls'},version:'1.0.0',title:'证书验收',description:'读取测试响应',authentication:{kind:'none'},capabilities:{kind:'http',operations:[],restrictedHttp:true},companionSkills:[]}})

test('自定义 CA 只用于指定连接；证书、主机名和身份隔离仍生效且不跟随重定向',async t=>{
 const certificate=await applicationTestCertificate(t),wrong=await applicationTestCertificate(t,'DNS:other.example'),defaults=getCACertificates('default'),transport=createApplicationHttpTransport()
 const requests:{path:string;port:number}[]=[],server=createServer(certificate,(req,res)=>{requests.push({path:req.url!,port:req.socket.remotePort!});res.writeHead(req.url==='/redirect'?302:200,{'content-type':'text/plain',...(req.url==='/redirect'?{location:'/secret'}:{})});res.end('ok')})
 const wrongServer=createServer(wrong,(_req,res)=>{assert.fail('错误主机名证书不能收到 HTTP 请求');res.end()})
 await Promise.all([new Promise<void>(resolve=>server.listen(0,'127.0.0.1',resolve)),new Promise<void>(resolve=>wrongServer.listen(0,'127.0.0.1',resolve))])
 t.after(async()=>{transport.dispose();server.closeAllConnections();wrongServer.closeAllConnections();await Promise.all([new Promise<void>(resolve=>server.close(()=>resolve())),new Promise<void>(resolve=>wrongServer.close(()=>resolve()))])})
 const c=connection('https://127.0.0.1:'+(server.address() as {port:number}).port),trusted={...c,tls:readApplicationTls({caBundle:certificate.cert})}
 const request=(target:ApplicationConnection,identity='employee-a:1',path='/')=>transport.request(target,{url:new URL(path,target.baseUrl),method:'GET',headers:{}},AbortSignal.timeout(5000),identity)
 await assert.rejects(request(c));assert.equal(requests.length,0)
 // 测试进程的错误环境配置也不能关闭此传输的证书校验；不改宿主或其他测试进程。
 const previous=process.env.NODE_TLS_REJECT_UNAUTHORIZED
 try{process.env.NODE_TLS_REJECT_UNAUTHORIZED='0';await assert.rejects(request({...c,id:randomUUID()}))}
 finally{if(previous===undefined)delete process.env.NODE_TLS_REJECT_UNAUTHORIZED;else process.env.NODE_TLS_REJECT_UNAUTHORIZED=previous}
 assert.equal(requests.length,0)
 // 不沿用缺少证书的旧连接配置；实际保存口也要求新建连接。
 trusted.id=randomUUID()
 for(const identity of ['employee-a:1','employee-a:1','employee-b:1','employee-a:2'])assert.equal(await(await request(trusted,identity)).text(),'ok')
 assert.equal(requests[0]!.port,requests[1]!.port);assert.notEqual(requests[0]!.port,requests[2]!.port);assert.notEqual(requests[0]!.port,requests[3]!.port)
 await assert.rejects(request({...c,id:randomUUID()}));assert.equal(requests.length,4,'其他连接没有继承新增 CA')
 const invalidHost={...connection('https://127.0.0.1:'+(wrongServer.address() as {port:number}).port),tls:readApplicationTls({caBundle:wrong.cert})}
 await assert.rejects(request(invalidHost),{code:'ERR_TLS_CERT_ALTNAME_INVALID'})
 await assert.rejects(applicationHttpResponse(await request(trusted,'employee-a:1','/redirect'),{}),{code:'teloa/forbidden'})
 assert.equal(requests.filter(row=>row.path==='/secret').length,0)
 assert.deepEqual(getCACertificates('default'),defaults,'未修改全局信任证书')
 assert.throws(()=>validateApplicationTls(readApplicationTls({caBundle:'-----BEGIN CERTIFICATE-----\nYWJjZA==\n-----END CERTIFICATE-----'})),{code:'teloa/invalid-input'})
})
