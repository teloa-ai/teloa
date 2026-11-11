import {applicationOAuthServer} from '../../harness-dsh/tests/fixtures/application-oauth-server.ts'
import {applicationOAuthCallbackServer,applicationUserOAuthServer} from '../../harness-dsh/tests/fixtures/application-user-oauth.ts'
import {createApplicationOAuthLogin} from '../../harness-dsh/src/application-oauth-login.ts'
import test from 'node:test'
import assert from 'node:assert/strict'
import {randomBytes,randomUUID} from 'node:crypto'
import {mkdtemp,writeFile,rm} from 'node:fs/promises'
import {join} from 'node:path'
import {fileURLToPath} from 'node:url'
import {build} from 'vite'
import {PostgreSqlContainer} from '@testcontainers/postgresql'
import {Pool} from './postgres-test-lifecycle.ts'
import {useLocalContainerRuntime} from './testcontainers-env.ts'
import {initializeMarketContents,MarketContentStore} from '../src/market/content-store.ts'
import {MarketLibraryService} from '../src/market/library.ts'
import {initializeApplicationAccess,ApplicationAccessService,validateApplicationGrants} from '../src/work/application-access.ts'
import {initializeRoles,RoleService} from '../src/work/roles.ts'
import {initializeTasks} from '../src/work/tasks.ts'
import {initializeCollaboration} from '../src/work/collaboration.ts'
import {initializeGroupAgentGrants} from '../src/work/group-agent-grants.ts'
import {initializeRoleToolGrants,RoleToolGrantService} from '../src/work/role-tool-grants.ts'
import {initializeRoleLifecycle,RoleLifecycleService} from '../src/work/role-lifecycle.ts'
import {createApplicationAccessHandler} from '../../harness-dsh/src/application-access.ts'
import {applicationMaterialStore} from '../../harness-dsh/src/application-credentials.ts'
import {memoryCredentialPort} from '../../harness-dsh/src/managed-mcp-credentials.ts'
import {applicationPackage} from './fixtures/application-package.ts'
import {createApplicationMcpRuntime} from '../../harness-dsh/src/application-mcp.ts'
import {applicationMcpServer,applicationMcpTool} from '../../harness-dsh/tests/fixtures/application-mcp-server.ts'
import {applicationTestCertificate} from '../../harness-dsh/tests/fixtures/application-tls-certificate.ts'
import {applicationProxyServer} from '../../harness-dsh/tests/fixtures/application-proxy-server.ts'
// @ts-expect-error 本工作树的真实浏览器驱动。
import {loadPlaywright,launchOptions} from '../../client/ui-workbench/tests/fixtures/load-playwright.mjs'

for(const mode of ['HTTP','签名 HTTP','MCP','OAuth MCP','OAuth 用户登录','OAuth 用户登录 MCP'])test(mode+' 浏览器配置共享身份与独立授权，回执恢复、动态目录及窄屏交互',{timeout:90000},async t=>{
 const oauth=mode==='OAuth MCP',mcp=mode.endsWith('MCP'),signed=mode==='签名 HTTP',userLogin=mode.startsWith('OAuth 用户登录')
 const certificate=mcp&&!oauth&&!userLogin?undefined:await applicationTestCertificate(t)
 useLocalContainerRuntime();const root=fileURLToPath(new URL('../../../',import.meta.url)),client=fileURLToPath(new URL('../../client/ui-workbench/src/client/',import.meta.url)),temp=await mkdtemp(join(root,'.runtime-application-access-'));t.after(()=>rm(temp,{recursive:true,force:true}))
 let closeMcp=async()=>{}
 const container=await new PostgreSqlContainer('postgres@sha256:18cfe3ef5e6815560c98237d6216d1e5119702fb0f3894c8785dd58b8bbe5d73').start(),pool=new Pool({connectionString:container.getConnectionUri()});t.after(async()=>{await closeMcp();await pool.end();await container.stop()})
 await initializeMarketContents(pool);await initializeApplicationAccess(pool);await initializeRoles(pool);await initializeCollaboration(pool);await initializeGroupAgentGrants(pool);await initializeTasks(pool);await initializeRoleToolGrants(pool);await initializeRoleLifecycle(pool)
 const owner=randomUUID(),identity={id:randomUUID,now:()=>new Date().toISOString()},market=new MarketContentStore(pool,identity),library=new MarketLibraryService(pool,market,identity),roles=new RoleService(pool,identity),lifecycle=new RoleLifecycleService(pool,identity),app=new ApplicationAccessService(pool,market,applicationMaterialStore(memoryCredentialPort()),identity),mcpRuntime=createApplicationMcpRuntime(owner,async()=>app),grants=new RoleToolGrantService(pool,identity.now,(db,actor,role,rules)=>validateApplicationGrants(db,actor,{kind:'employee',id:role.id},rules)),pack=applicationPackage({skill:false,mcp,oauth:oauth||userLogin,signed})
 const callback=userLogin?await applicationOAuthCallbackServer():undefined,userProvider=userLogin?await applicationUserOAuthServer(certificate!):undefined
 const login=callback?createApplicationOAuthLogin(owner,async()=>app,callback.web):undefined
 t.after(async()=>{login?.dispose();await callback?.close();await userProvider?.close()})
 const handler=createApplicationAccessHandler(owner,async()=>app,(input,current)=>mcpRuntime.discover(input,current),undefined,undefined,undefined,login)
 const tokenServer=oauth?await applicationOAuthServer(certificate!):undefined;t.after(()=>tokenServer?.close())
 const remote=mcp?await applicationMcpServer(userLogin?certificate:undefined):undefined;closeMcp=async()=>{mcpRuntime.dispose();await remote?.close()}
 const proxy=await applicationProxyServer(certificate);t.after(()=>proxy.close());if(remote){const upstream=new URL(remote.url);proxy.targets.set(upstream.host,{host:'127.0.0.1',port:Number(upstream.port)})}
 if(tokenServer){const target=new URL(tokenServer.url);proxy.targets.set(target.host,{host:'127.0.0.1',port:Number(target.port)})}
 if(userProvider)for(const endpoint of [userProvider.origin,userProvider.accountEndpoint]){
  const target=new URL(endpoint);proxy.targets.set(target.host,{host:'127.0.0.1',port:Number(target.port)})
 }
 const {content}=await market.import({ownerId:owner,kind:'human'},{kind:'industry-template',requestId:randomUUID(),source:{kind:'upload',name:'浏览器验收'},manifestPath:'teloa.json',files:pack.files,references:[]})
 await library.install(owner,{requestId:randomUUID(),contentId:content.id,contentHash:content.hash,resourceIds:['app']})
 const employees=[]
 for(const name of ['分析员甲','分析员乙']){const role=await roles.create(owner,{requestId:randomUUID(),fields:{name,kind:'employee',scopes:['general'],duty:'核对日志',dataScope:'允许的日志',executionScope:'明确操作',skills:[],knowledge:[],responsibility:{triggers:[],autonomousActions:[],confirmationPoints:[],escalationRules:[],deliveryChecks:[]}}});employees.push((await lifecycle.change(owner,{roleId:role.id,expectedVersion:role.version,action:'pause',reason:'配置应用'})).role)}
 await writeFile(join(temp,'fixture.tsx'),`import React from 'react';import {createRoot} from 'react-dom/client';import {ApplicationAccessProvider,ApplicationAccessPanel} from ${JSON.stringify(join(client,'ApplicationAccessPanel.tsx'))};import {createApplicationAccessApi} from ${JSON.stringify(join(client,'application-access-api.ts'))};import {createRoleApi} from ${JSON.stringify(join(client,'role-api.ts'))};import {createRoleToolGrantApi} from ${JSON.stringify(join(client,'role-tool-grant-api.ts'))};import {I18nProvider} from ${JSON.stringify(join(client,'i18n/provider.tsx'))};import {translateMessage} from ${JSON.stringify(join(client,'i18n/messages.ts'))};
const call=async(endpoint,payload)=>{const result=await(await fetch('/rpc',{method:'POST',headers:{'content-type':'application/json'},body:JSON.stringify({endpoint,payload})})).json();if(!result.ok)throw Object.assign(Error(result.message),{code:result.code,rejected:true});return result.value};let saved=null;const grantApi=createRoleToolGrantApi(call,{read:()=>saved,write:value=>{saved=value},clear:()=>{saved=null}});const api=createApplicationAccessApi(call,createRoleApi(call),grantApi,()=>crypto.randomUUID(),{owner:'browser-owner',journal:{read:()=>localStorage.getItem('application-selection'),write:v=>localStorage.setItem('application-selection',v),clear:()=>localStorage.removeItem('application-selection')}});const snapshot={locale:'zh-CN',dshLocale:'zh',revision:1},runtime={t:(key,params)=>translateMessage('zh-CN',key,params),subscribe:()=>()=>{},getSnapshot:()=>snapshot};createRoot(document.getElementById('root')).render(<I18nProvider runtime={runtime}><ApplicationAccessProvider api={api}><ApplicationAccessPanel definition={${JSON.stringify(pack.definition)}}/></ApplicationAccessProvider></I18nProvider>);`)
 const built=await build({configFile:false,root,logLevel:'silent',define:{'process.env.NODE_ENV':'"development"'},build:{write:false,minify:false,rollupOptions:{external:(id:string)=>id.startsWith('node:'),treeshake:{moduleSideEffects:false}},lib:{entry:join(temp,'fixture.tsx'),name:'ApplicationAccessFixture',formats:['iife']}}}),chunks=(Array.isArray(built)?built:[built]).flatMap(bundle=>'output'in bundle?bundle.output:[]),script=chunks.flatMap(file=>file.type==='chunk'?[file.code]:[]).join('\n'),styles=chunks.flatMap(file=>file.type==='asset'&&file.fileName.endsWith('.css')?[file.source]:[]).join('\n')
 const browser=await loadPlaywright().chromium.launch(launchOptions());t.after(()=>browser.close());const page=await browser.newPage({viewport:{width:390,height:1000},ignoreHTTPSErrors:userLogin});page.setDefaultTimeout(10000)
 const errors:string[]=[],calls:string[]=[],responses:string[]=[];let dropCredential=true,dropProxyCredential=!userLogin,dropPermissions=true,dropSelection=true,dropOAuthConnection=userLogin
 page.on('pageerror',(error:Error)=>errors.push(error.message))
 page.on('console',(message:{type:()=>string;text:()=>string})=>{if(message.type()==='error'&&message.text().includes('same key'))errors.push(message.text())})
 await page.route('**/*',async(route:any)=>{const url=new URL(route.request().url());if(url.pathname==='/')return route.fulfill({contentType:'text/html; charset=utf-8',body:'<!doctype html><meta charset="utf-8"><style>:root{font-size:20px}body{margin:12px;background:#222;color:#ddd;font-family:system-ui}'+styles+'</style><div id="root"></div><script src="/fixture.js"></script>'});if(url.pathname==='/fixture.js')return route.fulfill({contentType:'text/javascript',body:script});if(url.pathname!=='/rpc')return route.abort()
  const {endpoint,payload}=route.request().postDataJSON();calls.push(endpoint)
  try{const value=endpoint.startsWith('applications/')?await handler(endpoint,payload,()=>{}):endpoint==='market-library/list'?await library.list(owner,payload):endpoint==='roles/list'?await roles.list(owner,{}):endpoint==='role-tools/get'?await grants.get(owner,payload):endpoint==='role-tools/change'?await grants.change(owner,payload):assert.fail(endpoint)
   if(endpoint==='applications/connection'&&dropOAuthConnection){dropOAuthConnection=false;return route.abort('failed')}
   if(endpoint==='applications/selections'&&dropSelection){dropSelection=false;return route.abort('failed')}
   if(endpoint==='applications/credential'&&dropCredential){dropCredential=false;return route.abort('failed')}
   if(endpoint==='applications/proxy-credential'&&dropProxyCredential){dropProxyCredential=false;return route.abort('failed')}
   if(endpoint==='role-tools/change'&&dropPermissions){dropPermissions=false;return route.abort('failed')}
   responses.push(JSON.stringify(value));return route.fulfill({json:{ok:true,value}})
  }catch(error){return route.fulfill({json:{ok:false,code:(error as any).code,message:(error as Error).message}})}
 })
 await page.goto('http://127.0.0.1/');assert.equal(calls.length,0)
 await page.getByRole('button',{name:'配置连接与调用身份'}).click();const panel=page.getByRole('region',{name:'应用连接与身份'});await panel.getByLabel('连接名称',{exact:true}).fill('生产日志');await panel.getByLabel('环境名称（例如生产、测试）').fill('生产');await panel.getByLabel('服务基础地址').fill(remote?.url??userProvider?.origin??'https://logs.example.com');if(mcp||userProvider)await panel.getByLabel('网络范围',{exact:true}).selectOption('private')
 if(tokenServer){await panel.getByLabel('OAuth 令牌地址',{exact:true}).fill('http://identity.example/token');await panel.getByRole('button',{name:'保存连接',exact:true}).click();await panel.getByRole('alert').waitFor();assert.equal(calls.filter(endpoint=>endpoint==='applications/connection').length,0);await panel.getByLabel('OAuth 令牌地址',{exact:true}).fill(tokenServer.url);await panel.getByLabel('令牌服务网络范围',{exact:true}).selectOption('private');await panel.getByText('令牌服务信任证书（可选）',{exact:true}).click();await panel.getByLabel('令牌服务附加信任证书（PEM）',{exact:true}).fill(certificate!.cert);await panel.getByLabel('OAuth 令牌地址',{exact:true}).scrollIntoViewIfNeeded();await page.screenshot({path:'/tmp/teloa-oauth-configuration.png'})}
 if(userProvider){
  userProvider.control.subject='team-account'
  await panel.getByLabel('OAuth 授权方式',{exact:true}).selectOption('authorization_code')
  await panel.getByLabel('授权服务发行者',{exact:true}).fill(userProvider.origin)
  await panel.getByRole('button',{name:'显示 OAuth 回调地址',exact:true}).click()
  const redirect=panel.getByLabel('在授权服务中登记此回调地址',{exact:true});await redirect.waitFor();userProvider.control.redirectUri=await redirect.inputValue()
  await panel.getByLabel('OAuth Client ID',{exact:true}).fill(userProvider.clientId)
  await panel.getByLabel('OAuth 登录地址',{exact:true}).fill(userProvider.origin+'/manual-authorize')
  await panel.getByLabel('OAuth 账号查询地址',{exact:true}).fill(userProvider.origin+'/manual-account')
  await panel.getByLabel('OAuth 令牌地址',{exact:true}).fill(userProvider.origin+'/manual-token')
  await panel.getByLabel('令牌服务网络范围',{exact:true}).selectOption('private')
  await panel.getByText('令牌服务信任证书（可选）',{exact:true}).click()
  await panel.getByLabel('令牌服务附加信任证书（PEM）',{exact:true}).fill(certificate!.cert)
 }
 await panel.getByText('代理（可选）',{exact:true}).click();await panel.getByRole('checkbox',{name:'通过代理连接',exact:true}).check()
 await panel.getByLabel('代理地址',{exact:true}).fill('https://user:secret@proxy.example');await panel.getByRole('button',{name:'保存连接',exact:true}).click();await panel.getByRole('alert').waitFor()
 assert.equal(calls.filter(endpoint=>endpoint==='applications/connection').length,0,'代理账号不能写入连接定义')
 await panel.getByLabel('代理地址',{exact:true}).fill(proxy.url)
 await panel.getByRole('checkbox',{name:'代理需要用户名和密码',exact:true}).check();await panel.getByLabel('代理用户名',{exact:true}).fill('browser-proxy-user')
 if(certificate)await panel.getByLabel('代理附加信任证书（PEM，可选）',{exact:true}).fill(certificate.cert)
 await panel.getByLabel('代理地址',{exact:true}).scrollIntoViewIfNeeded();await page.screenshot({path:mcp?'/tmp/teloa-application-proxy-mcp.png':'/tmp/teloa-application-proxy-http.png'})
 if(certificate&&(!mcp||userLogin)){
  await panel.getByText('自定义 HTTPS 信任证书（可选）',{exact:true}).click()
  await panel.getByLabel('附加信任证书（PEM）',{exact:true}).fill('-----BEGIN PRIVATE KEY-----\nYWJjZA==\n-----END PRIVATE KEY-----')
  await panel.getByRole('button',{name:'保存连接',exact:true}).click();await panel.getByRole('alert').waitFor()
  assert.equal(calls.filter(endpoint=>endpoint==='applications/connection').length,0,'私钥不能提交到连接配置')
  await panel.getByLabel('附加信任证书（PEM）',{exact:true}).fill(certificate.cert)
  await page.screenshot({path:'/tmp/teloa-application-certificate-form.png'})
 }
 const firstProxySecret='browser-proxy-secret-'+randomUUID()
 let proxySecret=firstProxySecret
 const proxyPassword=panel.getByLabel('代理密码',{exact:true})
 if(userProvider){
  proxy.requireAuthorization('Basic '+Buffer.from('browser-proxy-user:'+proxySecret).toString('base64'))
  await proxyPassword.fill(proxySecret)
  await panel.getByRole('checkbox',{name:'我已核对代理账号和密码',exact:true}).check()
  const before=calls.filter(endpoint=>endpoint==='applications/list').length
  await panel.getByRole('button',{name:'发现授权服务器',exact:true}).click()
  await panel.getByText('已读取授权服务器端点。',{exact:true}).waitFor()
  assert.equal(await panel.getByLabel('OAuth 登录地址',{exact:true}).inputValue(),userProvider.origin+'/authorize')
  assert.equal(await panel.getByLabel('OAuth 令牌地址',{exact:true}).inputValue(),userProvider.origin+'/token')
  assert.equal(await panel.getByLabel('OAuth 账号查询地址',{exact:true}).inputValue(),userProvider.accountEndpoint)
  assert.equal(calls.filter(endpoint=>endpoint==='applications/list').length,before)
  assert.deepEqual(userProvider.metadataReads,['/.well-known/oauth-authorization-server'])
  assert.deepEqual(userProvider.grants,[])
  assert.equal((await app.list(owner,{})).connections.length,0)
 }
 await panel.getByRole('button',{name:'保存连接',exact:true}).click()
 if(userProvider){
  const retry=panel.getByRole('button',{name:'核对原请求',exact:true,disabled:false})
  await retry.waitFor()
  assert.equal(await proxyPassword.inputValue(),'')
  await retry.click()
 }
 await panel.getByRole('group',{name:'账号与密钥'}).waitFor()
 if(userProvider){
  const saved=await app.list(owner,{})
  assert.equal(saved.connections.length,1)
  assert.equal(saved.proxyCredentials?.length,1)
  assert.equal(calls.filter(endpoint=>endpoint==='applications/connection').length,2)
 }
 assert.deepEqual((await app.list(owner,{})).connections[0]!.proxy,{url:proxy.url,network:'private',authentication:{kind:'basic',username:'browser-proxy-user'},...(certificate?{tls:{caBundle:certificate.cert.trim()}}:{})});await panel.getByText('指定代理：'+proxy.url,{exact:!certificate}).waitFor()
 const proxyEditor=panel.getByRole('group',{name:'代理账号与密码',exact:true}),directoryReads=calls.filter(endpoint=>endpoint==='roles/list'||endpoint==='market-library/list').length
 if(!userProvider){
  await proxyEditor.getByLabel('代理新密码',{exact:true}).fill(proxySecret)
  await proxyEditor.getByRole('checkbox',{name:'我已核对这是上述代理账号的密码',exact:true}).check()
  await proxyEditor.getByRole('button',{name:'保存代理密码',exact:true}).click()
  const retry=panel.getByRole('button',{name:'核对原请求',exact:true})
  await retry.waitFor()
  assert.equal(await proxyEditor.getByLabel('代理新密码',{exact:true}).inputValue(),'')
  await retry.click()
 }
 await proxyEditor.getByText('固定账号：browser-proxy-user · 已配置',{exact:true}).waitFor()
 assert.equal((await app.list(owner,{})).proxyCredentials?.[0]?.version,1)
 assert.ok(!responses.some(value=>value.includes(proxySecret)))
 if(!userProvider){
  proxySecret='browser-proxy-rotated-'+randomUUID()
  await proxyEditor.getByLabel('代理新密码',{exact:true}).fill(proxySecret)
  await proxyEditor.getByRole('checkbox',{name:'我已核对这是上述代理账号的密码',exact:true}).check()
  await proxyEditor.getByRole('button',{name:'放弃代理密码编辑',exact:true}).waitFor()
  await proxyEditor.getByRole('button',{name:'保存代理密码',exact:true}).click()
  await proxyEditor.getByRole('button',{name:'放弃代理密码编辑',exact:true}).waitFor({state:'detached'})
  assert.equal((await app.list(owner,{})).proxyCredentials?.[0]?.version,2)
  assert.equal(calls.filter(endpoint=>endpoint==='roles/list'||endpoint==='market-library/list').length,directoryReads,'代理密码保存和恢复仅刷新连接配置')
 }
 proxy.requireAuthorization('Basic '+Buffer.from('browser-proxy-user:'+proxySecret).toString('base64'))
 await proxyEditor.scrollIntoViewIfNeeded();await page.screenshot({path:mcp?'/tmp/teloa-proxy-password-mcp.png':'/tmp/teloa-proxy-password-http.png'})
 if(certificate&&(!mcp||userLogin)){assert.equal((await app.list(owner,{})).connections[0]!.tls?.caBundle,certificate.cert.trim());await panel.getByText('已添加 1 张信任证书，仅对此连接生效。',{exact:true}).waitFor()}
 const secret=signed?randomBytes(32).toString('base64'):'browser-private-'+randomUUID(),keyLabel=oauth?'客户端密钥':signed?'签名密钥（Base64）':'新密钥'
 remote?.accounts.set(secret,{tools:[applicationMcpTool(),applicationMcpTool('read_alert')]})
 if(userProvider&&remote)userProvider.control.onToken=token=>remote.accounts.set(token,remote.accounts.get(secret)!)
 if(userProvider){
  await panel.getByLabel('身份名称',{exact:true}).fill('团队共享身份')
  const before=calls.filter(endpoint=>endpoint==='applications/list').length
  const [popup]=await Promise.all([page.waitForEvent('popup'),panel.getByRole('button',{name:'登录并保存调用身份',exact:true}).click()])
  await popup.getByText(/授权已保存|OAuth 授权未保存/).waitFor()
  const accountHost=new URL(userProvider.accountEndpoint).host
  assert.ok(proxy.requests.some(row=>row.authority===accountHost),`账号端点 ${accountHost} 未经代理收到请求，实际 CONNECT ${proxy.requests.map(row=>row.authority).join(', ')}`)
  assert.match(await popup.locator('body').innerText(),/授权已保存/)
  await panel.getByText('调用身份已保存。',{exact:true}).waitFor();await popup.close()
  assert.equal(calls.filter(endpoint=>endpoint==='applications/list').length,before+1)
  assert.equal((await app.list(owner,{})).bindings.length,0)
  assert.deepEqual(userProvider.grants,['authorization_code'])
  for(const token of userProvider.issued)assert.equal(responses.some(value=>value.includes(token.accessToken)||value.includes(token.refreshToken)),false)
 }else{
  if(tokenServer){tokenServer.accounts.set('team-account',{secret,scopes:['logs.read']});tokenServer.control.onToken=(_clientId,token)=>remote!.accounts.set(token,remote!.accounts.get(secret)!)}await panel.getByLabel('身份名称',{exact:true}).fill('团队共享身份');await panel.getByLabel(oauth?'OAuth Client ID':signed?'签名密钥标识':'上游账号标识').fill('team-account');await panel.getByLabel(keyLabel,{exact:true}).fill(secret);await panel.getByRole('checkbox',{name:/我已核对，新密钥/}).check();await panel.getByRole('button',{name:'保存调用身份',exact:true}).click()
  await panel.getByRole('button',{name:'核对原请求',exact:true}).waitFor();assert.equal(await panel.getByLabel(keyLabel,{exact:true}).inputValue(),'');await panel.getByRole('button',{name:'核对原请求',exact:true}).click();await panel.getByText('密钥不回显。下方填写新密钥会替换当前材料。',{exact:true}).waitFor()
 }
 assert.equal((await app.list(owner,{})).credentials.length,1);assert.equal(responses.some(value=>value.includes(secret)),false)
 for(const employee of employees){await panel.getByLabel('使用主体',{exact:true}).selectOption(employee.id);await panel.getByLabel('采用账号',{exact:true}).selectOption({label:'团队共享身份 · team-account'});await panel.getByRole('button',{name:'保存身份绑定',exact:true}).click();if(mcp){await panel.getByText('尚未发现当前身份的工具目录。',{exact:true}).waitFor();await panel.getByRole('button',{name:'发现或刷新此身份的工具',exact:true}).click()}await panel.getByRole('checkbox',{name:mcp?/search_logs/:/读取（作者标注）/}).waitFor()}
 if(mcp){
  await proxyEditor.getByLabel('代理新密码',{exact:true}).fill(proxySecret);await proxyEditor.getByRole('checkbox',{name:'我已核对这是上述代理账号的密码',exact:true}).check();await proxyEditor.getByRole('button',{name:'放弃代理密码编辑',exact:true}).waitFor()
  await proxyEditor.getByRole('button',{name:'保存代理密码',exact:true}).click();await proxyEditor.getByRole('button',{name:'放弃代理密码编辑',exact:true}).waitFor({state:'detached'});await panel.getByText('尚未发现当前身份的工具目录。',{exact:true}).waitFor()
  for(const employee of employees){await panel.getByLabel('使用主体',{exact:true}).selectOption(employee.id);await panel.getByRole('button',{name:'发现或刷新此身份的工具',exact:true}).click();await panel.getByRole('checkbox',{name:/search_logs/}).waitFor()}
  assert.equal((await app.list(owner,{})).proxyCredentials?.[0]?.materialRevision,userProvider?2:3)
 }
 const view=await app.list(owner,{});assert.equal(view.bindings.length,2);assert.equal(new Set(view.bindings.map(row=>row.credentialId)).size,1)
 const discoveryBefore=remote?{initialize:remote.counts.initialize,list:remote.counts.list}:undefined
 for(const name of ['生产日志（更名）','生产日志']){
  await panel.getByLabel('显示名称',{exact:true}).fill(name);await panel.getByRole('button',{name:'保存名称',exact:true}).click();await panel.getByRole('button',{name:'保存名称',exact:true,disabled:true}).waitFor()
  assert.equal((await app.list(owner,{})).connections[0]!.name,name)
  await panel.getByRole('checkbox',{name:mcp?/search_logs/:/读取（作者标注）/}).waitFor()
 }
 assert.equal((await app.list(owner,{})).connections[0]!.authorizationVersion,view.connections[0]!.authorizationVersion)
 if(remote)assert.deepEqual({initialize:remote.counts.initialize,list:remote.counts.list},discoveryBefore)
 if(tokenServer){assert.ok(tokenServer.requests.length>0);assert.equal(JSON.stringify(await app.list(owner,{})).includes(secret),false);assert.equal((await app.list(owner,{})).connections[0]!.oauth?.tokenEndpoint,tokenServer.url);for(const issued of tokenServer.issued)assert.equal(responses.some(value=>value.includes(issued.token)),false)}
 const nameEditor=panel.getByRole('group',{name:'连接显示名称',exact:true})
 await nameEditor.getByLabel('显示名称',{exact:true}).fill('尚未保存的名称')
 const latest=(await app.list(owner,{})).connections[0]!
 await app.saveConnection(owner,{requestId:randomUUID(),id:latest.id,expectedVersion:latest.version,libraryEntryId:latest.libraryEntryId,name:'其他页面已改名',environment:latest.environment,baseUrl:latest.baseUrl,network:latest.network,...(latest.tls?{tls:latest.tls}:{}),...(latest.proxy?{proxy:latest.proxy}:{}),...(latest.oauth?{oauth:latest.oauth}:{}),state:latest.state})
 await panel.getByRole('button',{name:'刷新配置',exact:true}).click();await panel.getByRole('button',{name:'刷新配置',exact:true,disabled:false}).waitFor()
 assert.equal(await nameEditor.getByLabel('显示名称',{exact:true}).inputValue(),'尚未保存的名称')
 await nameEditor.getByRole('button',{name:'保存名称',exact:true}).click();await panel.getByRole('alert').waitFor();assert.equal((await app.list(owner,{})).connections[0]!.name,'其他页面已改名')
 await nameEditor.getByRole('button',{name:'取消编辑',exact:true}).click();assert.equal(await nameEditor.getByLabel('显示名称',{exact:true}).inputValue(),'其他页面已改名')
 await nameEditor.getByLabel('显示名称',{exact:true}).fill('生产日志');await nameEditor.getByRole('button',{name:'保存名称',exact:true}).click();await nameEditor.getByRole('button',{name:'保存名称',exact:true,disabled:true}).waitFor()
 await nameEditor.scrollIntoViewIfNeeded();await page.screenshot({path:mcp?'/tmp/teloa-connection-name-mcp.png':'/tmp/teloa-connection-name-http.png'})
 assert.equal((await grants.get(owner,{roleId:employees[0]!.id})).grant,null);assert.equal((await grants.get(owner,{roleId:employees[1]!.id})).grant,null)
 await panel.getByLabel('使用主体',{exact:true}).selectOption(employees[0]!.id);await panel.getByRole('checkbox',{name:mcp?/search_logs/:/读取（作者标注）/}).check();await panel.getByLabel('执行确认',{exact:true}).selectOption('never');await panel.getByLabel(/参数允许值/).fill(mcp?'{"tenant":["security"]}':'{"query":["index=security"]}');await panel.getByRole('button',{name:'保存操作授权',exact:true}).click()
 await panel.getByRole('button',{name:'核对原请求',exact:true}).click();await panel.getByRole('button',{name:'将此连接设为后续工作的默认目标'}).waitFor()
 await panel.getByRole('button',{name:'将此连接设为后续工作的默认目标'}).click();await panel.getByText('当前默认连接：生产日志',{exact:false}).waitFor()
 const allowed=(await grants.get(owner,{roleId:employees[0]!.id})).grant;assert.equal(allowed?.rules[0]?.allowed[0]?.confirmation,'never');assert.equal((await grants.get(owner,{roleId:employees[1]!.id})).grant,null)
 const selection=panel.getByRole('region',{name:'员工应用选择',exact:true});let selectionReads=calls.filter(c=>c==='roles/list'||c==='market-library/list').length
 await selection.getByRole('button',{name:'后续工作不再选用',exact:true}).click();await panel.getByRole('button',{name:'核对原请求',exact:true}).waitFor();if(!mcp){await page.reload();await page.getByRole('button',{name:'配置连接与调用身份'}).click();await panel.getByRole('button',{name:'核对原请求',exact:true}).waitFor();selectionReads=calls.filter(c=>c==='roles/list'||c==='market-library/list').length}await panel.getByRole('button',{name:'核对原请求',exact:true}).click();if(!mcp){await panel.getByLabel('应用连接',{exact:true}).selectOption(view.connections[0]!.id);await panel.getByLabel('使用主体',{exact:true}).selectOption(employees[0]!.id);}await selection.getByText('后续工作尚未选用此连接。',{exact:true}).waitFor()
 assert.equal((await app.list(owner,{})).defaults.length,0);assert.deepEqual((await app.list(owner,{})).bindings,view.bindings);assert.deepEqual((await grants.get(owner,{roleId:employees[0]!.id})).grant,allowed)
 assert.equal(await panel.getByRole('button',{name:'将此连接设为后续工作的默认目标'}).isDisabled(),true)
 await selection.getByRole('button',{name:'为后续工作选用',exact:true}).click();await selection.getByText('后续工作已选用此连接。',{exact:true}).waitFor();assert.equal((await app.list(owner,{})).selections![0]!.version,2)
 assert.equal(calls.filter(c=>c==='roles/list'||c==='market-library/list').length,selectionReads,'选择只重读应用配置，不重读员工和安装目录')
 await panel.getByRole('button',{name:'将此连接设为后续工作的默认目标'}).click();await panel.getByText('当前默认连接：生产日志',{exact:false}).waitFor()
 if(!mcp){await selection.scrollIntoViewIfNeeded();await page.screenshot({path:'/tmp/teloa-application-selection-acceptance.png'})}
 if(remote){
  const refresh=()=>panel.getByRole('button',{name:'发现或刷新此身份的工具',exact:true}).click()
  remote.accounts.get(secret)!.tools.push(applicationMcpTool('new_action'));await refresh();await panel.getByRole('checkbox',{name:/new_action/}).waitFor();assert.equal(await panel.getByRole('checkbox',{name:/new_action/}).isChecked(),false);assert.equal(await panel.getByRole('checkbox',{name:/search_logs/}).isChecked(),true)
  remote.accounts.get(secret)!.tools[0]={...applicationMcpTool(),description:'查询用途已变化'};await refresh();await panel.getByText('工具定义已变化，重新勾选才会采用当前版本。',{exact:true}).waitFor();assert.equal(await panel.getByRole('checkbox',{name:/search_logs/}).isChecked(),false)
  const oldHash=allowed!.rules[0]!.allowed[0]!.toolHash;await panel.getByRole('checkbox',{name:/search_logs/}).check();await Promise.all([page.waitForResponse((response:any)=>response.url().endsWith('/rpc')&&response.request().postDataJSON()?.endpoint==='role-tools/change'),panel.getByRole('button',{name:'保存操作授权',exact:true}).click()]);assert.notEqual((await grants.get(owner,{roleId:employees[0]!.id})).grant!.rules[0]!.allowed[0]!.toolHash,oldHash)
  await panel.getByLabel('使用主体',{exact:true}).selectOption(employees[1]!.id);remote.accounts.get(secret)!.tools=[];await refresh();await panel.getByText('发现成功：该身份没有可见工具。',{exact:true}).waitFor()
  remote.accounts.get(secret)!.failList=true;await refresh();await panel.getByText('工具发现失败；旧目录暂不可调用。',{exact:true}).waitFor()
  remote.accounts.set(secret,{tools:[applicationMcpTool()]});for(const issued of tokenServer?.issued??[])remote.accounts.set(issued.token,remote.accounts.get(secret)!);for(const issued of userProvider?.issued??[])remote.accounts.set(issued.accessToken,remote.accounts.get(secret)!);await refresh();await panel.getByRole('checkbox',{name:/search_logs/}).waitFor();assert.equal((await grants.get(owner,{roleId:employees[1]!.id})).grant,null)
 }
 await panel.getByLabel('使用主体',{exact:true}).selectOption(employees[1]!.id);assert.equal(await panel.getByRole('checkbox',{name:mcp?/search_logs/:/读取（作者标注）/}).isChecked(),false)
 await panel.getByLabel('使用主体',{exact:true}).selectOption('owner');await panel.getByText('本人普通对话使用这里绑定的账号和已选操作。',{exact:false}).waitFor()
 await panel.getByLabel('采用账号',{exact:true}).selectOption({label:'团队共享身份 · team-account'});await panel.getByRole('button',{name:'保存身份绑定',exact:true}).click()
 if(mcp){await panel.getByText('尚未发现当前身份的工具目录。',{exact:true}).waitFor();await panel.getByRole('button',{name:'发现或刷新此身份的工具',exact:true}).click()}
 await panel.getByRole('checkbox',{name:mcp?/search_logs/:/读取（作者标注）/}).check();await panel.getByLabel('执行确认',{exact:true}).selectOption('never')
 await Promise.all([page.waitForResponse((response:any)=>response.url().endsWith('/rpc')&&response.request().postDataJSON()?.endpoint==='applications/permissions'),panel.getByRole('button',{name:'保存操作授权',exact:true}).click()])
 assert.equal((await app.list(owner,{})).ownerPermissions.length,1);assert.equal((await grants.get(owner,{roleId:employees[1]!.id})).grant,null)
 const caller=await app.prepareConversation(owner,{sessionId:randomUUID(),conversation:{messageId:randomUUID(),seq:1,contextFingerprint:'a'.repeat(64)}})
 assert.match(JSON.stringify(await app.describeConversation(owner,caller,{})),/"state":"ready"/)
 if(!mcp){
  await panel.getByRole('checkbox',{name:'单独授权受限 HTTP',exact:true}).check();assert.equal(await panel.getByRole('button',{name:'保存操作授权',exact:true}).isDisabled(),true)
  const scope=panel.getByRole('group',{name:'受限 HTTP 范围',exact:true})
  await scope.getByLabel('允许的路径',{exact:true}).fill('/search/jobs');await scope.getByRole('checkbox',{name:'POST',exact:true}).check();await scope.getByLabel('请求体格式',{exact:true}).selectOption('json')
  const fields=scope.getByRole('group',{name:'请求体字段',exact:true});await fields.getByLabel('允许的字段（每行一个）',{exact:true}).fill('index\nquery');await fields.getByLabel('必须提供的字段及允许值',{exact:true}).fill('{')
  assert.equal(await panel.getByRole('button',{name:'保存操作授权',exact:true}).isDisabled(),true)
  await fields.getByLabel('必须提供的字段及允许值',{exact:true}).fill('{"index":["security"]}')
  await Promise.all([page.waitForResponse((response:any)=>response.url().endsWith('/rpc')&&response.request().postDataJSON()?.endpoint==='applications/permissions'),panel.getByRole('button',{name:'保存操作授权',exact:true}).click()])
  const permissions=(await app.list(owner,{})).ownerPermissions;assert.equal(permissions.length,2);assert.match(permissions.find(row=>row.httpScope)?.httpScope??'',/"index":\["security"\]/)
  const fresh=await app.prepareConversation(owner,{sessionId:randomUUID(),conversation:{messageId:randomUUID(),seq:1,contextFingerprint:'a'.repeat(64)}})
  await app.authorize(owner,fresh,{application:'example.apps/logs',operation:'@http',parameters:{method:'POST',path:'/search/jobs',body:{index:'security',query:'event=1'}}})
  await assert.rejects(app.authorize(owner,fresh,{application:'example.apps/logs',operation:'@http',parameters:{method:'POST',path:'/search/jobs',body:{index:'other',query:'event=1'}}}),{code:'teloa/forbidden'})
  await page.reload();await page.getByRole('button',{name:'配置连接与调用身份'}).click();await panel.getByLabel('应用连接',{exact:true}).selectOption({label:'生产日志 · 生产'});await panel.getByRole('checkbox',{name:'单独授权受限 HTTP',exact:true}).waitFor();assert.equal(await panel.getByRole('checkbox',{name:'单独授权受限 HTTP',exact:true}).isChecked(),true)
  assert.equal(await panel.getByLabel('允许的路径',{exact:true}).inputValue(),'/search/jobs')
  await panel.getByLabel('允许的路径',{exact:true}).fill('/search/local-draft')
  const prior=await app.list(owner,{}),remoteGrants=prior.ownerPermissions.map(grant=>{if(!grant.httpScope)return grant;const scope=JSON.parse(grant.httpScope);scope.rules[0].paths[0].path='/search/remote';return {...grant,httpScope:JSON.stringify(scope)}})
  await app.saveOwnerPermissions(owner,{requestId:randomUUID(),expectedVersion:prior.ownerPermissionVersion,grants:remoteGrants})
  await panel.getByRole('button',{name:'刷新配置',exact:true}).click();await panel.getByText('编辑期间本人授权已变化，请重新读取后核对范围。',{exact:true}).waitFor();assert.equal(await panel.getByRole('button',{name:'保存操作授权',exact:true}).isDisabled(),true)
  assert.equal(await panel.getByLabel('允许的路径',{exact:true}).inputValue(),'/search/local-draft')
  await panel.getByRole('button',{name:'重新读取授权（放弃未保存修改）',exact:true}).click();await panel.getByRole('button',{name:'重新读取授权（放弃未保存修改）',exact:true}).waitFor({state:'hidden'})
  assert.equal(await panel.getByLabel('允许的路径',{exact:true}).inputValue(),'/search/remote')
  assert.equal(await panel.getByRole('button',{name:'关联旧技能 HTTP 调用',exact:true}).count(),0)

 }
 for(const width of [320,390,1100]){await page.setViewportSize({width,height:1000});assert.ok(await page.evaluate(()=>document.documentElement.scrollWidth<=innerWidth+1),'布局不横向溢出：'+width)}
 const beforeDisable=(await app.list(owner,{})).connections[0]!
 await panel.getByRole('button',{name:'停用连接（后续调用立即停止）',exact:true}).click();await panel.getByRole('button',{name:'重新启用连接',exact:true}).waitFor();assert.equal((await app.list(owner,{})).connections[0]!.state,'disabled')
 await panel.getByRole('button',{name:'重新启用连接',exact:true}).click();await panel.getByRole('button',{name:'停用连接（后续调用立即停止）',exact:true}).waitFor();assert.equal((await app.list(owner,{})).connections[0]!.authorizationVersion,beforeDisable.authorizationVersion!+2)
 assert.ok(!await page.evaluate((secret:string)=>JSON.stringify(localStorage).includes(secret)||JSON.stringify(sessionStorage).includes(secret)||document.body.innerText.includes(secret),secret));assert.deepEqual(errors,[])
 assert.equal((await app.list(owner,{})).connections.find(row=>row.id===view.connections[0]!.id)!.proxy!.url,proxy.url)
 if(remote){assert.ok(proxy.requests.length>0);assert.ok(proxy.requests.every(row=>!row.headers.authorization&&row.headers['proxy-authorization']==='Basic '+Buffer.from('browser-proxy-user:'+proxySecret).toString('base64')))}
 for(const value of [firstProxySecret,proxySecret])assert.ok(!await page.evaluate((secret:string)=>JSON.stringify(localStorage).includes(secret)||JSON.stringify(sessionStorage).includes(secret)||document.body.innerText.includes(secret),value))
 await page.setViewportSize({width:390,height:1000});await panel.getByRole('group',{name:'身份绑定与操作授权',exact:true}).scrollIntoViewIfNeeded();await page.screenshot({path:mcp?'/tmp/teloa-skill-http-mcp-regression.png':'/tmp/teloa-skill-http-application-acceptance.png'})

})
