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
import {initializeApplicationAccess,ApplicationAccessService} from '../src/work/application-access.ts'
import {initializeRoles} from '../src/work/roles.ts'
import {initializeRoleToolGrants} from '../src/work/role-tool-grants.ts'
import {initializeProjects,ProjectService} from '../src/work/projects.ts'
import {createApplicationAccessHandler} from '../../harness-dsh/src/application-access.ts'
import {applicationMaterialStore} from '../../harness-dsh/src/application-credentials.ts'
import {memoryCredentialPort} from '../../harness-dsh/src/managed-mcp-credentials.ts'
import {applicationPackage} from './fixtures/application-package.ts'
// @ts-expect-error 本工作树的真实浏览器驱动。
import {loadPlaywright,launchOptions} from '../../client/ui-workbench/tests/fixtures/load-playwright.mjs'

test('项目默认连接真实页面：按需读取、丢回包重开恢复、并发修改及窄屏选择',{timeout:90000},async t=>{
 useLocalContainerRuntime();const root=fileURLToPath(new URL('../../../',import.meta.url)),client=fileURLToPath(new URL('../../client/ui-workbench/src/client/',import.meta.url)),temp=await mkdtemp(join(root,'.runtime-project-targets-'));t.after(()=>rm(temp,{recursive:true,force:true}))
 const container=await new PostgreSqlContainer('postgres@sha256:18cfe3ef5e6815560c98237d6216d1e5119702fb0f3894c8785dd58b8bbe5d73').start(),pool=new Pool({connectionString:container.getConnectionUri()});t.after(async()=>{await pool.end();await container.stop()})
 await initializeMarketContents(pool);await initializeApplicationAccess(pool);await initializeRoles(pool);await initializeRoleToolGrants(pool);await initializeProjects(pool)
 const owner=randomUUID(),identity={id:randomUUID,now:()=>new Date().toISOString()},market=new MarketContentStore(pool,identity),library=new MarketLibraryService(pool,market,identity),app=new ApplicationAccessService(pool,market,applicationMaterialStore(memoryCredentialPort()),identity),handler=createApplicationAccessHandler(owner,async()=>app),pack=applicationPackage({skill:false})
 const {content}=await market.import({ownerId:owner,kind:'human'},{kind:'industry-template',requestId:randomUUID(),source:{kind:'upload',name:'项目目标验收'},manifestPath:'teloa.json',files:pack.files,references:[]})
 const entry=(await library.install(owner,{requestId:randomUUID(),contentId:content.id,contentHash:content.hash,resourceIds:['app']})).resources[0]!.entry,connections=[]
 for(const environment of ['测试','生产']){
  const connection=await app.saveConnection(owner,{requestId:randomUUID(),expectedVersion:0,libraryEntryId:entry.id,name:environment+'日志连接',environment,baseUrl:'https://logs.example.com',network:'public',state:'active'})
  const credential=await app.saveCredential(owner,{requestId:randomUUID(),expectedVersion:0,connectionId:connection.id,name:'本人'+environment,upstreamSubject:'owner-'+environment,action:'replace',accountConfirmed:true,material:{token:'browser-target-secret'}})
  await app.saveBinding(owner,{requestId:randomUUID(),expectedVersion:0,subject:{kind:'owner'},connectionId:connection.id,credentialId:credential.id,state:'active'});connections.push(connection)
 }
 await app.saveOwnerPermissions(owner,{requestId:randomUUID(),expectedVersion:0,grants:connections.map(c=>({application:'example.apps/logs',connectionId:c.id,operation:'search',parameterLimits:'{}',confirmation:'never'}))})
 const projects=new ProjectService(pool,identity),project=await projects.create(owner,{requestId:randomUUID(),fields:{scope:'general',title:'日志调查',goal:'核对工作环境',state:'planning',dueDate:null,links:[],references:[]}}),secondProject=await projects.create(owner,{requestId:randomUUID(),fields:{scope:'general',title:'另一个项目',goal:'保持配置独立',state:'planning',dueDate:null,links:[],references:[]}})
 const request=(expectedVersion:number,connectionId:string)=>({requestId:randomUUID(),projectId:project.id,expectedVersion,targets:[{application:'example.apps/logs',connectionId}]})
 await writeFile(join(temp,'fixture.tsx'),`import React,{useState} from 'react';import {createRoot} from 'react-dom/client';import {ProjectApplicationTargets} from ${JSON.stringify(join(client,'ProjectApplicationTargets.tsx'))};import {createProjectApplicationTargetsApi} from ${JSON.stringify(join(client,'project-application-targets-api.ts'))};import {I18nProvider} from ${JSON.stringify(join(client,'i18n/provider.tsx'))};import {translateMessage} from ${JSON.stringify(join(client,'i18n/messages.ts'))};
const call=async(endpoint,payload)=>{const result=await(await fetch('/rpc',{method:'POST',headers:{'content-type':'application/json'},body:JSON.stringify({endpoint,payload})})).json();if(!result.ok)throw Object.assign(Error(result.message),{code:result.code,rejected:true});return result.value};const api=createProjectApplicationTargetsApi(call,{read:()=>localStorage.getItem('targets'),write:v=>localStorage.setItem('targets',v),clear:()=>localStorage.removeItem('targets')});const snapshot={locale:'zh-CN',dshLocale:'zh',revision:1},runtime={t:(key,params)=>translateMessage('zh-CN',key,params),subscribe:()=>()=>{},getSnapshot:()=>snapshot};function App(){const [project,setProject]=useState(${JSON.stringify(project)});return <I18nProvider runtime={runtime}><button onClick={()=>setProject(${JSON.stringify(secondProject)})}>切换项目</button><ProjectApplicationTargets api={api} project={project}/></I18nProvider>}createRoot(document.getElementById('root')).render(<App/>);`)
 const built=await build({configFile:false,root,logLevel:'silent',define:{'process.env.NODE_ENV':'"development"'},build:{write:false,minify:false,rollupOptions:{external:(id:string)=>id.startsWith('node:'),treeshake:{moduleSideEffects:false}},lib:{entry:join(temp,'fixture.tsx'),name:'ProjectTargetsFixture',formats:['iife']}}}),chunks=(Array.isArray(built)?built:[built]).flatMap(bundle=>'output'in bundle?bundle.output:[]),script=chunks.flatMap(file=>file.type==='chunk'?[file.code]:[]).join('\n'),styles=chunks.flatMap(file=>file.type==='asset'&&file.fileName.endsWith('.css')?[file.source]:[]).join('\n')
 const browser=await loadPlaywright().chromium.launch(launchOptions());t.after(()=>browser.close());const page=await browser.newPage({viewport:{width:390,height:1100}});page.setDefaultTimeout(10000)
 const errors:string[]=[],calls:{endpoint:string;payload:any}[]=[],responses:string[]=[];let drop=true,failRead=false,holdRead=false,release:()=>void=()=>{},held:Promise<void>|undefined
 let markHeld:()=>void=()=>{};const readHeld=new Promise<void>(resolve=>{markHeld=resolve});t.after(()=>release())
 page.on('pageerror',(error:Error)=>errors.push(error.message))
 await page.route('**/*',async(route:any)=>{const url=new URL(route.request().url());if(url.pathname==='/')return route.fulfill({contentType:'text/html; charset=utf-8',body:'<!doctype html><meta charset="utf-8"><style>:root{font-size:20px}body{margin:12px;background:#222;color:#ddd;font-family:system-ui}'+styles+'</style><div id="root"></div><script src="/fixture.js"></script>'});if(url.pathname==='/fixture.js')return route.fulfill({contentType:'text/javascript',body:script});if(url.pathname!=='/rpc')return route.abort()
  const {endpoint,payload}=route.request().postDataJSON();calls.push({endpoint,payload});try{
   if(endpoint.endsWith('/get')&&failRead){failRead=false;return route.abort('failed')}
   const value=await handler(endpoint,payload,()=>{})
   if(endpoint.endsWith('/save')&&drop){drop=false;return route.abort('failed')}
   if(endpoint.endsWith('/get')&&holdRead){holdRead=false;held=new Promise<void>(resolve=>{release=resolve});markHeld();await held}
   responses.push(JSON.stringify(value));return route.fulfill({json:{ok:true,value}})
  }catch(error){return route.fulfill({json:{ok:false,code:(error as any).code,message:(error as Error).message}})}
 })
 await page.goto('http://127.0.0.1/');assert.equal(calls.length,0)
 const open=()=>page.getByRole('button',{name:'配置默认连接',exact:true}).click(),select=()=>page.getByRole('combobox'),save=()=>page.getByRole('button',{name:'保存项目默认',exact:true}),refresh=()=>page.getByRole('button',{name:'刷新连接配置',exact:true})
 await open();await select().waitFor();assert.equal(calls.length,1)
 await page.getByRole('button',{name:'收起',exact:true}).click();await open();assert.equal(calls.length,1,'收起再展开复用目录')
 await select().selectOption(connections[1]!.id);await save().click();await page.getByRole('button',{name:'核对原请求',exact:true}).waitFor()
 const first=calls.find(call=>call.endpoint.endsWith('/save'))!;assert.equal((await app.projectTargets(owner,{projectId:project.id})).configuration.version,1)
 await app.saveProjectTargets(owner,request(1,connections[0]!.id));await page.reload();await open();await page.getByRole('button',{name:'核对原请求',exact:true}).click();await page.getByText('已核对保存结果。',{exact:true}).waitFor()
 assert.equal(await select().inputValue(),connections[0]!.id);assert.deepEqual(calls.filter(call=>call.endpoint.endsWith('/save')).at(-1),first);assert.equal(await save().isDisabled(),true)
 await select().selectOption(connections[1]!.id);failRead=true;await refresh().click();await page.getByRole('alert').waitFor();assert.equal(await select().inputValue(),connections[1]!.id,'读取失败保留草案')
 await app.saveProjectTargets(owner,request(2,connections[0]!.id));await refresh().click();await page.getByText(/其他页面已修改配置/).waitFor();assert.equal(await save().isDisabled(),true)
 await page.getByRole('button',{name:'使用最新配置',exact:true}).click();await select().selectOption(connections[1]!.id);await save().click();await page.getByText('已核对保存结果。',{exact:true}).waitFor();assert.equal((await app.projectTargets(owner,{projectId:project.id})).configuration.version,4)
 assert.equal(await page.evaluate(()=>document.documentElement.scrollWidth<=innerWidth),true);await page.screenshot({path:'/tmp/teloa-project-application-targets.png'})
 holdRead=true;await refresh().click();await readHeld;assert.ok(held)
 await page.getByRole('button',{name:'切换项目',exact:true}).click();await open();await select().waitFor();assert.equal(await select().inputValue(),'');const late=page.waitForResponse((response:any)=>response.url().endsWith('/rpc'));release();await late;assert.equal(await select().inputValue(),'','原项目迟到读取不能污染新项目')
 assert.equal(responses.some(text=>text.includes('browser-target-secret')),false);assert.deepEqual(errors,[])
})
