import test from 'node:test'
import assert from 'node:assert/strict'
import {randomUUID} from 'node:crypto'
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
// @ts-expect-error 本工作树的真实浏览器驱动。
import {loadPlaywright,launchOptions} from '../../client/ui-workbench/tests/fixtures/load-playwright.mjs'

test('浏览器配置应用、共享身份与独立员工权限，保存重试不重复创建，密钥不回显或写入本地存储',{timeout:90000},async t=>{
 useLocalContainerRuntime();const root=fileURLToPath(new URL('../../../',import.meta.url)),client=fileURLToPath(new URL('../../client/ui-workbench/src/client/',import.meta.url)),temp=await mkdtemp(join(root,'.runtime-application-access-'));t.after(()=>rm(temp,{recursive:true,force:true}))
 const container=await new PostgreSqlContainer('postgres@sha256:18cfe3ef5e6815560c98237d6216d1e5119702fb0f3894c8785dd58b8bbe5d73').start(),pool=new Pool({connectionString:container.getConnectionUri()});t.after(async()=>{await pool.end();await container.stop()})
 await initializeMarketContents(pool);await initializeApplicationAccess(pool);await initializeRoles(pool);await initializeCollaboration(pool);await initializeGroupAgentGrants(pool);await initializeTasks(pool);await initializeRoleToolGrants(pool);await initializeRoleLifecycle(pool)
 const owner=randomUUID(),identity={id:randomUUID,now:()=>new Date().toISOString()},market=new MarketContentStore(pool,identity),library=new MarketLibraryService(pool,market,identity),roles=new RoleService(pool,identity),lifecycle=new RoleLifecycleService(pool,identity),app=new ApplicationAccessService(pool,market,applicationMaterialStore(memoryCredentialPort()),identity),handler=createApplicationAccessHandler(owner,async()=>app),grants=new RoleToolGrantService(pool,identity.now,(db,actor,role,rules)=>validateApplicationGrants(db,actor,{kind:'employee',id:role.id},rules)),pack=applicationPackage({skill:false})
 const {content}=await market.import({ownerId:owner,kind:'human'},{kind:'industry-template',requestId:randomUUID(),source:{kind:'upload',name:'浏览器验收'},manifestPath:'teloa.json',files:pack.files,references:[]})
 await library.install(owner,{requestId:randomUUID(),contentId:content.id,contentHash:content.hash,resourceIds:['app']})
 const employees=[]
 for(const name of ['分析员甲','分析员乙']){const role=await roles.create(owner,{requestId:randomUUID(),fields:{name,kind:'employee',scopes:['general'],duty:'核对日志',dataScope:'允许的日志',executionScope:'明确操作',skills:[],knowledge:[],responsibility:{triggers:[],autonomousActions:[],confirmationPoints:[],escalationRules:[],deliveryChecks:[]}}});employees.push((await lifecycle.change(owner,{roleId:role.id,expectedVersion:role.version,action:'pause',reason:'配置应用'})).role)}
 await writeFile(join(temp,'fixture.tsx'),`import React from 'react';import {createRoot} from 'react-dom/client';import {ApplicationAccessProvider,ApplicationAccessPanel} from ${JSON.stringify(join(client,'ApplicationAccessPanel.tsx'))};import {createApplicationAccessApi} from ${JSON.stringify(join(client,'application-access-api.ts'))};import {createRoleApi} from ${JSON.stringify(join(client,'role-api.ts'))};import {createRoleToolGrantApi} from ${JSON.stringify(join(client,'role-tool-grant-api.ts'))};import {I18nProvider} from ${JSON.stringify(join(client,'i18n/provider.tsx'))};import {translateMessage} from ${JSON.stringify(join(client,'i18n/messages.ts'))};
const call=async(endpoint,payload)=>{const result=await(await fetch('/rpc',{method:'POST',headers:{'content-type':'application/json'},body:JSON.stringify({endpoint,payload})})).json();if(!result.ok)throw Object.assign(Error(result.message),{code:result.code,rejected:true});return result.value};let saved=null;const grantApi=createRoleToolGrantApi(call,{read:()=>saved,write:value=>{saved=value},clear:()=>{saved=null}});const api=createApplicationAccessApi(call,createRoleApi(call),grantApi);const snapshot={locale:'zh-CN',dshLocale:'zh',revision:1},runtime={t:(key,params)=>translateMessage('zh-CN',key,params),subscribe:()=>()=>{},getSnapshot:()=>snapshot};createRoot(document.getElementById('root')).render(<I18nProvider runtime={runtime}><ApplicationAccessProvider api={api}><ApplicationAccessPanel definition={${JSON.stringify(pack.definition)}}/></ApplicationAccessProvider></I18nProvider>);`)
 const built=await build({configFile:false,root,logLevel:'silent',define:{'process.env.NODE_ENV':'"development"'},build:{write:false,minify:false,rollupOptions:{external:(id:string)=>id.startsWith('node:'),treeshake:{moduleSideEffects:false}},lib:{entry:join(temp,'fixture.tsx'),name:'ApplicationAccessFixture',formats:['iife']}}}),chunks=(Array.isArray(built)?built:[built]).flatMap(bundle=>'output'in bundle?bundle.output:[]),script=chunks.flatMap(file=>file.type==='chunk'?[file.code]:[]).join('\n'),styles=chunks.flatMap(file=>file.type==='asset'&&file.fileName.endsWith('.css')?[file.source]:[]).join('\n')
 const browser=await loadPlaywright().chromium.launch(launchOptions());t.after(()=>browser.close());const page=await browser.newPage({viewport:{width:390,height:1000}});page.setDefaultTimeout(10000)
 const errors:string[]=[],calls:string[]=[],responses:string[]=[];let dropCredential=true,dropPermissions=true
 page.on('pageerror',(error:Error)=>errors.push(error.message))
 await page.route('**/*',async(route:any)=>{const url=new URL(route.request().url());if(url.pathname==='/')return route.fulfill({contentType:'text/html; charset=utf-8',body:'<!doctype html><meta charset="utf-8"><style>:root{font-size:20px}body{margin:12px;background:#222;color:#ddd;font-family:system-ui}'+styles+'</style><div id="root"></div><script src="/fixture.js"></script>'});if(url.pathname==='/fixture.js')return route.fulfill({contentType:'text/javascript',body:script});if(url.pathname!=='/rpc')return route.abort()
  const {endpoint,payload}=route.request().postDataJSON();calls.push(endpoint)
  try{const value=endpoint.startsWith('applications/')?await handler(endpoint,payload,()=>{}):endpoint==='market-library/list'?await library.list(owner,payload):endpoint==='roles/list'?await roles.list(owner,{}):endpoint==='role-tools/get'?await grants.get(owner,payload):endpoint==='role-tools/change'?await grants.change(owner,payload):assert.fail(endpoint)
   if(endpoint==='applications/credential'&&dropCredential){dropCredential=false;return route.abort('failed')}
   if(endpoint==='role-tools/change'&&dropPermissions){dropPermissions=false;return route.abort('failed')}
   responses.push(JSON.stringify(value));return route.fulfill({json:{ok:true,value}})
  }catch(error){return route.fulfill({json:{ok:false,code:(error as any).code,message:(error as Error).message}})}
 })
 await page.goto('http://127.0.0.1/');assert.equal(calls.length,0)
 await page.getByRole('button',{name:'配置连接与调用身份'}).click();const panel=page.getByRole('region',{name:'应用连接与身份'});await panel.getByLabel('连接名称',{exact:true}).fill('生产日志');await panel.getByLabel('环境名称（例如生产、测试）').fill('生产');await panel.getByLabel('服务基础地址').fill('https://logs.example.com:8089')
 await panel.getByRole('button',{name:'保存连接',exact:true}).click();await panel.getByRole('group',{name:'账号与密钥'}).waitFor()
 const secret='browser-private-'+randomUUID();await panel.getByLabel('身份名称',{exact:true}).fill('团队共享身份');await panel.getByLabel('上游账号标识').fill('team-account');await panel.getByLabel('新密钥',{exact:true}).fill(secret);await panel.getByRole('checkbox',{name:/我已核对/}).check();await panel.getByRole('button',{name:'保存调用身份',exact:true}).click()
 await panel.getByRole('button',{name:'核对原请求',exact:true}).waitFor();assert.equal(await panel.getByLabel('新密钥',{exact:true}).inputValue(),'');await panel.getByRole('button',{name:'核对原请求',exact:true}).click();await panel.getByText('密钥不回显。下方填写新密钥会替换当前材料。',{exact:true}).waitFor()
 assert.equal((await app.list(owner,{})).credentials.length,1);assert.equal(responses.some(value=>value.includes(secret)),false)
 for(const employee of employees){await panel.getByLabel('使用主体',{exact:true}).selectOption(employee.id);await panel.getByLabel('采用账号',{exact:true}).selectOption({label:'团队共享身份 · team-account'});await panel.getByRole('button',{name:'保存身份绑定',exact:true}).click();await panel.getByRole('checkbox',{name:/读取（作者标注）/}).waitFor()}
 const view=await app.list(owner,{});assert.equal(view.bindings.length,2);assert.equal(new Set(view.bindings.map(row=>row.credentialId)).size,1)
 assert.equal((await grants.get(owner,{roleId:employees[0]!.id})).grant,null);assert.equal((await grants.get(owner,{roleId:employees[1]!.id})).grant,null)
 await panel.getByLabel('使用主体',{exact:true}).selectOption(employees[0]!.id);await panel.getByRole('checkbox',{name:/读取（作者标注）/}).check();await panel.getByLabel('执行确认',{exact:true}).selectOption('never');await panel.getByLabel(/参数允许值/).fill('{"query":["index=security"]}');await panel.getByRole('button',{name:'保存操作授权',exact:true}).click()
 await panel.getByRole('button',{name:'核对原请求',exact:true}).click();await panel.getByRole('button',{name:'将此连接设为后续工作的默认目标'}).waitFor()
 await panel.getByRole('button',{name:'将此连接设为后续工作的默认目标'}).click();await panel.getByText('当前默认连接：生产日志',{exact:false}).waitFor()
 const allowed=(await grants.get(owner,{roleId:employees[0]!.id})).grant;assert.equal(allowed?.rules[0]?.allowed[0]?.confirmation,'never');assert.equal((await grants.get(owner,{roleId:employees[1]!.id})).grant,null)
 await panel.getByLabel('使用主体',{exact:true}).selectOption(employees[1]!.id);assert.equal(await panel.getByRole('checkbox',{name:/读取（作者标注）/}).isChecked(),false)
 for(const width of [320,390,1100]){await page.setViewportSize({width,height:1000});assert.ok(await page.evaluate(()=>document.documentElement.scrollWidth<=innerWidth+1),'布局不横向溢出：'+width)}
 assert.ok(!await page.evaluate((secret:string)=>JSON.stringify(localStorage).includes(secret)||JSON.stringify(sessionStorage).includes(secret)||document.body.innerText.includes(secret),secret));assert.deepEqual(errors,[])
 await page.setViewportSize({width:390,height:1000});await panel.getByRole('group',{name:'身份绑定与操作授权'}).scrollIntoViewIfNeeded();await page.screenshot({path:'/tmp/teloa-application-access-acceptance.png'})
})
