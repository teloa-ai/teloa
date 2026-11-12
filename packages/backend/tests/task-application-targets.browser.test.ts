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
import {MarketContentStore} from '../src/market/content-store.ts'
import {MarketLibraryService} from '../src/market/library.ts'
import {ApplicationAccessService,validateApplicationGrants} from '../src/work/application-access.ts'
import {RoleService} from '../src/work/roles.ts'
import {RoleToolGrantService} from '../src/work/role-tool-grants.ts'
import {RoleLifecycleService} from '../src/work/role-lifecycle.ts'
import {applicationGrantRule,type ApplicationCredential} from '@teloa/contract'
import {TaskService} from '../src/work/tasks.ts'
import {TaskRunService} from '../src/work/task-runs.ts'
import {ConversationWorkService} from '../src/work/conversation-work.ts'
import {initializeTeloaDatabase} from '../src/work/initialize-database.ts'
import {createApplicationAccessHandler} from '../../harness-dsh/src/application-access.ts'
import {createTaskRunHandler} from '../../harness-dsh/src/task-runs.ts'
import {applicationMaterialStore} from '../../harness-dsh/src/application-credentials.ts'
import {memoryCredentialPort} from '../../harness-dsh/src/managed-mcp-credentials.ts'
import {applicationPackage} from './fixtures/application-package.ts'
import {testRoleResponsibility} from './role-test-fixture.ts'
// @ts-expect-error 本工作树的真实浏览器驱动。
import {loadPlaywright,launchOptions} from '../../client/ui-workbench/tests/fixtures/load-playwright.mjs'

test('真实任务详情按需配置连接，核对原请求和版本冲突，保存后重新检查执行条件',{timeout:90000},async t=>{
 useLocalContainerRuntime();const root=fileURLToPath(new URL('../../../',import.meta.url)),client=fileURLToPath(new URL('../../client/ui-workbench/src/client/',import.meta.url)),temp=await mkdtemp(join(root,'.runtime-task-targets-'));t.after(()=>rm(temp,{recursive:true,force:true}))
 const container=await new PostgreSqlContainer('postgres@sha256:18cfe3ef5e6815560c98237d6216d1e5119702fb0f3894c8785dd58b8bbe5d73').start(),pool=new Pool({connectionString:container.getConnectionUri()});t.after(async()=>{await pool.end();await container.stop()})
 await initializeTeloaDatabase(pool)
 const owner=randomUUID(),identity={id:randomUUID,now:()=>new Date().toISOString()},market=new MarketContentStore(pool,identity),library=new MarketLibraryService(pool,market,identity),app=new ApplicationAccessService(pool,market,applicationMaterialStore(memoryCredentialPort()),identity),handler=createApplicationAccessHandler(owner,async()=>app),pack=applicationPackage({skill:false})
 const {content}=await market.import({ownerId:owner,kind:'human'},{kind:'industry-template',requestId:randomUUID(),source:{kind:'upload',name:'任务目标验收'},manifestPath:'teloa.json',files:pack.files,references:[]})
 const entry=(await library.install(owner,{requestId:randomUUID(),contentId:content.id,contentHash:content.hash,resourceIds:['app']})).resources[0]!.entry,connections=[]
 for(const environment of ['测试','生产']){
  const connection=await app.saveConnection(owner,{requestId:randomUUID(),expectedVersion:0,libraryEntryId:entry.id,name:environment+'日志连接',environment,baseUrl:'https://logs.example.com',network:'public',state:'active'})
  const credential=await app.saveCredential(owner,{requestId:randomUUID(),expectedVersion:0,connectionId:connection.id,name:'本人'+environment,upstreamSubject:'owner-'+environment,action:'replace',accountConfirmed:true,material:{token:'task-browser-secret'}})
  await app.saveBinding(owner,{requestId:randomUUID(),expectedVersion:0,subject:{kind:'owner'},connectionId:connection.id,credentialId:credential.id,state:'active'});connections.push(connection)
 }
 await app.saveOwnerPermissions(owner,{requestId:randomUUID(),expectedVersion:0,grants:connections.map(c=>({application:'example.apps/logs',connectionId:c.id,operation:'search',parameterLimits:'{}',confirmation:'never'}))})
 const tasks=new TaskService(pool,identity),create=async(title:string)=>{const source={sessionId:randomUUID(),messageId:randomUUID(),messageSeq:1,requestId:randomUUID()},work=new ConversationWorkService(pool,identity.now,async()=>({ownerId:owner,sessionId:source.sessionId,status:'ready',submitted:true}));await work.reserve(owner,{...source,sourceText:title,kind:'task',executor:'general',scope:'general',title,goal:'核对指定环境的日志'});return tasks.createForConversation(owner,{sessionId:source.sessionId,requestId:source.requestId,executor:'general'})}
 const task=await create('任务连接验收'),other=await create('另一项日志工作'),request=(version:number,connectionId:string,taskVersion=task.version)=>({requestId:randomUUID(),taskId:task.id,expectedTaskVersion:taskVersion,expectedVersion:version,targets:[{application:'example.apps/logs',connectionId}]})
 const worker=await new RoleService(pool,identity).create(owner,{requestId:randomUUID(),fields:{kind:'employee',name:'浏览器验收员工',scopes:['general'],
  duty:'核对已授权日志',dataScope:'获准日志',executionScope:'只读',skills:[],knowledge:[],responsibility:testRoleResponsibility}},{state:'paused'})
 for(const connection of connections){
  const credential:ApplicationCredential=await app.saveCredential(owner,{requestId:randomUUID(),expectedVersion:0,connectionId:connection.id,
   name:'员工账号',upstreamSubject:'worker-'+connection.id,action:'replace',accountConfirmed:true,material:{token:'employee-browser-target-secret'}})
  await app.saveBinding(owner,{requestId:randomUUID(),expectedVersion:0,subject:{kind:'employee',id:worker.id},connectionId:connection.id,credentialId:credential.id,state:'active'})
 }
 const grant=await new RoleToolGrantService(pool,identity.now,(db,actor,role,rules)=>validateApplicationGrants(db,actor,{kind:'employee',id:role.id},rules))
  .change(owner,{roleId:worker.id,expectedRoleVersion:worker.version,action:'save',rules:[applicationGrantRule(connections.map(c=>({
   application:'example.apps/logs',connectionId:c.id,operation:'search',parameterLimits:'{}',confirmation:'never',
  })))]})
 const {role}=await new RoleLifecycleService(pool,identity).change(owner,{roleId:worker.id,expectedVersion:grant.roleVersion,action:'resume',reason:'测试与生产连接均已配置'})
 const assigned=await tasks.create(owner,{requestId:randomUUID(),fields:{title:'员工应用目标验收',goal:'核对目标后执行',scope:'general'},assignee:{roleId:role.id,expectedVersion:role.version}})
 const runs=new TaskRunService(pool,identity,async()=>assert.fail('预检不创建会话'),{allowedTools:[],roleGrants:{validate:()=>{},recheck:async()=>{}}})
 const runHandler=createTaskRunHandler(owner,async()=>runs,{check:async()=>assert.fail(),send:async()=>assert.fail(),events:async()=>assert.fail(),stop:async()=>assert.fail()})
 await writeFile(join(temp,'fixture.tsx'),`import React,{useState} from 'react';import {createRoot} from 'react-dom/client';import {TaskApplicationTargets} from ${JSON.stringify(join(client,'TaskApplicationTargets.tsx'))};import {TaskDetail} from ${JSON.stringify(join(client,'TaskDetail.tsx'))};import {TaskExecutions} from ${JSON.stringify(join(client,'TaskExecutions.tsx'))};import {createTaskRunApi} from ${JSON.stringify(join(client,'task-run-api.ts'))};import {createTaskApi,projectSavedTask} from ${JSON.stringify(join(client,'task-api.ts'))};import {readTaskInputs} from ${JSON.stringify(join(client,'task-inputs.ts'))};import {emptyBusinessPreview} from ${JSON.stringify(join(client,'business-preview.ts'))};import {I18nProvider} from ${JSON.stringify(join(client,'i18n/provider.tsx'))};import {translateMessage} from ${JSON.stringify(join(client,'i18n/messages.ts'))};
const call=async(endpoint,payload)=>{const result=await(await fetch('/rpc',{method:'POST',headers:{'content-type':'application/json'},body:JSON.stringify({endpoint,payload})})).json();if(!result.ok)throw Object.assign(Error(result.message),{code:result.code,details:result.details,rejected:true});return result.value};const api=createTaskApi(call,undefined,{read:()=>localStorage.getItem('targets'),write:v=>localStorage.setItem('targets',v),clear:()=>localStorage.removeItem('targets')});const runApi=createTaskRunApi(call);const snapshot={locale:'zh-CN',dshLocale:'zh',revision:1},runtime={t:(key,params)=>translateMessage('zh-CN',key,params),subscribe:()=>()=>{},getSnapshot:()=>snapshot},noop=()=>{};
function App(){const [saved,setTask]=useState(${JSON.stringify(task)}),task=projectSavedTask(saved),[revision,setRevision]=useState(0);window.replaceTask=setTask;const props={attentionNeeds:[],attention:null,attentionReason:undefined,securityItems:[],securityActions:null,industrySource:null,executions:onRuns=>task.id===${JSON.stringify(assigned.id)}?<TaskExecutions taskId={task.id} taskVersion={task.version} taskState={task.state} assigned={true} applicationTargetRevision={revision} changed={noop} onRuns={onRuns} api={runApi} open={async()=>{}}/>:null,knowledge:null,handoffs:null,handoffRows:[],conversations:()=>null,draft:readTaskInputs({},task),patch:noop,clear:noop,review:noop,openArtifacts:noop,openPlans:noop,task,approvals:[],artifacts:[],change:noop,back:noop,backHidden:true,openSource:noop,roles:[${JSON.stringify({...role,storage:'persistent',memories:[],history:[]})}],team:noop,openRole:noop,business:emptyBusinessPreview(),openBusiness:noop,saveTemplate:noop};return <I18nProvider runtime={runtime}><button onClick={()=>setTask(${JSON.stringify(other)})}>切换任务</button><button onClick={()=>setTask(${JSON.stringify(assigned)})}>打开员工任务</button><TaskDetail {...props} applicationTargets={<TaskApplicationTargets api={api.applicationTargets} task={task} changed={()=>setRevision(value=>value+1)}/>}/></I18nProvider>}createRoot(document.getElementById('root')).render(<App/>);`)
 const built=await build({configFile:false,root,logLevel:'silent',define:{'process.env.NODE_ENV':'"development"'},build:{write:false,minify:false,rollupOptions:{external:(id:string)=>id.startsWith('node:'),treeshake:{moduleSideEffects:false}},lib:{entry:join(temp,'fixture.tsx'),name:'TaskTargetsFixture',formats:['iife']}}}),chunks=(Array.isArray(built)?built:[built]).flatMap(bundle=>'output'in bundle?bundle.output:[]),script=chunks.flatMap(file=>file.type==='chunk'?[file.code]:[]).join('\n'),styles=chunks.flatMap(file=>file.type==='asset'&&file.fileName.endsWith('.css')?[file.source]:[]).join('\n')
 const browser=await loadPlaywright().chromium.launch(launchOptions());t.after(()=>browser.close());const page=await browser.newPage({viewport:{width:390,height:1100}});page.setDefaultTimeout(10000)
 const errors:string[]=[],calls:{endpoint:string;payload:any}[]=[],responses:string[]=[];let drop=true,failRead=false,holdRead=false,release:()=>void=()=>{},markHeld:()=>void=()=>{}
 const readHeld=new Promise<void>(resolve=>{markHeld=resolve});t.after(()=>release());page.on('pageerror',(error:Error)=>errors.push(error.message))
 await page.route('**/*',async(route:any)=>{const url=new URL(route.request().url());if(url.pathname==='/')return route.fulfill({contentType:'text/html; charset=utf-8',body:'<!doctype html><html data-theme="dark"><meta charset="utf-8"><style>:root{font-size:20px}body{margin:12px;background:#222;color:#ddd;font-family:system-ui}'+styles+'</style><div id="root"></div><script src="/fixture.js"></script></html>'});if(url.pathname==='/fixture.js')return route.fulfill({contentType:'text/javascript',body:script});if(url.pathname!=='/rpc')return route.abort()
  const {endpoint,payload}=route.request().postDataJSON();calls.push({endpoint,payload});try{
   if(endpoint.endsWith('/get')&&failRead){failRead=false;return route.abort('failed')}
   const value=endpoint.startsWith('task-runs/')?await runHandler(endpoint,payload,new AbortController().signal):await handler(endpoint,payload,()=>{})
   if(endpoint.endsWith('/save')&&drop){drop=false;return route.abort('failed')}
   if(endpoint.endsWith('/get')&&holdRead){holdRead=false;const held=new Promise<void>(resolve=>{release=resolve});markHeld();await held}
   responses.push(JSON.stringify(value));return route.fulfill({json:{ok:true,value}})
  }catch(error){return route.fulfill({json:{ok:false,code:(error as any).code,message:(error as Error).message,details:(error as any).details}})}
 })
 await page.goto('http://127.0.0.1/');await page.getByRole('button',{name:'任务信息',exact:true}).waitFor();assert.equal(calls.length,0)
 const section=()=>page.getByRole('button',{name:'任务信息',exact:true}),open=()=>page.getByRole('button',{name:'选择应用目标',exact:true}).click(),select=()=>page.getByRole('combobox',{name:/任务连接/}),save=()=>page.getByRole('button',{name:'保存任务目标',exact:true}),refresh=()=>page.getByRole('button',{name:'刷新连接配置',exact:true})
 await section().click();assert.equal(calls.length,0);await open();await select().waitFor();assert.equal(calls.length,1)
 await page.getByRole('button',{name:'收起',exact:true}).click();await open();assert.equal(calls.length,1,'再次展开复用当前目录')
 await select().selectOption(connections[1]!.id);await save().click();await page.getByRole('button',{name:'核对原请求',exact:true}).waitFor()
 const first=calls.find(call=>call.endpoint.endsWith('/save'))!;assert.equal((await app.taskTargets(owner,{taskId:task.id})).configuration.version,1)
 await app.saveTaskTargets(owner,request(1,connections[0]!.id));await page.reload();await section().click();await open();await page.getByRole('button',{name:'核对原请求',exact:true}).click();await page.getByText('已核对保存结果。',{exact:true}).waitFor()
 assert.equal(await select().inputValue(),connections[0]!.id);assert.deepEqual(calls.filter(call=>call.endpoint.endsWith('/save')).at(-1),first);assert.equal(await save().isDisabled(),true)
 await select().selectOption(connections[1]!.id);failRead=true;await refresh().click();await page.getByRole('alert').waitFor();assert.equal(await select().inputValue(),connections[1]!.id,'读取失败保留选择')
 const changed=await tasks.edit(owner,{taskId:task.id,expectedVersion:task.version,fields:{goal:'负责人核对后的新目标'}}),beforeVersion=calls.length
 await page.evaluate((value:unknown)=>(window as any).replaceTask(value),changed);await page.getByText(/其他页面已修改配置/).waitFor();assert.equal(await save().isDisabled(),true);assert.equal(await select().inputValue(),connections[1]!.id);assert.equal(calls.length,beforeVersion+1,'任务版本变化只重新读取一次')
 await page.getByRole('button',{name:'使用最新配置',exact:true}).click();await select().selectOption(connections[1]!.id);await save().click();await page.getByText('已核对保存结果。',{exact:true}).waitFor();assert.equal((await app.taskTargets(owner,{taskId:task.id})).configuration.version,3)
 assert.equal(calls.filter(call=>call.endpoint.endsWith('/save')).at(-1)!.payload.expectedTaskVersion,changed.version)
 await page.getByRole('region',{name:'任务应用目标'}).scrollIntoViewIfNeeded();assert.equal(await page.evaluate(()=>document.documentElement.scrollWidth<=innerWidth),true);await page.screenshot({path:'/tmp/teloa-task-application-targets.png'})
 holdRead=true;await refresh().click();await readHeld;await page.getByRole('button',{name:'切换任务',exact:true}).click();await open();await select().waitFor();assert.equal(await select().inputValue(),'')
 const late=page.waitForResponse((response:any)=>response.url().endsWith('/rpc'));release();await late;assert.equal(await select().inputValue(),'','旧任务迟到目录不能污染新任务')
 await page.getByRole('button',{name:'打开员工任务',exact:true}).click()
 await page.getByText(/请为本次任务选择「日志搜索」的应用连接/).filter({visible:true}).first().waitFor()
 const readinessCount=()=>calls.filter(call=>call.endpoint==='task-runs/readiness'&&call.payload.taskId===assigned.id).length
 assert.equal(readinessCount(),1)
 if(!await page.getByRole('button',{name:'选择应用目标',exact:true}).isVisible())await section().click()
 await open();await select().selectOption(connections[1]!.id);await save().click()
 await page.locator('[data-teloa-focus="prepare"]:enabled').waitFor({state:'attached'})
 assert.equal(readinessCount(),2,'保存只重新核对此任务的执行条件')
 assert.equal(calls.filter(call=>call.endpoint==='task-runs/list'&&call.payload.taskId===assigned.id).length,1)
 assert.equal((await tasks.list(owner,{})).find(item=>item.id===assigned.id)?.version,assigned.version)
 assert.equal(responses.some(text=>text.includes('task-browser-secret')||text.includes('employee-browser-target-secret')),false);assert.deepEqual(errors,[])
})
