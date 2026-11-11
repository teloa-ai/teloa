import test,{type TestContext} from 'node:test'
import assert from 'node:assert/strict'
import {createServer} from 'node:https'
import {WorkError,readApplicationTls} from '@teloa/contract'
import {discoverApplicationOAuthMetadata} from '../src/application-oauth-discovery.ts'
import {applicationTestCertificate} from './fixtures/application-tls-certificate.ts'
import {applicationProxyServer} from './fixtures/application-proxy-server.ts'

async function fixture(t:TestContext){
 const certificate=await applicationTestCertificate(t),paths:string[]=[],credentials:string[]=[]
 const responses=new Map<string,{status:number;body?:unknown;location?:string}>()
 const server=createServer(certificate,(req,res)=>{
  const path=req.url!;paths.push(path)
  for(const name of ['authorization','proxy-authorization'])if(req.headers[name])credentials.push(String(req.headers[name]))
  const result=responses.get(path)??{status:404}
  res.writeHead(result.status,{'content-type':'application/json',...(result.location?{location:result.location}:{})});res.end(JSON.stringify(result.body??{}))
 })
 await new Promise<void>(resolve=>server.listen(0,'127.0.0.1',resolve));t.after(()=>{server.closeAllConnections();return new Promise<void>(resolve=>server.close(()=>resolve()))})
 const port=(server.address() as {port:number}).port,origin='https://127.0.0.1:'+port,issuer=origin+'/tenant/a',path='/.well-known/oauth-authorization-server/tenant/a',oidc='/tenant/a/.well-known/openid-configuration'
 const metadata={issuer,authorization_endpoint:origin+'/authorize',token_endpoint:origin+'/token',userinfo_endpoint:'https://account.example.test/me',grant_types_supported:['client_credentials','authorization_code'],response_types_supported:['code'],code_challenge_methods_supported:['S256'],token_endpoint_auth_methods_supported:['private_key_jwt','client_secret_post','none']}
 const input={issuer,network:'private',grant:'authorization_code',tls:readApplicationTls({caBundle:certificate.cert})}
 return {port,origin,issuer,path,oidc,paths,credentials,responses,metadata,input}
}

test('发现带路径的发行者，解析用户登录与服务账号的适用端点',async t=>{
 const f=await fixture(t);f.responses.set(f.path,{status:200,body:f.metadata})
 const login=await discoverApplicationOAuthMetadata(f.input,()=>{})
 assert.deepEqual(login,{issuer:f.issuer,grant:'authorization_code',authorizationEndpoint:f.metadata.authorization_endpoint,tokenEndpoint:f.metadata.token_endpoint,accountEndpoint:f.metadata.userinfo_endpoint,clientAuthentications:['client_secret_post','none']})
 const service=await discoverApplicationOAuthMetadata({...f.input,grant:'client_credentials'},()=>{})
 assert.deepEqual(service,{issuer:f.issuer,grant:'client_credentials',tokenEndpoint:f.metadata.token_endpoint,clientAuthentications:['client_secret_post']})
 assert.deepEqual(f.paths,[f.path,f.path]);assert.deepEqual(f.credentials,[])
})

test('标准元数据缺失才尝试同发行者的 OIDC 路径，拒绝重定向与发行者错配',async t=>{
 const f=await fixture(t);f.responses.set(f.oidc,{status:200,body:f.metadata})
 assert.equal((await discoverApplicationOAuthMetadata(f.input,()=>{})).accountEndpoint,f.metadata.userinfo_endpoint)
 assert.deepEqual(f.paths,[f.path,f.oidc])
 f.responses.set(f.path,{status:302,location:f.origin+f.oidc})
 await assert.rejects(discoverApplicationOAuthMetadata(f.input,()=>{}),{code:'teloa/dependency-unavailable'})
 f.responses.set(f.path,{status:200,body:{...f.metadata,issuer:f.issuer+'/'}})
 await assert.rejects(discoverApplicationOAuthMetadata(f.input,()=>{}),/发行者.*不一致/)
 assert.deepEqual(f.paths,[f.path,f.oidc,f.path,f.path])
})

test('自动发现验证授权方式、PKCE、HTTPS 端点及响应大小',async t=>{
 const f=await fixture(t)
 for(const patch of [
  {code_challenge_methods_supported:['plain']},
  {code_challenge_methods_supported:undefined},
  {grant_types_supported:['client_credentials']},
  {token_endpoint_auth_methods_supported:['private_key_jwt']},
  {token_endpoint:'http://example.test/token'},
  {authorization_endpoint:'https://name:pass@example.test/authorize'},
  {description:'z'.repeat(70000)},
 ]){
  f.responses.set(f.path,{status:200,body:{...f.metadata,...patch}})
  await assert.rejects(discoverApplicationOAuthMetadata(f.input,()=>{}))
 }
 f.responses.set(f.path,{status:200,body:{...f.metadata,userinfo_endpoint:undefined,token_endpoint_auth_methods_supported:undefined}})
 const result=await discoverApplicationOAuthMetadata(f.input,()=>{})
 assert.equal(result.accountEndpoint,undefined);assert.deepEqual(result.clientAuthentications,['client_secret_basic'])
 assert.deepEqual(f.paths,Array(8).fill(f.path))
})

test('发行者发现使用明确代理和各自的证书，失败时保持固定网络边界',async t=>{
 const f=await fixture(t),certificate=await applicationTestCertificate(t),proxy=await applicationProxyServer(certificate);t.after(()=>proxy.close())
 const authority='127.0.0.1:'+f.port,username='discovery-proxy',password='safe-proxy-key',basic='Basic '+Buffer.from(username+':'+password).toString('base64')
 proxy.targets.set(authority,{host:'127.0.0.1',port:f.port});proxy.requireAuthorization(basic)
 f.responses.set(f.path,{status:200,body:f.metadata})
 await assert.rejects(discoverApplicationOAuthMetadata({...f.input,network:'public'},()=>{}))
 await assert.rejects(discoverApplicationOAuthMetadata({...f.input,tls:undefined},()=>{}))
 const configured={...f.input,proxy:{url:proxy.url,network:'private',tls:readApplicationTls({caBundle:certificate.cert}),authentication:{kind:'basic',username}},proxyPassword:password}
 await assert.rejects(discoverApplicationOAuthMetadata({...configured,proxyPassword:'wrong-password'},()=>{}))
 await assert.rejects(discoverApplicationOAuthMetadata(configured,()=>{throw new WorkError('teloa/forbidden','权限已变化。')}),{code:'teloa/forbidden'})
 assert.deepEqual(f.paths,[])
 const result=await discoverApplicationOAuthMetadata(configured,()=>{})
 assert.equal(result.issuer,f.issuer);assert.equal(JSON.stringify(result).includes(password),false)
 assert.deepEqual(f.paths,[f.path]);assert.deepEqual(f.credentials,[])
 assert.equal(proxy.requests.at(-1)!.authority,authority);assert.equal(proxy.requests.at(-1)!.headers['proxy-authorization'],basic)
})
