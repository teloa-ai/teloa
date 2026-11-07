import test from 'node:test'
import assert from 'node:assert/strict'
import {randomUUID} from 'node:crypto'
import {createServer,type ServerResponse} from 'node:http'
import type {Context} from '@deepseek-ai/cordis'
import type {PreToolDecision,ToolExecution} from '@deepseek-ai/dsh-tools'
import {WorkError,applicationCallAllowed,applicationGrantRule,applicationBaseUrl,taskToolArgumentsAllowed,readApplicationCall,readApplicationConnection,type ApplicationOperationGrant} from '@teloa/contract'
import type {ApplicationAccessService} from '@teloa/backend'
import {applicationHttpRequest,applicationHttpResponse,createApplicationHttpTransport} from '../src/application-http.ts'
import {applicationMaterialStore} from '../src/application-credentials.ts'
import {memoryCredentialPort} from '../src/managed-mcp-credentials.ts'
import {registerApplicationTool} from '../src/application-tool.ts'

const connection=()=>readApplicationConnection({id:randomUUID(),version:1,libraryEntryId:randomUUID(),name:'日志连接',environment:'生产',baseUrl:'https://logs.example.com:8089/api',network:'private',state:'active',definition:{format:'teloa.application/v1',identity:{namespace:'example.apps',name:'logs'},version:'1.0.0',title:'日志',description:'搜索日志',authentication:{kind:'bearer'},capabilities:{kind:'http',restrictedHttp:true,operations:[{id:'search',title:'搜索',description:'已授权索引',effect:'read',method:'POST',path:'/indices/{index}/search',parameters:[{name:'index',title:'索引',type:'string',in:'path',target:'index',required:true},{name:'query',title:'查询',type:'string',in:'json',target:'q',required:true},{name:'limit',title:'数量',type:'integer',in:'query',target:'limit',required:false}]}]},companionSkills:[]}})
const grant=(id:string,confirmation:'always'|'never'='never'):ApplicationOperationGrant=>({application:'example.apps/logs',connectionId:id,operation:'search',parameterLimits:'{"index":["security"]}',confirmation})

test('命名操作构造固定地址与认证；模型只能提交已声明且满足范围的业务参数',()=>{
 const c=connection(),g=grant(c.id),request=applicationHttpRequest(c,g,{index:'security',query:'event=1',limit:20},{token:'private-key'})
 assert.equal(request.url.href,'https://logs.example.com:8089/api/indices/security/search?limit=20');assert.equal(request.method,'POST');assert.equal(request.headers.authorization,'Bearer private-key');assert.equal(request.body,'{"q":"event=1"}')
 for(const parameters of [{index:'other',query:'x'},{index:'security',query:'x',url:'https://evil.invalid'},{index:'security',query:'x',limit:1.5},{index:'security',query:'x',authorization:'injected'}])assert.throws(()=>applicationHttpRequest(c,g,parameters,{token:'key'}),{code:'teloa/invalid-input'})
 const rule=applicationGrantRule([g]),call={application:g.application,operation:'search',parameters:'{"index":"security","query":"event=1"}'}
 assert.equal(applicationCallAllowed([rule],call),true);assert.equal(taskToolArgumentsAllowed([rule],rule.name,call),true);assert.equal(taskToolArgumentsAllowed([rule],rule.name,g),true)
 assert.equal(applicationCallAllowed([rule],{...call,operation:'delete'}),false)
 for(const field of ['url','credentialId','roleId','connectionId','headers'])assert.throws(()=>readApplicationCall({...call,[field]:'injected'}),{code:'teloa/invalid-input'})
})

test('路径参数不能改变路由或经过二次解码逃逸，固定连接允许显式端口及内网 HTTP',()=>{
 const c=connection(),g={...grant(c.id),parameterLimits:'{}'}
 for(const index of ['.','..','../admin','%2e%2e','a/b','a\\b','a?admin=1','a#fragment','a b'])assert.throws(()=>applicationHttpRequest(c,g,{index,query:'x'},{token:'key'}),{code:'teloa/invalid-input'})
 assert.equal(applicationBaseUrl('http://intranet:8080/base','private'),'http://intranet:8080/base')
 for(const url of ['http://intranet','https://user:password@host','https://host?token=key','https://host#other','https://host/a/../admin'])assert.throws(()=>applicationBaseUrl(url,'public'),{code:'teloa/invalid-input'})
})

test('无认证应用不要求虚构密钥，也不能混入其他连接的材料',()=>{
 const c=connection();c.definition.authentication={kind:'none'}
 const request=applicationHttpRequest(c,grant(c.id),{index:'security',query:'x'},{})
 assert.equal(request.headers.authorization,undefined)
 assert.throws(()=>applicationHttpRequest(c,grant(c.id),{index:'security',query:'x'},{token:'unrelated-secret'}),{code:'teloa/forbidden'})
})

test('真实连接池排队后重新核验；排队期间撤权不发送请求头或正文',{timeout:10000},async t=>{
 const waiting:ServerResponse[]=[];let reachedCapacity!:()=>void,received=0,checks=0,allowed=true
 const full=new Promise<void>(resolve=>{reachedCapacity=resolve})
 const server=createServer((req,res)=>{req.resume();received++;waiting.push(res);if(waiting.length===4)reachedCapacity()})
 const transport=createApplicationHttpTransport()
 t.after(async()=>{transport.dispose();server.closeAllConnections();await new Promise<void>(resolve=>server.close(()=>resolve()))})
 await new Promise<void>(resolve=>server.listen(0,'127.0.0.1',resolve))
 const c=connection();c.baseUrl='http://127.0.0.1:'+(server.address() as {port:number}).port
 const request=applicationHttpRequest(c,grant(c.id),{index:'security',query:'x'},{token:'queue-secret'}),signal=AbortSignal.timeout(5000)
 const first=Array.from({length:4},()=>transport.request(c,request,signal,'employee-a:credential-a:1').then(response=>response.text()))
 await full
 const queued=transport.request(c,request,signal,'employee-a:credential-a:1',async()=>{checks++;if(!allowed)throw new WorkError('teloa/forbidden','授权已撤销。')})
 const denied=assert.rejects(queued,{code:'teloa/forbidden'})
 assert.equal(checks,0,'排队时不能提前通过发送校验');allowed=false
 for(const response of waiting){response.setHeader('content-type','text/plain');response.end('ok')}
 await Promise.all([...first,denied]);assert.equal(checks,1);assert.equal(received,4,'被撤权的第五次请求没有到达服务端')
})

test('同一绑定复用连接，不同绑定及轮换后的材料使用独立套接字',async t=>{
 const ports:number[]=[],server=createServer((req,res)=>{req.resume();ports.push(req.socket.remotePort!);res.setHeader('content-type','text/plain');res.end('ok')}),transport=createApplicationHttpTransport()
 t.after(async()=>{transport.dispose();server.closeAllConnections();await new Promise<void>(resolve=>server.close(()=>resolve()))})
 await new Promise<void>(resolve=>server.listen(0,'127.0.0.1',resolve));const c=connection();c.baseUrl='http://127.0.0.1:'+(server.address() as {port:number}).port
 const request=applicationHttpRequest(c,grant(c.id),{index:'security',query:'x'},{token:'shared-secret'}),signal=AbortSignal.timeout(5000)
 for(const identity of ['binding-a:shared:1','binding-a:shared:1','binding-b:shared:1','binding-a:shared:2'])await(await transport.request(c,request,signal,identity)).text()
 assert.equal(ports[0],ports[1]);assert.notEqual(ports[0],ports[2]);assert.notEqual(ports[0],ports[3]);assert.equal(new Set(ports).size,3)
})

test('响应先脱敏后截断，不跟随重定向，不回传响应头或未解码正文',async()=>{
 const key='secret-value-'+randomUUID(),body=JSON.stringify({token:key,encoded:encodeURIComponent(key),base64:Buffer.from(key).toString('base64')})
 const result=await applicationHttpResponse(new Response(body,{headers:{'content-type':'application/json','x-secret':key}}),{token:key})
 assert.ok(!result.includes(key));assert.ok(!result.includes(Buffer.from(key).toString('base64')));assert.match(result,/已隐藏/)
 const boundary='a'.repeat(256*1024-10)+key+'tail',large=JSON.parse(await applicationHttpResponse(new Response(boundary,{headers:{'content-type':'text/plain'}}),{token:key}));assert.equal(large.truncated,true);assert.ok(!large.body.includes(key.slice(0,10)))
 await assert.rejects(applicationHttpResponse(new Response(null,{status:302,headers:{location:'https://other.invalid'}}),{token:key}),{code:'teloa/forbidden'})
 assert.equal(JSON.parse(await applicationHttpResponse(new Response(key,{headers:{'content-type':'image/png'}}),{token:key})).body,null)
 assert.equal(JSON.parse(await applicationHttpResponse(new Response(key,{headers:{'content-type':'text/plain','content-encoding':'gzip'}}),{token:key})).body,null)
})

test('安全存储按本人和不可变材料身份隔离，重复保存不能覆盖，异常不泄露秘密',async()=>{
 const provider=memoryCredentialPort(),store=applicationMaterialStore(provider),id=randomUUID(),owner=randomUUID()
 await store.put(owner,id,{token:'first-secret'});await store.put(owner,id,{token:'first-secret'});assert.deepEqual(await store.read(owner,id),{token:'first-secret'})
 await assert.rejects(store.put(owner,id,{token:'changed-secret'}),{code:'teloa/conflict'})
 await assert.rejects(store.read(randomUUID(),id),{code:'teloa/storage-unavailable'})
 const broken=applicationMaterialStore({...provider,readRecord:async()=>{throw Error('private-secret https://host?key=hidden')}})
 await assert.rejects(broken.read(owner,id),error=>{assert.ok(error instanceof Error);assert.ok(!error.message.includes('private-secret'));assert.ok(!error.message.includes('hidden'));return true})
 await assert.rejects(applicationMaterialStore(undefined).put(owner,id,{token:'value'}),{code:'teloa/storage-unavailable'})
})

test('确认依据明确操作策略：POST 读取可以直接执行，需要单次确认时不能被 never 模式跳过',async()=>{
 const c=connection(),handlers=new Map<string,(exec:ToolExecution,next:()=>Promise<PreToolDecision>)=>Promise<PreToolDecision>>(),disposers:(()=>void)[]=[],run={id:randomUUID(),roleId:randomUUID(),sessionId:'task-session'}
 let permission:'always'|'never'='never',policy='ask',registered:unknown
 const ctx={tools:{register:(value:unknown)=>{registered=value}},on:(name:string,handler:typeof handlers extends Map<string,infer T>?T:never)=>{handlers.set(name,handler);return()=>{}},effect:(effect:()=>()=>void)=>{disposers.push(effect())}} as unknown as Context
 const service={authorize:async()=>({fixed:{connection:c},grant:grant(c.id,permission)})} as unknown as ApplicationAccessService
 registerApplicationTool(ctx,{owner:randomUUID(),service:async()=>service,caller:async()=>run,approvalPolicy:()=>policy,transport:{request:async()=>assert.fail('确认测试不得发网络请求'),dispose:()=>{}}})
 const exec={callId:randomUUID(),name:'teloa_application_call',arguments:{application:'example.apps/logs',operation:'search',parameters:'{"index":"security","query":"x"}'},signal:new AbortController().signal} as ToolExecution
 assert.ok(registered);const pre=handlers.get('tools/pre-execute')!
 assert.deepEqual(await pre(exec,async()=>({kind:'allow'})),{kind:'allow'})
 permission='always';assert.equal((await pre(exec,async()=>({kind:'allow'}))).kind,'ask');policy='never';assert.equal((await pre(exec,async()=>({kind:'allow'}))).kind,'deny')
 for(const dispose of disposers)dispose()
})

test('受限 HTTP 沿固定连接注入身份，查询/请求头/正文分别校验，不能覆盖自定义认证',async()=>{
 const {httpScope,httpInput}=await import('../../contract/tests/fixtures/application-http-scope.ts')
 const c=connection(),permission={application:'example.apps/logs',connectionId:c.id,operation:'@http',parameterLimits:'{}',confirmation:'never' as const,httpScope:JSON.stringify(httpScope())}
 const request=applicationHttpRequest(c,permission,httpInput(),{token:'private-value'})
 assert.equal(request.url.href,'https://logs.example.com:8089/api/search/jobs?format=json');assert.equal(request.headers.authorization,'Bearer private-value');assert.equal(request.headers['x-tenant'],'security');assert.equal(request.headers['content-type'],'application/json');assert.equal(request.body,'{"index":"security","query":"severity=high"}')
 assert.throws(()=>applicationHttpRequest(c,permission,{...httpInput(),path:'/search-other'},{token:'key'}),{code:'teloa/forbidden'})
 const capabilities=c.definition.capabilities;if(capabilities.kind!=='http')assert.fail('测试连接必须为 HTTP')
 assert.throws(()=>applicationHttpRequest({...c,definition:{...c.definition,capabilities:{...capabilities,restrictedHttp:false}}},permission,httpInput(),{token:'key'}),{code:'teloa/forbidden'})
 const scope=httpScope();scope.rules[0]!.query.allowed=null
 const custom={...c,definition:{...c.definition,authentication:{kind:'api-key' as const,in:'query' as const,name:'client_token'}}},allowed={...permission,httpScope:JSON.stringify(scope)}
 assert.throws(()=>applicationHttpRequest(custom,allowed,{...httpInput(),query:{format:'json',CLIENT_TOKEN:'model-value'}},{key:'actual-value'}),{code:'teloa/forbidden'})
 assert.equal(applicationHttpRequest(custom,allowed,httpInput(),{key:'actual-value'}).url.searchParams.get('client_token'),'actual-value')
 scope.rules[0]!.query.allowed=['format','client_token'];assert.throws(()=>applicationHttpRequest(custom,{...permission,httpScope:JSON.stringify(scope)},httpInput(),{key:'actual-value'}),{code:'teloa/forbidden'})
 const form=httpScope();form.rules[0]!.body={kind:'form',fields:{allowed:['index','query'],required:{index:['security']}}}
 const formRequest=applicationHttpRequest(c,{...permission,httpScope:JSON.stringify(form)},httpInput(),{token:'key'});assert.equal(formRequest.headers['content-type'],'application/x-www-form-urlencoded');assert.equal(formRequest.body,'index=security&query=severity%3Dhigh')
 const text=httpScope();text.rules[0]!.body={kind:'text',contentType:'application/xml'}
 const textRequest=applicationHttpRequest(c,{...permission,httpScope:JSON.stringify(text)},{...httpInput(),body:'<query>security</query>'},{token:'key'});assert.equal(textRequest.body,'<query>security</query>');assert.equal(textRequest.headers['content-type'],'application/xml')
})
