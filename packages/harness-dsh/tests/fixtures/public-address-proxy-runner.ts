// 独立代理验收子进程（规格 2026-09-27 §6 C3）：本机 CONNECT 代理桩 + 自签 HTTPS 桩，只连本机临时端口。
// 用 DSH 官方 installProxyFromEnvironment 装策略（与启动器同一入口），再核对 harness-dsh 的 pinnedHttpsRequest 按 proxyRouteFor 分流。
import assert from 'node:assert/strict'
import {readFile} from 'node:fs/promises'
import {createServer as createHttpServer,type IncomingMessage} from 'node:http'
import {createServer as createHttpsServer} from 'node:https'
import {connect as netConnect} from 'node:net'
import {join} from 'node:path'
import {createSecureContext} from 'node:tls'
import {inspect} from 'node:util'
import {gzipSync} from 'node:zlib'
import {installProxyFromEnvironment,proxyRouteFor} from '@deepseek-ai/dsh-http-proxy'
import {pinnedHttpsRequest} from '../../src/public-address.ts'

const dir=process.argv[2]!
const tlsOptions={key:await readFile(join(dir,'server.key')),cert:await readFile(join(dir,'server.crt'))},secureContext=createSecureContext(tlsOptions)
type Seen={sni:string|undefined;host:string|undefined;acceptEncoding:string|undefined;method:string|undefined;url:string|undefined;body:string;headers:IncomingMessage['headers']}
const seen:Seen[]=[]
let lastSni:string|undefined
const readBody=(req:IncomingMessage)=>new Promise<string>(resolve=>{const chunks:Buffer[]=[];req.on('data',c=>chunks.push(c));req.on('end',()=>resolve(Buffer.concat(chunks).toString('utf8')))})
const server=createHttpsServer({...tlsOptions,SNICallback:(name,callback)=>{lastSni=name;callback(null,secureContext)}},async(req,res)=>{
 const body=await readBody(req)
 seen.push({sni:lastSni,host:req.headers.host,acceptEncoding:req.headers['accept-encoding'] as string|undefined,method:req.method,url:req.url,body,headers:req.headers})
 if(req.url==='/v1/redirect'){res.writeHead(302,{location:'/v1/echo'});res.end();return}
 if(req.url==='/v1/see-other'){res.writeHead(303,{location:'/v1/echo'});res.end();return}
 if(req.url==='/v1/cross'){res.writeHead(302,{location:'https://other.skill.test/v1/echo'});res.end();return}
 if(req.url==='/v1/outside'){res.writeHead(302,{location:'/admin'});res.end();return}
 if(req.url==='/v1/whoami'){res.writeHead(200,{'content-type':'application/json'});res.end(JSON.stringify({authorization:req.headers.authorization}));return}
 if(req.url==='/v1/slow'){res.writeHead(200,{'content-type':'text/plain'});res.write('a');return}
 if(req.url==='/v1/gzip'){res.writeHead(200,{'content-type':'application/json','content-encoding':'gzip'});res.end(gzipSync(Buffer.from('{"zipped":true}')));return}
 res.writeHead(200,{'content-type':'application/json'});res.end(JSON.stringify({ok:true,body}))
})
await new Promise<void>((resolve,reject)=>{server.once('error',reject);server.listen(0,'127.0.0.1',resolve)})
const httpsPort=(server.address() as {port:number}).port

// CONNECT 代理桩：只认 api.skill.test:443，隧道接到本机 HTTPS 桩；记录每次 CONNECT 与 Proxy-Authorization。
const connects:string[]=[],proxyAuths:(string|undefined)[]=[]
const proxy=createHttpServer((_req,res)=>{res.writeHead(405);res.end()})
proxy.on('connect',(req,clientSocket,head)=>{
 connects.push('CONNECT '+req.url);proxyAuths.push(req.headers['proxy-authorization'])
 if(req.url!=='api.skill.test:443'){clientSocket.end('HTTP/1.1 403 Forbidden\r\n\r\n');return}
 const upstream=netConnect(httpsPort,'127.0.0.1',()=>{clientSocket.write('HTTP/1.1 200 Connection Established\r\n\r\n');if(head.length)upstream.write(head);upstream.pipe(clientSocket);clientSocket.pipe(upstream)})
 upstream.on('error',()=>clientSocket.destroy());clientSocket.on('error',()=>upstream.destroy())
})
await new Promise<void>((resolve,reject)=>{proxy.once('error',reject);proxy.listen(0,'127.0.0.1',resolve)})
const proxyPort=(proxy.address() as {port:number}).port
const password='pw-'+Math.random().toString(36).slice(2),proxyUrl=`http://proxy-user:${password}@127.0.0.1:${proxyPort}`
const env=new Map([['HTTPS_PROXY',proxyUrl],['NO_PROXY','direct.skill.test']])
let dispose=await installProxyFromEnvironment({get:name=>{const value=env.get(name);return value===undefined?undefined:{value}}},message=>{throw Error('代理策略被拒：'+message)})
const pinned=[{address:'127.0.0.1',family:4 as const}]
const signal=()=>AbortSignal.timeout(5000)
try{
 // 步骤 1：同一实例——harness-dsh 源码路径 import 的 proxyRouteFor 看到启动器入口装的策略。
 const api=new URL('https://api.skill.test/v1/echo'),route=proxyRouteFor(api)
 assert.equal(route.proxied,true,'installProxyFromEnvironment 装的策略必须被 harness-dsh 侧 proxyRouteFor 看到')
 assert.equal(proxyRouteFor(new URL('https://direct.skill.test/v1/echo')).proxied,false,'NO_PROXY 命中即直连')
 // 代理路径：钉住地址 127.0.0.1:443 上没有服务，能成功只可能是经代理隧道；代理桩记录 CONNECT host:443。
 const first=await pinnedHttpsRequest(api,{method:'GET',headers:{accept:'application/json','accept-encoding':'identity'},signal:signal()},pinned)
 assert.equal(first.status,200);assert.deepEqual(await first.json(),{ok:true,body:''})
 assert.deepEqual(connects,['CONNECT api.skill.test:443'])
 assert.equal(proxyAuths[0],'Basic '+Buffer.from(`proxy-user:${password}`).toString('base64'),'代理账号由官方 dispatcher 按代理 URL 发出')
 assert.equal(seen.at(-1)!.host,'api.skill.test');assert.equal(seen.at(-1)!.sni,'api.skill.test');assert.equal(seen.at(-1)!.acceptEncoding,'identity','Accept-Encoding: identity 透传')
 assert.equal(first.headers.get('content-type'),'application/json')
 // POST 正文透传
 const posted=await pinnedHttpsRequest(api,{method:'POST',headers:{'content-type':'application/json','accept-encoding':'identity'},body:'{"a":1}',signal:signal()},pinned)
 assert.equal(posted.status,200);assert.deepEqual(await posted.json(),{ok:true,body:'{"a":1}'});assert.equal(seen.at(-1)!.method,'POST')
 // 3xx 原样返回（redirect:'manual'），由上层决定如何处理
 const redirect=await pinnedHttpsRequest(new URL('https://api.skill.test/v1/redirect'),{method:'GET',headers:{'accept-encoding':'identity'},signal:signal()},pinned)
 assert.equal(redirect.status,302);assert.equal(redirect.headers.get('location'),'/v1/echo');await redirect.body?.cancel()
 assert.equal(seen.filter(s=>s.url==='/v1/echo').length,2,'未跟随跳转')
 // 压缩响应的 content-encoding 头原样保留
 const zipped=await pinnedHttpsRequest(new URL('https://api.skill.test/v1/gzip'),{method:'GET',headers:{'accept-encoding':'identity'},signal:signal()},pinned)
 assert.equal(zipped.status,200);assert.equal(zipped.headers.get('content-encoding'),'gzip');await zipped.body?.cancel()
 // 直连路径（NO_PROXY 命中）：钉住地址 + 端口替换到本机 HTTPS 桩，代理桩不再收到 CONNECT
 const before=connects.length
 const direct=await pinnedHttpsRequest(new URL(`https://direct.skill.test:${httpsPort}/v1/echo`),{method:'GET',headers:{'accept-encoding':'identity'},signal:signal()},pinned)
 assert.equal(direct.status,200);await direct.body?.cancel()
 assert.equal(connects.length,before,'直连路径不经代理');assert.equal(seen.at(-1)!.sni,'direct.skill.test')
 // 代理拒绝隧道（新 origin 才会发新 CONNECT，已建隧道由 dispatcher 连接池复用）：错误里不得出现代理账号串（代理 URL 可能含账号）
 const failure=await pinnedHttpsRequest(new URL('https://refused.skill.test/v1/echo'),{method:'GET',headers:{'accept-encoding':'identity'},signal:signal()},pinned).then(()=>undefined,(error:unknown)=>error)
 assert.ok(failure instanceof Error,'代理拒绝隧道时请求必须失败');assert.equal(connects.at(-1),'CONNECT refused.skill.test:443')
 const dump=inspect(failure,{depth:10})+JSON.stringify(failure,Object.getOwnPropertyNames(failure))
 assert.ok(!dump.includes(password)&&!dump.includes('proxy-user'),'错误对象不含代理账号')
 assert.ok(!JSON.stringify({connects,seen}).includes(password))

 // 请求头对齐（审查 R1 L2）：同一组输入经代理与直连，目标服务收到的头集合逐字一致（Host 与连接类除外）；代理路径不带任何传输层默认头。
 const init={method:'POST',headers:{accept:'application/json','content-type':'application/json','accept-encoding':'identity',authorization:'Bearer t'},body:'{"a":1}'}
 await (await pinnedHttpsRequest(api,{...init,signal:signal()},pinned)).body?.cancel()
 const viaProxy=seen.at(-1)!.headers
 await (await pinnedHttpsRequest(new URL(`https://direct.skill.test:${httpsPort}/v1/echo`),{...init,signal:signal()},pinned)).body?.cancel()
 const viaDirect=seen.at(-1)!.headers
 const comparable=(headers:IncomingMessage['headers'])=>Object.fromEntries(Object.entries(headers).filter(([name])=>!['host','connection','keep-alive','transfer-encoding'].includes(name)).sort(([a],[b])=>a<b?-1:1))
 assert.deepEqual(comparable(viaProxy),comparable(viaDirect),'两条路径的请求头须一致')
 for(const name of ['user-agent','accept-language','sec-fetch-mode'])assert.equal(viaProxy[name],undefined,'代理路径不得附加默认头 '+name)

 console.log('public-address-proxy: passed')
}finally{
 await dispose()
 proxy.closeAllConnections();server.closeAllConnections()
 await Promise.all([new Promise<void>(resolve=>proxy.close(()=>resolve())),new Promise<void>(resolve=>server.close(()=>resolve()))])
}
