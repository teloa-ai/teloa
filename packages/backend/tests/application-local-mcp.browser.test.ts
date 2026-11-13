import test,{type TestContext} from 'node:test'
import assert from 'node:assert/strict'
import {randomUUID,randomBytes,createHash} from 'node:crypto'
import {createServer} from 'node:http'
import {mkdtemp,readFile,writeFile,mkdir,rm} from 'node:fs/promises'
import {execFile} from 'node:child_process'
import {promisify} from 'node:util'
import {join} from 'node:path'
import {fileURLToPath} from 'node:url'
import {build} from 'vite'
import {PostgreSqlContainer} from '@testcontainers/postgresql'
import {readApplicationDefinition,applicationOperationGrants,applicationProgramDigest,type ApplicationMcpToolDefinition} from '@teloa/contract'
import {Pool,stopTestContainer} from './postgres-test-lifecycle.ts'
import {useLocalContainerRuntime} from './testcontainers-env.ts'
import {initializeTeloaDatabase} from '../src/work/initialize-database.ts'
import {MarketContentStore} from '../src/market/content-store.ts'
import {MarketLibraryService} from '../src/market/library.ts'
import {ApplicationAccessService,validateApplicationGrants} from '../src/work/application-access.ts'
import {applicationReadinessFacts} from '../src/work/application-readiness-facts.ts'
import {RoleService} from '../src/work/roles.ts'
import {RoleToolGrantService} from '../src/work/role-tool-grants.ts'
import {testRoleResponsibility} from './role-test-fixture.ts'
import {applicationPackage} from './fixtures/application-package.ts'
import {localMcpCatalogProgram} from './fixtures/local-mcp-catalog-program.ts'
import {startExecutorService} from '../../executor/src/service.ts'
import {DockerEngine} from '../../executor/src/docker.ts'
import {createApplicationAccessHandler} from '../../harness-dsh/src/application-access.ts'
import {applicationMaterialStore} from '../../harness-dsh/src/application-credentials.ts'
import {memoryCredentialPort} from '../../harness-dsh/src/managed-mcp-credentials.ts'
import {createApplicationMcpRuntime} from '../../harness-dsh/src/application-mcp.ts'
import {createApplicationLocalMcpRuntime} from '../../harness-dsh/src/application-mcp-local.ts'
import {applicationExecutorStatus,createApplicationProgramProvider,readApplicationExecutor,type ApplicationProgramProvider} from '../../harness-dsh/src/application-program-provider.ts'
import {applicationMcpTool} from '../../harness-dsh/tests/fixtures/application-mcp-server.ts'
// @ts-expect-error 本工作树的真实浏览器驱动。
import {loadPlaywright,launchOptions} from '../../client/ui-workbench/tests/fixtures/load-playwright.mjs'

const discoveryTimeout=120000

async function browserFixture(t:TestContext,options:{script?:string;dropPermit?:boolean;cli?:boolean}={}){
 useLocalContainerRuntime();const host=process.env.DOCKER_HOST!;assert.ok(host.startsWith('unix://'))
 const root=fileURLToPath(new URL('../../../',import.meta.url)),client=join(root,'packages/client/ui-workbench/src/client'),temp=await mkdtemp(join(root,'.runtime-local-mcp-ui-')),runtimeRoot=await mkdtemp('/tmp/teloa-ui-exec-'),image=(await readFile(join(root,'Dockerfile'),'utf8')).match(/^FROM (\S+)/)![1]!,engine=new DockerEngine(host.slice(7)),installationId=randomUUID(),controlToken=randomBytes(32).toString('hex')
 t.after(async()=>{await rm(temp,{recursive:true,force:true});await rm(runtimeRoot,{recursive:true,force:true})})
 if(!await engine.request('GET','/images/'+encodeURIComponent(image)+'/json',undefined,AbortSignal.timeout(15000),true))await promisify(execFile)('docker',['--host',host,'pull',image],{timeout:180000,maxBuffer:1024*1024})
 const database=await new PostgreSqlContainer('postgres@sha256:18cfe3ef5e6815560c98237d6216d1e5119702fb0f3894c8785dd58b8bbe5d73').start(),pool=new Pool({connectionString:database.getConnectionUri()});t.after(async()=>{await pool.end();await stopTestContainer(database)});await initializeTeloaDatabase(pool)
 const owner=randomUUID(),identity={id:randomUUID,now:()=>new Date().toISOString()},market=new MarketContentStore(pool,identity),library=new MarketLibraryService(pool,market,identity),roles=new RoleService(pool,identity),app=new ApplicationAccessService(pool,market,applicationMaterialStore(memoryCredentialPort()),identity),grants=new RoleToolGrantService(pool,identity.now,(db,actor,role,rules)=>validateApplicationGrants(db,actor,{kind:'employee',id:role.id},rules))
 const createEmployee=(name:string)=>roles.create(owner,{requestId:randomUUID(),fields:{name,kind:'employee',scopes:['general'],duty:'使用明确授权工具',dataScope:'当前任务',executionScope:'明确操作',skills:[],knowledge:[],responsibility:testRoleResponsibility}},{state:'paused'})
 const pack=applicationPackage({stdio:true,skill:false,...(options.cli?{cli:[{id:'search',title:'搜索日志',description:'查询已授权日志',effect:'read',args:['search'],parameters:[]}]}:{})})
 if(!options.cli&&!options.script){
  const lock=await readFile(new URL('../../harness-dsh/tests/fixtures/container-mcp-filesystem.package-lock.json',import.meta.url)),pkg=JSON.parse(lock.toString()).packages['node_modules/@modelcontextprotocol/server-filesystem']
  pack.definition=readApplicationDefinition({...pack.definition,capabilities:{kind:'mcp',transport:'stdio',discovery:'per-identity',requiredTools:[],program:{runtime:'node',package:'@modelcontextprotocol/server-filesystem',version:pkg.version,integrity:pkg.integrity,bin:'dist/index.js',args:['/work'],credentials:[{field:'token',variable:'LOGS_TOKEN'}],baseUrlVariable:'LOGS_URL',dependencyLock:{path:'package-lock.json',sha256:createHash('sha256').update(lock).digest('hex')}}}})
  pack.files=pack.files.map(file=>file.path==='app.json'?{...file,bytes:new TextEncoder().encode(JSON.stringify(pack.definition))}:file.path==='package-lock.json'?{...file,bytes:Uint8Array.from(lock)}:file)
 }else if(!options.cli){
  pack.definition=readApplicationDefinition({...pack.definition,capabilities:{...pack.definition.capabilities,requiredTools:['search_logs']}})
  pack.files=pack.files.map(file=>file.path==='app.json'?{...file,bytes:new TextEncoder().encode(JSON.stringify(pack.definition))}:file)
 }
 const {content}=await market.import({ownerId:owner,kind:'human'},{kind:'industry-template',requestId:randomUUID(),source:{kind:'upload',name:'本地程序浏览器验收'},manifestPath:'teloa.json',files:pack.files,references:[]})
 const entry=(await library.install(owner,{requestId:randomUUID(),contentId:content.id,contentHash:content.hash,resourceIds:['app']})).resources[0]!.entry
 let executor:Awaited<ReturnType<typeof startExecutorService>>|undefined,preparations=0
 const startExecutor=async()=>{
  await mkdir(join(runtimeRoot,'executor'),{mode:0o700});await writeFile(join(runtimeRoot,'executor/control.token'),controlToken,{mode:0o600})
  executor=await startExecutorService({socketPath:host.slice(7),image,installationId,...await readApplicationExecutor(runtimeRoot)})
 }
 const stopExecutor=async()=>{await executor?.close();executor=undefined}
 const actualProvider=createApplicationProgramProvider(owner,async()=>app,runtimeRoot)
 const provider:ApplicationProgramProvider=async(expected,signal)=>{
  preparations++
  if(!options.script)return actualProvider(expected,signal)
  await app.programSource(owner,expected);signal.throwIfAborted()
  return {executor:await readApplicationExecutor(runtimeRoot),prepared:{digest:createHash('sha256').update(options.script).digest('hex'),files:[{path:'fixture.mjs',content:Buffer.from(options.script)}],entry:'fixture.mjs',args:[]}}
 }
 const local=createApplicationLocalMcpRuntime(owner,async()=>app,provider),runtime=createApplicationMcpRuntime(owner,async()=>app,undefined,local),handler=createApplicationAccessHandler(owner,async()=>app,(input,current)=>runtime.discover(input,current,AbortSignal.timeout(discoveryTimeout)),undefined,()=>applicationExecutorStatus(runtimeRoot))
 t.after(async()=>{try{await runtime.dispose()}finally{await executor?.close();const filters=encodeURIComponent(JSON.stringify({label:['ai.teloa.executor.installation='+installationId]}));assert.deepEqual(await engine.request('GET','/containers/json?all=1&filters='+filters),[]);assert.deepEqual((await engine.request('GET','/volumes?filters='+filters)).Volumes??[],[])}})
 await writeFile(join(temp,'fixture.tsx'),`import React from 'react';import {createRoot} from 'react-dom/client';import {ApplicationAccessProvider,ApplicationAccessPanel} from ${JSON.stringify(join(client,'ApplicationAccessPanel.tsx'))};import {createApplicationAccessApi} from ${JSON.stringify(join(client,'application-access-api.ts'))};import {createRoleApi} from ${JSON.stringify(join(client,'role-api.ts'))};import {createRoleToolGrantApi} from ${JSON.stringify(join(client,'role-tool-grant-api.ts'))};import {I18nProvider} from ${JSON.stringify(join(client,'i18n/provider.tsx'))};import {translateMessage} from ${JSON.stringify(join(client,'i18n/messages.ts'))};
const call=async(endpoint,payload)=>{const result=await(await fetch('/rpc',{method:'POST',headers:{'content-type':'application/json'},body:JSON.stringify({endpoint,payload})})).json();if(!result.ok)throw Object.assign(Error(result.message),{code:result.code,rejected:true});return result.value};let saved=null;const grants=createRoleToolGrantApi(call,{read:()=>saved,write:value=>{saved=value},clear:()=>{saved=null}}),api=createApplicationAccessApi(call,createRoleApi(call),grants),snapshot={locale:'zh-CN',dshLocale:'zh',revision:1},i18n={t:(key,params)=>translateMessage('zh-CN',key,params),subscribe:()=>()=>{},getSnapshot:()=>snapshot};createRoot(document.getElementById('root')).render(<I18nProvider runtime={i18n}><ApplicationAccessProvider api={api}><ApplicationAccessPanel definition={${JSON.stringify(pack.definition)}}/></ApplicationAccessProvider></I18nProvider>);`)
 const built=await build({configFile:false,root,logLevel:'silent',define:{'process.env.NODE_ENV':'"development"'},build:{write:false,minify:false,rollupOptions:{external:(id:string)=>id.startsWith('node:'),treeshake:{moduleSideEffects:false}},lib:{entry:join(temp,'fixture.tsx'),name:'LocalMcpFixture',formats:['iife']}}}),chunks=(Array.isArray(built)?built:[built]).flatMap(bundle=>'output'in bundle?bundle.output:[]),script=chunks.flatMap(file=>file.type==='chunk'?[file.code]:[]).join('\n'),styles=chunks.flatMap(file=>file.type==='asset'&&file.fileName.endsWith('.css')?[file.source]:[]).join('\n')
 const browser=await loadPlaywright().chromium.launch(launchOptions());t.after(()=>browser.close());const page=await browser.newPage({viewport:{width:390,height:1000}});page.setDefaultTimeout(20000)
 const errors:string[]=[],responses:string[]=[],requests:{endpoint:string;payload:any}[]=[];let dropPermit=options.dropPermit??false
 page.on('pageerror',(error:Error)=>errors.push(error.message))
 await page.route('**/*',async(route:any)=>{const url=new URL(route.request().url());if(url.pathname==='/')return route.fulfill({contentType:'text/html; charset=utf-8',body:'<!doctype html><meta charset="utf-8"><style>:root{font-size:16px}body{margin:12px;background:#222;color:#ddd;font-family:system-ui}'+styles+'</style><div id="root"></div><script src="/fixture.js"></script>'});if(url.pathname==='/fixture.js')return route.fulfill({contentType:'text/javascript',body:script});if(url.pathname!=='/rpc')return route.abort()
  const {endpoint,payload}=route.request().postDataJSON();requests.push({endpoint,payload})
  try{const value=endpoint.startsWith('applications/')?await handler(endpoint,payload,()=>{}):endpoint==='market-library/list'?await library.list(owner,payload):endpoint==='roles/list'?await roles.list(owner,{}):endpoint==='role-tools/get'?await grants.get(owner,payload):endpoint==='role-tools/change'?await grants.change(owner,payload):assert.fail(endpoint)
   if(endpoint==='applications/program-permission'&&dropPermit){dropPermit=false;return route.abort('failed')}
   responses.push(JSON.stringify(value));return route.fulfill({json:{ok:true,value}})
  }catch(error){return route.fulfill({json:{ok:false,code:(error as any).code,message:(error as Error).message}})}
 })
 return {owner,app,grants,pool,entry,createEmployee,startExecutor,stopExecutor,page,errors,responses,requests,controlToken,runtimeRoot,preparations:()=>preparations}
}

test('浏览器分别保存 CLI 程序许可和员工操作，设置时不启动程序',{timeout:120000},async t=>{
 const f=await browserFixture(t,{cli:true}),{app,owner,page}=f,employee=await f.createEmployee('命令行应用员工')
 const connection=await app.saveConnection(owner,{requestId:randomUUID(),expectedVersion:0,libraryEntryId:f.entry.id,name:'命令行日志工具',environment:'验收',baseUrl:'https://logs.example.test',network:'public',state:'active'})
 const credential=await app.saveCredential(owner,{requestId:randomUUID(),expectedVersion:0,connectionId:connection.id,name:'日志账号',upstreamSubject:'log-reader',action:'replace',accountConfirmed:true,material:{token:'test-'+randomUUID()}})
 await app.saveBinding(owner,{requestId:randomUUID(),expectedVersion:0,subject:{kind:'employee',id:employee.id},connectionId:connection.id,credentialId:credential.id,state:'active'})
 await page.goto('http://127.0.0.1/');await page.getByRole('button',{name:'配置连接与调用身份',exact:true}).click()
 const panel=page.getByRole('region',{name:'应用连接与身份',exact:true}),program=panel.getByRole('region',{name:'本地程序准备',exact:true})
 await panel.getByLabel('应用连接',{exact:true}).selectOption(connection.id)
 await panel.getByLabel('使用主体',{exact:true}).selectOption(employee.id)
 const operation=panel.getByRole('checkbox',{name:/搜索日志/})
 await program.getByRole('button',{name:'允许此连接的程序运行',exact:true}).click()
 await program.getByText('已允许运行此连接的固定程序。',{exact:true}).waitFor()
 assert.equal(await operation.isChecked(),false);assert.equal((await f.grants.get(owner,{roleId:employee.id})).grant,null)
 await operation.check();await panel.getByRole('button',{name:'保存操作授权',exact:true}).click()
 await panel.getByRole('button',{name:'保存操作授权',exact:true,disabled:true}).waitFor()
 assert.equal(applicationOperationGrants((await f.grants.get(owner,{roleId:employee.id})).grant!.rules)[0]!.operation,'search')
 await program.getByRole('button',{name:'撤销此连接的程序运行许可',exact:true}).click()
 await program.getByText('尚未允许运行此连接的程序。',{exact:true}).waitFor()
 assert.equal(f.preparations(),0);assert.equal(f.requests.some(row=>row.endpoint==='applications/discover'),false);assert.deepEqual(f.errors,[])
})

test('浏览器准备真实本地 MCP：节点状态、明确程序许可、丢回包恢复、独立工具授权和撤销',{timeout:300000},async t=>{
 const f=await browserFixture(t,{dropPermit:true}),{page,requests,responses,errors,app,grants,owner,controlToken,runtimeRoot}=f
 const employee=await f.createEmployee('本地工具使用者')
 const count=(endpoint:string)=>requests.filter(row=>row.endpoint===endpoint).length,directoryReads=()=>count('roles/list')+count('market-library/list')
 await page.goto('http://127.0.0.1/');assert.equal(requests.length,0);await page.getByRole('button',{name:'配置连接与调用身份',exact:true}).click()
 const panel=page.getByRole('region',{name:'应用连接与身份',exact:true}),program=panel.getByRole('region',{name:'本地程序准备',exact:true}),catalog=panel.getByRole('region',{name:'MCP 工具目录',exact:true})
 await program.getByText('运行节点尚未配置，请联系管理员完成隔离执行器准备。',{exact:true}).waitFor();assert.equal(count('applications/executor'),1)
 await panel.getByLabel('连接名称',{exact:true}).fill('容器文件工具');await panel.getByLabel('环境名称（例如生产、测试）',{exact:true}).fill('验证');await panel.getByLabel('服务基础地址',{exact:true}).fill('https://files.example.test');await panel.getByRole('button',{name:'保存连接',exact:true}).click()
 await program.getByText('尚未允许运行此连接的程序。',{exact:true}).waitFor();assert.equal(await panel.getByRole('button',{name:'允许程序并发现工具',exact:true}).count(),0)
 const secret='ui-identity-key-'+randomUUID();await panel.getByLabel('身份名称',{exact:true}).fill('专用账号');await panel.getByLabel('上游账号标识',{exact:true}).fill('worker');await panel.getByLabel('新密钥',{exact:true}).fill(secret);await panel.getByRole('checkbox',{name:/我已核对，新密钥/}).check();await panel.getByRole('button',{name:'保存调用身份',exact:true}).click()
 await panel.getByText('密钥不回显。下方填写新密钥会替换当前材料。',{exact:true}).waitFor();await panel.getByLabel('使用主体',{exact:true}).selectOption(employee.id);await panel.getByLabel('采用账号',{exact:true}).selectOption({label:'专用账号 · worker'});await panel.getByRole('button',{name:'保存身份绑定',exact:true}).click()
 const allow=panel.getByRole('button',{name:'允许程序并发现工具',exact:true});await allow.waitFor();assert.equal(await allow.isDisabled(),true);assert.equal(f.preparations(),0)
 await f.startExecutor()
 await program.getByRole('button',{name:'重新检查运行节点',exact:true}).click();await program.getByText('运行节点已就绪。',{exact:true}).waitFor();const before=directoryReads()
 await allow.click();await panel.getByRole('button',{name:'核对原请求',exact:true}).waitFor();assert.equal(f.preparations(),0);assert.equal(count('applications/discover'),0)
 await panel.getByRole('button',{name:'核对原请求',exact:true}).click();await program.getByText('已允许运行此连接的固定程序。',{exact:true}).waitFor();assert.equal(f.preparations(),0)
 const permitRequests=requests.filter(row=>row.endpoint==='applications/program-permission');assert.deepEqual(permitRequests[0],permitRequests[1]);assert.equal((await app.list(owner,{})).programPermissions![0]!.version,1)
 const discover=panel.getByRole('button',{name:'发现或刷新此身份的工具',exact:true});await discover.click();const read=panel.getByRole('checkbox',{name:/read_text_file/});await read.waitFor({timeout:discoveryTimeout});assert.equal(f.preparations(),1);assert.equal(directoryReads(),before)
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
 await f.stopExecutor();await program.getByRole('button',{name:'重新检查运行节点',exact:true}).click();await program.getByText('运行节点暂不可用，请联系管理员检查执行器后重试。',{exact:true}).waitFor();assert.equal(await discover.isDisabled(),true)
 await program.screenshot({path:'/tmp/teloa-local-mcp-ui-unavailable.png'})
 assert.deepEqual(errors,[]);for(const value of [secret,controlToken,runtimeRoot]){assert.ok(!responses.some(row=>row.includes(value)));assert.equal(await page.evaluate((value:string)=>document.body.innerText.includes(value)||JSON.stringify(localStorage).includes(value)||JSON.stringify(sessionStorage).includes(value),value),false)}
})

test('真实本地 MCP 的账号目录、失败状态和工具授权复核在浏览器相互独立',{timeout:300000},async t=>{
 const search=applicationMcpTool(),list={...applicationMcpTool('list_events'),title:'事件列表',description:'读取事件列表'}
 const tokens={alpha:'local-mcp-'+randomUUID(),beta:'local-mcp-'+randomUUID()},accounts=new Map<string,ApplicationMcpToolDefinition[]|null>([[tokens.alpha,[search]],[tokens.beta,[]]])
 const observed:string[]=[],businessCalls:string[]=[]
 const upstream=createServer((req,res)=>{
  const token=(req.headers.authorization??'').replace(/^Bearer /,''),tools=accounts.get(token),account=token===tokens.alpha?'alpha':token===tokens.beta?'beta':'unknown'
  if(req.url==='/call'){businessCalls.push(account);res.end('{}');return}
  if(req.url!=='/catalog'||req.method!=='GET'||tools===undefined){res.writeHead(401).end();return}
  observed.push(account)
  if(tools===null){res.writeHead(503).end();return}
  res.setHeader('content-type','application/json');res.end(JSON.stringify(tools))
 })
 await new Promise<void>(resolve=>upstream.listen(0,'127.0.0.1',resolve))
 t.after(async()=>{upstream.closeAllConnections();await new Promise<void>(resolve=>upstream.close(()=>resolve()))})
 const f=await browserFixture(t,{script:localMcpCatalogProgram()}),{app,owner,page,grants}=f
 const baseUrl='http://127.0.0.1:'+(upstream.address() as {port:number}).port
 const connection=await app.saveConnection(owner,{requestId:randomUUID(),expectedVersion:0,libraryEntryId:f.entry.id,name:'动态目录',environment:'验收',baseUrl,network:'private',state:'active'})
 const bind=async(name:string,token:string)=>{
  const role=await f.createEmployee(name),subject={kind:'employee' as const,id:role.id}
  const credential=await app.saveCredential(owner,{requestId:randomUUID(),expectedVersion:0,connectionId:connection.id,name,upstreamSubject:name,action:'replace',accountConfirmed:true,material:{token}})
  const binding=await app.saveBinding(owner,{requestId:randomUUID(),expectedVersion:0,subject,connectionId:connection.id,credentialId:credential.id,state:'active'})
  return {role,subject,credential,binding}
 }
 const a=await bind('目录甲',tokens.alpha),b=await bind('目录乙',tokens.beta)
 await app.saveProgramPermission(owner,{requestId:randomUUID(),expectedVersion:0,connectionId:connection.id,digest:applicationProgramDigest(connection)!,action:'grant'})
 await f.startExecutor()
 const ready=async()=>{const db=await f.pool.connect();try{return (await applicationReadinessFacts(db,owner,[a.role.id])).ready(a.role.id,connection.definition)}finally{db.release()}}
 const aCatalog=async()=>(await app.list(owner,{})).catalogs.find(c=>c.bindingId===a.binding.id)!
 const currentGrant=async()=>(await grants.get(owner,{roleId:a.role.id})).grant!
 await page.goto('http://127.0.0.1/');assert.equal(f.requests.length,0)
 await page.getByRole('button',{name:'配置连接与调用身份',exact:true}).click()
 const panel=page.getByRole('region',{name:'应用连接与身份',exact:true}),catalog=panel.getByRole('region',{name:'MCP 工具目录',exact:true}),subject=panel.getByLabel('使用主体',{exact:true})
 await panel.getByLabel('应用连接',{exact:true}).selectOption(connection.id)
 await panel.getByText('运行节点已就绪。',{exact:true}).waitFor()
 const discover=panel.getByRole('button',{name:'发现或刷新此身份的工具',exact:true}),searchOption=panel.getByRole('checkbox',{name:/search_logs/}),listOption=panel.getByRole('checkbox',{name:/list_events/})
 const refresh=async()=>{
  await discover.click()
  const saved=panel.getByText('配置已保存。',{exact:true})
  await saved.or(panel.getByRole('alert')).first().waitFor({timeout:discoveryTimeout})
  assert.equal(await saved.count(),1,`本地目录核验失败 ${JSON.stringify({observed,alerts:await panel.getByRole('alert').allTextContents()})}`)
 }
 const save=async()=>{await panel.getByRole('button',{name:'保存操作授权',exact:true}).click();await panel.getByText('配置已保存。',{exact:true}).waitFor()}
 const unknown=catalog.getByText('尚未发现当前身份的工具目录。',{exact:true}),changed=panel.getByText('工具定义已变化，重新勾选才会采用当前版本。',{exact:true})
 await subject.selectOption(a.role.id);await unknown.waitFor();await refresh();await searchOption.waitFor()
 assert.equal((await aCatalog()).credentialId,a.credential.id);assert.equal(await searchOption.isChecked(),false)
 await searchOption.check();await save();const initial=await currentGrant();assert.equal(await ready(),true)

 await subject.selectOption(b.role.id);await unknown.waitFor();assert.equal(await searchOption.count(),0)
 await refresh();await catalog.getByText('发现成功：该身份没有可见工具。',{exact:true}).waitFor()
 const empty=(await app.list(owner,{})).catalogs.find(c=>c.bindingId===b.binding.id)!
 assert.equal(empty.credentialId,b.credential.id);assert.equal(empty.state,'ready');assert.deepEqual(empty.tools,[])
 accounts.set(tokens.beta,null);await discover.click();await catalog.getByText('工具发现失败；旧目录暂不可调用。',{exact:true}).waitFor({timeout:discoveryTimeout})
 assert.equal((await app.list(owner,{})).catalogs.find(c=>c.bindingId===b.binding.id)?.state,'error')
 await subject.selectOption(a.role.id);await panel.getByRole('checkbox',{name:/search_logs/,checked:true}).waitFor()
 assert.equal((await aCatalog()).state,'ready');assert.equal(await ready(),true);assert.deepEqual(observed,['alpha','beta','beta'])

 accounts.set(tokens.alpha,[search,list]);await refresh();await listOption.waitFor()
 assert.equal(await searchOption.isChecked(),true);assert.equal(await listOption.isChecked(),false);assert.deepEqual(await currentGrant(),initial)
 const first=(await aCatalog()).tools.find(tool=>tool.name===search.name)!
 accounts.set(tokens.alpha,[list]);await refresh();await panel.getByText(/当前工具目录未提供 search_logs/).waitFor()
 assert.equal(await searchOption.count(),0);assert.equal(await ready(),false)
 await assert.rejects(validateApplicationGrants(f.pool,owner,a.subject,initial.rules),{code:'teloa/dependency-unavailable'})
 accounts.set(tokens.alpha,[search,list]);await refresh();await changed.waitFor()
 const returned=(await aCatalog()).tools.find(tool=>tool.name===search.name)!
 assert.equal(returned.hash,first.hash);assert.ok(returned.revision>first.revision);assert.equal(await searchOption.isChecked(),false);assert.equal(await ready(),false)
 await searchOption.check();await listOption.check();await save()
 assert.deepEqual(Object.fromEntries(applicationOperationGrants((await currentGrant()).rules).map(grant=>[grant.operation,grant.toolRevision])),{list_events:1,search_logs:returned.revision})
 assert.equal(await ready(),true)

 accounts.set(tokens.alpha,[{...search,inputSchema:{type:'object',properties:{dataset:{type:'string'}},required:['dataset']}},list]);await refresh();await changed.waitFor()
 assert.equal(await searchOption.isChecked(),false);assert.equal(await listOption.isChecked(),true);assert.equal(await ready(),false)
 accounts.set(tokens.alpha,[list]);await refresh()
 await panel.getByRole('button',{name:'移除 search_logs 的授权',exact:true}).click();await save()
 const retained=await currentGrant();assert.deepEqual(applicationOperationGrants(retained.rules).map(grant=>grant.operation),['list_events'])
 await validateApplicationGrants(f.pool,owner,a.subject,retained.rules)
 assert.deepEqual(businessCalls,[]);assert.deepEqual(f.errors,[])
 for(const token of Object.values(tokens))assert.ok(f.responses.every(response=>!response.includes(token)))
})
