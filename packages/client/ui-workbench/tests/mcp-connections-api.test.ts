import test from 'node:test'
import assert from 'node:assert/strict'
import {createManagedMcpConnectionApi,readManagedMcpConnectionRecord} from '../src/client/mcp-connections-api.ts'

const id='12345678-1234-4234-8234-123456789012',stamp='2026-09-25T00:00:00.000Z'
const record=(status:string)=>({id,catalogId:'teloa.mcp-test',serverName:'test_conn',status,createdAt:stamp,updatedAt:stamp})
test('已有连接认证更新使用已查看的摘要；保存状态只含非敏感元数据且不自动连接',async()=>{
 const credentialState={digest:'c'.repeat(64),definitionDigest:'d'.repeat(64),stored:false,pending:false},calls:{method:string;payload:unknown}[]=[]
 const api=createManagedMcpConnectionApi(async(method,payload)=>{calls.push({method,payload});return {...record('saved'),credentialState:{...credentialState,stored:true}}})
 const input={id,credentials:{bearer_test_conn:'test-token'},expectedCredentialDigest:credentialState.digest,expectedImpactDigest:'e'.repeat(64)}
 const saved=await api.updateCredentials(input)
 assert.equal(saved.credentialState?.stored,true);assert.deepEqual(calls,[{method:'mcp-connections/update-credentials',payload:input}])
 for(const state of [{...credentialState,digest:'invalid'},{...credentialState,stored:'true'},{...credentialState,pending:true,stored:true},{...credentialState,values:{token:'must-not-return'}}])assert.throws(()=>readManagedMcpConnectionRecord({...record('saved'),credentialState:state}))
 await assert.rejects(api.updateCredentials({...input,credentials:{oauth_access_token:'not-allowed'}}));await assert.rejects(api.updateCredentials({...input,expectedCredentialDigest:'stale'}));assert.equal(calls.length,1)
 await api.add('teloa.mcp-test',{bearer_test_conn:'test-token'},undefined,credentialState.definitionDigest)
 assert.deepEqual(calls[1],{method:'mcp-connections/add',payload:{catalogId:'teloa.mcp-test',credentials:{bearer_test_conn:'test-token'},expectedCredentialDefinitionDigest:credentialState.definitionDigest}})
})
test('程序说明严格解析；登记与连接传递已查看的摘要，撤销沿用当前影响范围',async()=>{
 const program={digest:'b'.repeat(64),package:'@example/mcp',version:'1.0.0',bin:'main.js',args:['--mode','local'],environmentVariables:['TOKEN'],permission:'required'},calls:{method:string;payload:unknown}[]=[]
 const api=createManagedMcpConnectionApi(async(method,payload)=>{calls.push({method,payload});return method==='mcp-connections/program'?{program}:{...record('saved'),program}})
 assert.deepEqual(await api.program('teloa.mcp-test'),program)
 await api.add('teloa.mcp-test',undefined,program.digest);await api.connect(id,'a'.repeat(64),program.digest);await api.revokeProgram(id,'a'.repeat(64))
 assert.deepEqual(calls.map(c=>c.payload),[{catalogId:'teloa.mcp-test'},{catalogId:'teloa.mcp-test',expectedProgramDigest:program.digest},{id,expectedImpactDigest:'a'.repeat(64),expectedProgramDigest:program.digest},{id,expectedImpactDigest:'a'.repeat(64)}])
 for(const changed of [{...program,permission:'isolated'},{...program,permission:['granted']},{...program,digest:'bad'},{...program,credentials:{TOKEN:'hidden'}},{...program,environmentVariables:['TOKEN','TOKEN']}])assert.throws(()=>readManagedMcpConnectionRecord({...record('saved'),program:changed}))
 await assert.rejects(api.connect(id,undefined,'bad'));await assert.rejects(api.add('teloa.mcp-test',undefined,'bad'));assert.equal(calls.length,4)
})
test('共享连接影响严格解析，提交用户看到的摘要，不自行刷新或省略使用方',async()=>{
 const impact={digest:'a'.repeat(64),usages:[{serverName:'test_conn',kind:'employee',id,scope:'SOC',title:'日志员工',state:'paused',revision:'2'}]},calls:{method:string;payload:unknown}[]=[]
 const api=createManagedMcpConnectionApi(async(method,payload)=>{calls.push({method,payload});return {...record('saved'),impact}})
 const current=await api.get(id);assert.deepEqual(current.impact,impact)
 await api.connect(id,current.impact!.digest);assert.deepEqual(calls.map(row=>row.method),['mcp-connections/get','mcp-connections/connect']);assert.deepEqual(calls[1]!.payload,{id,expectedImpactDigest:impact.digest})
 for(const changed of [{...impact,token:'not-allowed'},{...impact,usages:[...impact.usages,...impact.usages]},{...impact,usages:[{...impact.usages[0],credentials:'not-allowed'}]}])assert.throws(()=>readManagedMcpConnectionRecord({...record('saved'),impact:changed}))
 await assert.rejects(api.disconnect(id,'invalid'));assert.equal(calls.length,2)
})
test('连接回包明确区分工具只读与尚未提供的资源范围约束',()=>{
 const parsed=readManagedMcpConnectionRecord({...record('connected'),sourceScopeSupport:'unsupported'})
 assert.equal(parsed.sourceScopeSupport,'unsupported')
 assert.throws(()=>readManagedMcpConnectionRecord({...record('connected'),sourceScopeSupport:'trusted-by-readonly'}))
})

test('自定义应用预览保留已保存版本，工具核对信息严格校验而不接收凭据',async()=>{
 const definition={schema:'teloa.mcp-server/v1',serverName:'review',title:'核对服务',transport:'streamable-http',url:'https://example.test/mcp',auth:{kind:'headers',requirement:'any',headers:[{name:'Authorization',scheme:'Bearer'},{name:'X-API-Key'}]}} as const
 const tool={name:'audit.events.list',fullName:'mcp__review__audit_events_list_123456789abc',readOnly:false,description:'查询审计事件',inputSchema:{type:'object',properties:{query:{type:'string'}}},annotations:{readOnlyHint:true,destructiveHint:false}},connection={...record('connected'),tools:[tool]}
 const response={schema:'teloa.mcp-preview/v1',definition,definitionHash:'b'.repeat(64),savedDefinitionHash:'a'.repeat(64),authorizationConfigured:false,connection}
 const api=(value:unknown)=>createManagedMcpConnectionApi(async()=>value)
 const preview=await api(response).previewCustom(definition as never)
 assert.equal(preview.savedDefinitionHash,'a'.repeat(64));assert.deepEqual(preview.connection?.tools,[tool])
 for(const change of [{annotations:{readOnlyHint:'true'}},{annotations:{secret:'credential'}},{inputSchema:[]},{credentials:{key:'must-reject'}}])assert.throws(()=>readManagedMcpConnectionRecord({...connection,tools:[{...tool,...change}]}),/格式不正确/)
 await assert.rejects(()=>api({...response,savedDefinitionHash:'stale'}).previewCustom(definition as never))
})

test('受管 MCP 连接 API：readRecord 接受 pending-oauth，未知状态仍拒绝',async()=>{
 const api=(value:unknown)=>createManagedMcpConnectionApi(async()=>value)
 assert.deepEqual(await api(record('pending-oauth')).get(id),record('pending-oauth'))
 assert.deepEqual(await api(record('saved')).get(id),record('saved'))
 await assert.rejects(api(record('authorized')).get(id),/格式不正确/)
 await assert.rejects(api({items:[record('pending')]}).list(),/格式不正确/)
})

test('受管 MCP 连接 API：oauthStart / oauthStatus 只提交 {id}，回包按白名单解析',async()=>{
 const calls:unknown[][]=[]
 const api=(value:unknown)=>createManagedMcpConnectionApi(async(method,payload)=>{calls.push([method,payload]);return value})
 assert.deepEqual(await api({authorizationUrl:'https://auth.example.com/authorize?state=x'}).oauthStart(id.toUpperCase()),{authorizationUrl:'https://auth.example.com/authorize?state=x'})
 assert.deepEqual(await api({status:'already-connected'}).oauthStart(id),{status:'already-connected'})
 assert.deepEqual(await api({status:'pending-oauth'}).oauthStatus(id),{status:'pending-oauth'})
 assert.deepEqual(await api({status:'connected'}).oauthStatus(id),{status:'connected'})
 assert.deepEqual(await api({status:'error',errorMessage:'授权已过期或被吊销，请重新连接并完成 OAuth 授权。'}).oauthStatus(id),{status:'error',errorMessage:'授权已过期或被吊销，请重新连接并完成 OAuth 授权。'})
 assert.deepEqual(calls,[['mcp-connections/oauth-start',{id}],['mcp-connections/oauth-start',{id}],['mcp-connections/oauth-status',{id}],['mcp-connections/oauth-status',{id}],['mcp-connections/oauth-status',{id}]])
 // 回包白名单：多余字段、非 https 授权地址、未知状态、令牌字段一律拒绝
 await assert.rejects(api({authorizationUrl:'https://auth.example.com/a',accessToken:'x'}).oauthStart(id),/格式不正确/)
 await assert.rejects(api({authorizationUrl:'http://auth.example.com/a'}).oauthStart(id),/格式不正确/)
 // 本地宿主授权入口（下发浏览器绑定 cookie 后跳转授权服务器）：只收 http://127.0.0.1:<端口>/oauth/start?state=<32 位十六进制>
 const local='http://127.0.0.1:3100/oauth/start?state='+'a'.repeat(32)
 assert.deepEqual(await api({authorizationUrl:local}).oauthStart(id),{authorizationUrl:local})
 for(const bad of ['http://localhost:3100/oauth/start?state='+'a'.repeat(32),'http://127.0.0.1:3100/oauth/callback?state='+'a'.repeat(32),'http://127.0.0.1:3100/oauth/start?state=x','http://127.0.0.1/oauth/start?state='+'a'.repeat(32)])await assert.rejects(api({authorizationUrl:bad}).oauthStart(id),/格式不正确/,bad)
 await assert.rejects(api({status:'connected'}).oauthStart(id),/格式不正确/)
 await assert.rejects(api({status:'saved'}).oauthStatus(id),/格式不正确/)
 await assert.rejects(api({status:'pending-oauth',errorMessage:''}).oauthStatus(id),/格式不正确/)
 await assert.rejects(api({status:'connected',accessToken:'x'}).oauthStatus(id),/格式不正确/)
 // id 非 UUID 不发请求
 await assert.rejects(api({status:'connected'}).oauthStart('not-a-uuid'),/id 格式不正确/)
 await assert.rejects(api({status:'connected'}).oauthStatus('not-a-uuid'),/id 格式不正确/)
})

test('受管 MCP 连接 API：add 只提交 catalogId 与凭据；oauth_* 槽只允许用户自带的 oauth_client_id',async()=>{
 const calls:unknown[][]=[]
 const api=createManagedMcpConnectionApi(async(method,payload)=>{calls.push([method,payload]);return record('pending-oauth')})
 await api.add('teloa.mcp-slack',{oauth_client_id:'123.456'})
 await api.add('teloa.mcp-gitlab')
 assert.deepEqual(calls,[['mcp-connections/add',{catalogId:'teloa.mcp-slack',credentials:{oauth_client_id:'123.456'}}],['mcp-connections/add',{catalogId:'teloa.mcp-gitlab'}]])
 for(const key of ['oauth_access_token','oauth_refresh_token','oauth_token_expiry','oauth_client_info','oauth_as_metadata','OAUTH_CLIENT_ID']){
  await assert.rejects(api.add('teloa.mcp-slack',{[key]:'x'}),/密钥字段/,key)
 }
 assert.equal(calls.length,2)
})

test('受管 MCP 连接 API：readRecord 接受 installing 与安装错误码，未知错误码拒绝',async()=>{
 const api=(value:unknown)=>createManagedMcpConnectionApi(async()=>value)
 assert.deepEqual(await api(record('installing')).get(id),record('installing'))
 const failed={...record('error'),errorMessage:'安装超时',errorCode:'install-timeout'}
 assert.deepEqual(await api(failed).get(id),failed)
 assert.deepEqual(await api({...failed,errorCode:'install-failed'}).get(id),{...failed,errorCode:'install-failed'})
 await assert.rejects(api({...failed,errorCode:'other'}).get(id),/格式不正确/)
})

test('受管 MCP 连接 API（规格 2026-09-27 §7.1）：add 原样提交 header / basic 槽键；回包带任何凭据字段即拒绝',async()=>{
 const calls:unknown[][]=[]
 const api=(value:unknown)=>createManagedMcpConnectionApi(async(method,payload)=>{calls.push([method,payload]);return value})
 const credentials={'header_test_conn__x-api-key':'key-12345678',basic_user_test_conn:'alice',basic_pass_test_conn:'pass-12345678'}
 assert.deepEqual(await api(record('saved')).add('teloa.mcp-test',credentials),record('saved'))
 assert.deepEqual(calls,[['mcp-connections/add',{catalogId:'teloa.mcp-test',credentials}]])
 for(const extra of [{credentials},{basic_user_test_conn:'alice'},{'header_test_conn__x-api-key':'key-12345678'}])await assert.rejects(api({...record('saved'),...extra}).add('teloa.mcp-test',credentials),/格式不正确/,JSON.stringify(Object.keys(extra)))
})

test('自定义应用认证走独立端点，绑定定义摘要；公开回包不接收认证值，成功变更通知目录',async()=>{
 const definition={schema:'teloa.mcp-server/v1',serverName:'headers',title:'双头连接',transport:'streamable-http',url:'https://mcp.example.test/mcp',auth:{kind:'headers',headers:[{name:'Authorization',scheme:'Bearer'},{name:'X-API-Key'}]}} as const
 const hash='a'.repeat(64),connection={...record('saved'),custom:{title:'双头连接'}},calls:unknown[][]=[]
 let response:unknown={schema:'teloa.mcp-preview/v1',definition,definitionHash:hash,authorizationConfigured:false},notifications=0
 const api=createManagedMcpConnectionApi(async(method,payload)=>{calls.push([method,payload]);return response}),unsubscribe=api.subscribe(()=>notifications++)
 assert.deepEqual((await api.previewCustom(definition as never)).definition,definition)
 assert.equal(notifications,0)
 response=connection
 await api.saveCustom({requestId:id,definition:definition as never,expectedDefinitionHash:hash})
 const input={id,expectedDefinitionHash:hash,credentials:{Authorization:'local-synthetic-value','X-API-Key':'local-synthetic-key'},readOnlyTools:['search']}
 await api.authorizeCustom(input)
 assert.deepEqual(calls.at(-1),['mcp-connections/authorize-custom',input]);assert.equal(notifications,2)
 for(const change of [{expectedDefinitionHash:'old'},{readOnlyTools:['search','search']},{credentials:{Authorization:'injected\r\nX-Other: value'}}])await assert.rejects(()=>api.authorizeCustom({...input,...change}))
 assert.equal(calls.length,3)
 response={...connection,credentials:input.credentials};await assert.rejects(()=>api.get(id),/格式不正确/)
 response={schema:'teloa.mcp-preview/v1',definition,definitionHash:hash,authorizationConfigured:true,credentials:input.credentials};await assert.rejects(()=>api.getCustom(id))
 response={schema:'teloa.mcp-preview/v1',definition,definitionHash:hash,connection,authorizationConfigured:true,authorizedReadOnlyTools:['search']};assert.deepEqual((await api.getCustom(id)).authorizedReadOnlyTools,['search'])
 response={...response as object,authorizedReadOnlyTools:[]};assert.deepEqual((await api.getCustom(id)).authorizedReadOnlyTools,[],'明确空授权不能回退成工具发现结果')
 for(const change of [{authorizedReadOnlyTools:['search','search']},{authorizedReadOnlyTools:['not a tool']},{authorizedReadOnlyTools:['search'],authorizationConfigured:false},{authorizedReadOnlyTools:['search'],connection:undefined}]){response={schema:'teloa.mcp-preview/v1',definition,definitionHash:hash,connection,authorizationConfigured:true,...change};await assert.rejects(()=>api.getCustom(id))}
 unsubscribe();response=connection;await api.disconnect(id);assert.equal(notifications,2)
})
