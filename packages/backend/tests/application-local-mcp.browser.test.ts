import test from 'node:test'
import assert from 'node:assert/strict'
import {randomUUID,randomBytes,createHash} from 'node:crypto'
import {mkdtemp,readFile,writeFile,mkdir,rm} from 'node:fs/promises'
import {execFile} from 'node:child_process'
import {promisify} from 'node:util'
import {join} from 'node:path'
import {fileURLToPath} from 'node:url'
import {build} from 'vite'
import {PostgreSqlContainer} from '@testcontainers/postgresql'
import {readApplicationDefinition,applicationOperationGrants} from '@teloa/contract'
import {Pool,stopTestContainer} from './postgres-test-lifecycle.ts'
import {useLocalContainerRuntime} from './testcontainers-env.ts'
import {initializeTeloaDatabase} from '../src/work/initialize-database.ts'
import {MarketContentStore} from '../src/market/content-store.ts'
import {MarketLibraryService} from '../src/market/library.ts'
import {ApplicationAccessService,validateApplicationGrants} from '../src/work/application-access.ts'
import {RoleService} from '../src/work/roles.ts'
import {RoleToolGrantService} from '../src/work/role-tool-grants.ts'
import {testRoleResponsibility} from './role-test-fixture.ts'
import {applicationPackage} from './fixtures/application-package.ts'
import {startExecutorService} from '../../executor/src/service.ts'
import {DockerEngine} from '../../executor/src/docker.ts'
import {createApplicationAccessHandler} from '../../harness-dsh/src/application-access.ts'
import {applicationMaterialStore} from '../../harness-dsh/src/application-credentials.ts'
import {memoryCredentialPort} from '../../harness-dsh/src/managed-mcp-credentials.ts'
import {createApplicationMcpRuntime} from '../../harness-dsh/src/application-mcp.ts'
import {createApplicationLocalMcpRuntime} from '../../harness-dsh/src/application-mcp-local.ts'
import {applicationExecutorStatus,createApplicationProgramProvider,readApplicationExecutor} from '../../harness-dsh/src/application-program-provider.ts'
// @ts-expect-error 本工作树的真实浏览器驱动。
import {loadPlaywright,launchOptions} from '../../client/ui-workbench/tests/fixtures/load-playwright.mjs'

test('浏览器准备真实本地 MCP：节点状态、明确程序许可、丢回包恢复、独立工具授权和撤销',{timeout:300000},async t=>{
 useLocalContainerRuntime();const host=process.env.DOCKER_HOST!;assert.ok(host.startsWith('unix://'))
 const root=fileURLToPath(new URL('../../../',import.meta.url)),client=join(root,'packages/client/ui-workbench/src/client'),temp=await mkdtemp(join(root,'.runtime-local-mcp-ui-')),runtimeRoot=await mkdtemp('/tmp/teloa-ui-exec-'),image=(await readFile(join(root,'Dockerfile'),'utf8')).match(/^FROM (\S+)/)![1]!,engine=new DockerEngine(host.slice(7)),installationId=randomUUID(),controlToken=randomBytes(32).toString('hex')
 t.after(async()=>{await rm(temp,{recursive:true,force:true});await rm(runtimeRoot,{recursive:true,force:true})})
 if(!await engine.request('GET','/images/'+encodeURIComponent(image)+'/json',undefined,AbortSignal.timeout(15000),true))await promisify(execFile)('docker',['--host',host,'pull',image],{timeout:180000,maxBuffer:1024*1024})
 const database=await new PostgreSqlContainer('postgres@sha256:18cfe3ef5e6815560c98237d6216d1e5119702fb0f3894c8785dd58b8bbe5d73').start(),pool=new Pool({connectionString:database.getConnectionUri()});t.after(async()=>{await pool.end();await stopTestContainer(database)});await initializeTeloaDatabase(pool)
 const owner=randomUUID(),identity={id:randomUUID,now:()=>new Date().toISOString()},market=new MarketContentStore(pool,identity),library=new MarketLibraryService(pool,market,identity),roles=new RoleService(pool,identity),app=new ApplicationAccessService(pool,market,applicationMaterialStore(memoryCredentialPort()),identity),grants=new RoleToolGrantService(pool,identity.now,(db,actor,role,rules)=>validateApplicationGrants(db,actor,{kind:'employee',id:role.id},rules))
 const employee=await roles.create(owner,{requestId:randomUUID(),fields:{name:'本地工具使用者',kind:'employee',scopes:['general'],duty:'使用明确授权工具',dataScope:'当前任务',executionScope:'明确操作',skills:[],knowledge:[],responsibility:testRoleResponsibility}},{state:'paused'})
 const lock=await readFile(new URL('../../harness-dsh/tests/fixtures/container-mcp-filesystem.package-lock.json',import.meta.url)),pkg=JSON.parse(lock.toString()).packages['node_modules/@modelcontextprotocol/server-filesystem'],pack=applicationPackage({stdio:true,skill:false})
 pack.definition=readApplicationDefinition({...pack.definition,capabilities:{kind:'mcp',transport:'stdio',discovery:'per-identity',requiredTools:[],program:{runtime:'node',package:'@modelcontextprotocol/server-filesystem',version:pkg.version,integrity:pkg.integrity,bin:'dist/index.js',args:['/work'],credentials:[{field:'token',variable:'LOGS_TOKEN'}],baseUrlVariable:'LOGS_URL',dependencyLock:{path:'package-lock.json',sha256:createHash('sha256').update(lock).digest('hex')}}}})
 pack.files=pack.files.map(file=>file.path==='app.json'?{...file,bytes:new TextEncoder().encode(JSON.stringify(pack.definition))}:file.path==='package-lock.json'?{...file,bytes:Uint8Array.from(lock)}:file)
 const {content}=await market.import({ownerId:owner,kind:'human'},{kind:'industry-template',requestId:randomUUID(),source:{kind:'upload',name:'本地程序浏览器验收'},manifestPath:'teloa.json',files:pack.files,references:[]});await library.install(owner,{requestId:randomUUID(),contentId:content.id,contentHash:content.hash,resourceIds:['app']})
 let executor:Awaited<ReturnType<typeof startExecutorService>>|undefined,preparations=0
 const provider=createApplicationProgramProvider(owner,async()=>app,runtimeRoot),local=createApplicationLocalMcpRuntime(owner,async()=>app,async(...args)=>{preparations++;return provider(...args)}),runtime=createApplicationMcpRuntime(owner,async()=>app,undefined,local),handler=createApplicationAccessHandler(owner,async()=>app,(input,current)=>runtime.discover(input,current,AbortSignal.timeout(120000)),undefined,()=>applicationExecutorStatus(runtimeRoot))
 t.after(async()=>{try{await runtime.dispose()}finally{await executor?.close();const filters=encodeURIComponent(JSON.stringify({label:['ai.teloa.executor.installation='+installationId]}));assert.deepEqual(await engine.request('GET','/containers/json?all=1&filters='+filters),[]);assert.deepEqual((await engine.request('GET','/volumes?filters='+filters)).Volumes??[],[])}})
 await writeFile(join(temp,'fixture.tsx'),`import React from 'react';import {createRoot} from 'react-dom/client';import {ApplicationAccessProvider,ApplicationAccessPanel} from ${JSON.stringify(join(client,'ApplicationAccessPanel.tsx'))};import {createApplicationAccessApi} from ${JSON.stringify(join(client,'application-access-api.ts'))};import {createRoleApi} from ${JSON.stringify(join(client,'role-api.ts'))};import {createRoleToolGrantApi} from ${JSON.stringify(join(client,'role-tool-grant-api.ts'))};import {I18nProvider} from ${JSON.stringify(join(client,'i18n/provider.tsx'))};import {translateMessage} from ${JSON.stringify(join(client,'i18n/messages.ts'))};
const call=async(endpoint,payload)=>{const result=await(await fetch('/rpc',{method:'POST',headers:{'content-type':'application/json'},body:JSON.stringify({endpoint,payload})})).json();if(!result.ok)throw Object.assign(Error(result.message),{code:result.code,rejected:true});return result.value};let saved=null;const grants=createRoleToolGrantApi(call,{read:()=>saved,write:value=>{saved=value},clear:()=>{saved=null}}),api=createApplicationAccessApi(call,createRoleApi(call),grants),snapshot={locale:'zh-CN',dshLocale:'zh',revision:1},i18n={t:(key,params)=>translateMessage('zh-CN',key,params),subscribe:()=>()=>{},getSnapshot:()=>snapshot};createRoot(document.getElementById('root')).render(<I18nProvider runtime={i18n}><ApplicationAccessProvider api={api}><ApplicationAccessPanel definition={${JSON.stringify(pack.definition)}}/></ApplicationAccessProvider></I18nProvider>);`)
 const built=await build({configFile:false,root,logLevel:'silent',define:{'process.env.NODE_ENV':'"development"'},build:{write:false,minify:false,rollupOptions:{external:(id:string)=>id.startsWith('node:'),treeshake:{moduleSideEffects:false}},lib:{entry:join(temp,'fixture.tsx'),name:'LocalMcpFixture',formats:['iife']}}}),chunks=(Array.isArray(built)?built:[built]).flatMap(bundle=>'output'in bundle?bundle.output:[]),script=chunks.flatMap(file=>file.type==='chunk'?[file.code]:[]).join('\n'),styles=chunks.flatMap(file=>file.type==='asset'&&file.fileName.endsWith('.css')?[file.source]:[]).join('\n')
 const browser=await loadPlaywright().chromium.launch(launchOptions());t.after(()=>browser.close());const page=await browser.newPage({viewport:{width:390,height:1000}});page.setDefaultTimeout(20000)
 const errors:string[]=[],responses:string[]=[],requests:{endpoint:string;payload:any}[]=[];let dropPermit=true
 page.on('pageerror',(error:Error)=>errors.push(error.message))
 await page.route('**/*',async(route:any)=>{const url=new URL(route.request().url());if(url.pathname==='/')return route.fulfill({contentType:'text/html; charset=utf-8',body:'<!doctype html><meta charset="utf-8"><style>:root{font-size:16px}body{margin:12px;background:#222;color:#ddd;font-family:system-ui}'+styles+'</style><div id="root"></div><script src="/fixture.js"></script>'});if(url.pathname==='/fixture.js')return route.fulfill({contentType:'text/javascript',body:script});if(url.pathname!=='/rpc')return route.abort()
  const {endpoint,payload}=route.request().postDataJSON();requests.push({endpoint,payload})
  try{const value=endpoint.startsWith('applications/')?await handler(endpoint,payload,()=>{}):endpoint==='market-library/list'?await library.list(owner,payload):endpoint==='roles/list'?await roles.list(owner,{}):endpoint==='role-tools/get'?await grants.get(owner,payload):endpoint==='role-tools/change'?await grants.change(owner,payload):assert.fail(endpoint)
   if(endpoint==='applications/program-permission'&&dropPermit){dropPermit=false;return route.abort('failed')}
   responses.push(JSON.stringify(value));return route.fulfill({json:{ok:true,value}})
  }catch(error){return route.fulfill({json:{ok:false,code:(error as any).code,message:(error as Error).message}})}
 })
 const count=(endpoint:string)=>requests.filter(row=>row.endpoint===endpoint).length,directoryReads=()=>count('roles/list')+count('market-library/list')
 await page.goto('http://127.0.0.1/');assert.equal(requests.length,0);await page.getByRole('button',{name:'配置连接与调用身份',exact:true}).click()
 const panel=page.getByRole('region',{name:'应用连接与身份',exact:true}),program=panel.getByRole('region',{name:'本地程序准备',exact:true}),catalog=panel.getByRole('region',{name:'MCP 工具目录',exact:true})
 await program.getByText('运行节点尚未配置，请联系管理员完成隔离执行器准备。',{exact:true}).waitFor();assert.equal(count('applications/executor'),1)
 await panel.getByLabel('连接名称',{exact:true}).fill('容器文件工具');await panel.getByLabel('环境名称（例如生产、测试）',{exact:true}).fill('验证');await panel.getByLabel('服务基础地址',{exact:true}).fill('https://files.example.test');await panel.getByRole('button',{name:'保存连接',exact:true}).click()
 await program.getByText('尚未允许运行此连接的程序。',{exact:true}).waitFor();assert.equal(await panel.getByRole('button',{name:'允许程序并发现工具',exact:true}).count(),0)
 const secret='ui-identity-key-'+randomUUID();await panel.getByLabel('身份名称',{exact:true}).fill('专用账号');await panel.getByLabel('上游账号标识',{exact:true}).fill('worker');await panel.getByLabel('新密钥',{exact:true}).fill(secret);await panel.getByRole('checkbox',{name:/我已核对，新密钥/}).check();await panel.getByRole('button',{name:'保存调用身份',exact:true}).click()
 await panel.getByText('密钥不回显。下方填写新密钥会替换当前材料。',{exact:true}).waitFor();await panel.getByLabel('使用主体',{exact:true}).selectOption(employee.id);await panel.getByLabel('采用账号',{exact:true}).selectOption({label:'专用账号 · worker'});await panel.getByRole('button',{name:'保存身份绑定',exact:true}).click()
 const allow=panel.getByRole('button',{name:'允许程序并发现工具',exact:true});await allow.waitFor();assert.equal(await allow.isDisabled(),true);assert.equal(preparations,0)
 await mkdir(join(runtimeRoot,'executor'),{mode:0o700});await writeFile(join(runtimeRoot,'executor/control.token'),controlToken,{mode:0o600});executor=await startExecutorService({socketPath:host.slice(7),image,installationId,...await readApplicationExecutor(runtimeRoot)})
 await program.getByRole('button',{name:'重新检查运行节点',exact:true}).click();await program.getByText('运行节点已就绪。',{exact:true}).waitFor();const before=directoryReads()
 await allow.click();await panel.getByRole('button',{name:'核对原请求',exact:true}).waitFor();assert.equal(preparations,0);assert.equal(count('applications/discover'),0)
 await panel.getByRole('button',{name:'核对原请求',exact:true}).click();await program.getByText('已允许运行此连接的固定程序。',{exact:true}).waitFor();assert.equal(preparations,0)
 const permitRequests=requests.filter(row=>row.endpoint==='applications/program-permission');assert.deepEqual(permitRequests[0],permitRequests[1]);assert.equal((await app.list(owner,{})).programPermissions![0]!.version,1)
 const discover=panel.getByRole('button',{name:'发现或刷新此身份的工具',exact:true});await discover.click();const read=panel.getByRole('checkbox',{name:/read_text_file/});await read.waitFor({timeout:120000});assert.equal(preparations,1);assert.equal(directoryReads(),before)
 assert.equal((await grants.get(owner,{roleId:employee.id})).grant,null);assert.equal(await read.isChecked(),false);assert.equal(await panel.getByRole('checkbox',{name:/write_file/}).isChecked(),false)
 await program.screenshot({path:'/tmp/teloa-local-mcp-ui-prepared.png'})
 await read.check();await panel.getByRole('button',{name:'保存操作授权',exact:true}).click();await panel.getByRole('button',{name:'保存操作授权',exact:true,disabled:true}).waitFor();assert.equal(applicationOperationGrants((await grants.get(owner,{roleId:employee.id})).grant!.rules)[0]!.operation,'read_text_file')
 await panel.getByLabel('使用主体',{exact:true}).selectOption('owner');await panel.getByLabel('采用账号',{exact:true}).selectOption({label:'专用账号 · worker'});await panel.getByRole('button',{name:'保存身份绑定',exact:true}).click();await catalog.getByText('尚未发现当前身份的工具目录。',{exact:true}).waitFor();const ownerBefore=directoryReads()
 await discover.click();await read.waitFor({timeout:120000});assert.equal(directoryReads(),ownerBefore);assert.equal(count('applications/program-permission'),2);assert.equal(await read.isChecked(),false);assert.deepEqual((await app.list(owner,{})).ownerPermissions,[])
 await program.getByRole('button',{name:'撤销此连接的程序运行许可',exact:true}).click();await program.getByText('尚未允许运行此连接的程序。',{exact:true}).waitFor();await catalog.getByText('尚未发现当前身份的工具目录。',{exact:true}).waitFor();assert.equal(await read.count(),0)
 await panel.getByLabel('使用主体',{exact:true}).selectOption(employee.id);await allow.waitFor();assert.equal(await read.count(),0);assert.equal(count('applications/executor'),5,'切换主体不重查运行节点')
 await program.getByRole('button',{name:'重新检查运行节点',exact:true}).click();await program.getByText('运行节点已就绪。',{exact:true}).waitFor();assert.equal(count('applications/program-permission'),3)
 await allow.click();await read.waitFor({timeout:120000});assert.equal((await app.list(owner,{})).programPermissions![0]!.version,3);assert.equal(await read.isChecked(),true,'重新发现未改写原员工的单独工具授权')
 for(const width of [320,390,1100]){await page.setViewportSize({width,height:1000});assert.ok(await page.evaluate(()=>document.documentElement.scrollWidth<=innerWidth+1),'布局不横向溢出：'+width)}
 await page.setViewportSize({width:390,height:1000});await catalog.scrollIntoViewIfNeeded();await page.screenshot({path:'/tmp/teloa-local-mcp-ui-tools.png'})
 await executor.close();executor=undefined;await program.getByRole('button',{name:'重新检查运行节点',exact:true}).click();await program.getByText('运行节点暂不可用，请联系管理员检查执行器后重试。',{exact:true}).waitFor();assert.equal(await discover.isDisabled(),true)
 await program.screenshot({path:'/tmp/teloa-local-mcp-ui-unavailable.png'})
 assert.deepEqual(errors,[]);for(const value of [secret,controlToken,runtimeRoot]){assert.ok(!responses.some(row=>row.includes(value)));assert.equal(await page.evaluate((value:string)=>document.body.innerText.includes(value)||JSON.stringify(localStorage).includes(value)||JSON.stringify(sessionStorage).includes(value),value),false)}
})
