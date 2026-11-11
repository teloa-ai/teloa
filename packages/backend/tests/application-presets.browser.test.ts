import test from 'node:test'
import assert from 'node:assert/strict'
import {randomUUID} from 'node:crypto'
import {mkdtemp,writeFile,rm} from 'node:fs/promises'
import {join} from 'node:path'
import {fileURLToPath} from 'node:url'
import {build} from 'vite'
import {PostgreSqlContainer} from '@testcontainers/postgresql'
import {applicationCallAllowed,applicationCallToolName,applicationOperationGrants} from '@teloa/contract'
import {Pool,stopTestContainer} from './postgres-test-lifecycle.ts'
import {useLocalContainerRuntime} from './testcontainers-env.ts'
import {applicationPackage} from './fixtures/application-package.ts'
import {initializeTeloaDatabase} from '../src/work/initialize-database.ts'
import {MarketContentStore} from '../src/market/content-store.ts'
import {MarketLibraryService} from '../src/market/library.ts'
import {IndustryLoadService} from '../src/work/industry-loads.ts'
import {BusinessSpaceService} from '../src/work/business-spaces.ts'
import {createIndustryLoadSource} from '../src/work/industry-load-source.ts'
import {IndustryRoleService} from '../src/work/industry-roles.ts'
import {IndustryRoleSource} from '../src/work/industry-role-source.ts'
import {RoleService} from '../src/work/roles.ts'
import {RoleLifecycleService} from '../src/work/role-lifecycle.ts'
import {RoleToolGrantService} from '../src/work/role-tool-grants.ts'
import {TaskService} from '../src/work/tasks.ts'
import {TaskRunService} from '../src/work/task-runs.ts'
import {ObjectConversationService} from '../src/work/object-conversations.ts'
import {ApplicationAccessService,validateApplicationGrants} from '../src/work/application-access.ts'
import {ApplicationAdoptionService} from '../src/work/application-adoptions.ts'
import {applicationReadinessForLoad} from '../src/work/role-application-readiness.ts'
import {createApplicationAccessHandler} from '../../harness-dsh/src/application-access.ts'
import {createIndustryPrepareHandler} from '../../harness-dsh/src/industry-prepare.ts'
import {createIndustryRolesHandler} from '../../harness-dsh/src/industry-roles.ts'
import {createApplicationMcpRuntime} from '../../harness-dsh/src/application-mcp.ts'
import {applicationMaterialStore} from '../../harness-dsh/src/application-credentials.ts'
import {memoryCredentialPort} from '../../harness-dsh/src/managed-mcp-credentials.ts'
import {executeApplicationCall} from '../../harness-dsh/src/application-tool.ts'
import {createApplicationHttpTransport} from '../../harness-dsh/src/application-http.ts'
import {applicationMcpServer,applicationMcpTool} from '../../harness-dsh/tests/fixtures/application-mcp-server.ts'
import {validateIndustryManifest} from '../../client/ui-workbench/src/client/industry-manifest.ts'
// @ts-expect-error 浏览器驱动由工作树提供。
import {loadPlaywright,launchOptions} from '../../client/ui-workbench/tests/fixtures/load-playwright.mjs'

test('团队准备页采用包内预设，绑定后发现 MCP，保存同一授权并启用员工执行',{timeout:90000},async t=>{
 useLocalContainerRuntime()
 const container=await new PostgreSqlContainer('postgres:17-alpine').start(),pool=new Pool({connectionString:container.getConnectionUri()})
 t.after(async()=>{await pool.end();await stopTestContainer(container)})
 await initializeTeloaDatabase(pool)
 const owner=randomUUID(),actor={ownerId:owner,kind:'human' as const},identity={id:randomUUID,now:()=>new Date().toISOString()},market=new MarketContentStore(pool,identity),library=new MarketLibraryService(pool,market,identity),roles=new RoleService(pool,identity),lifecycle=new RoleLifecycleService(pool,identity)
 const app=new ApplicationAccessService(pool,market,applicationMaterialStore(memoryCredentialPort()),identity),mcp=createApplicationMcpRuntime(owner,async()=>app),upstream=await applicationMcpServer()
 t.after(async()=>{mcp.dispose();await upstream.close()})
 const grants=new RoleToolGrantService(pool,identity.now,(db,actor,role,rules)=>validateApplicationGrants(db,actor,{kind:'employee',id:role.id},rules))
 const handler=createApplicationAccessHandler(owner,async()=>app,(input,current)=>mcp.discover(input,current),undefined,undefined,()=>grants)
 const pack=applicationPackage({skill:false,mcp:true}),file=(path:string,value:unknown)=>({path,bytes:new TextEncoder().encode(JSON.stringify(value))})
 const roleResource=(id:string,title:string)=>({id,kind:'role',identity:{namespace:'example.roles',name:id},title,version:'1.0.0',required:true,source:{kind:'local',path:id+'.json'}})
 const members=[roleResource('analyst','预设员工'),roleResource('reviewer','手动员工')]
 const manifest={...pack.manifest,purpose:'team',domain:'soc',scope:'soc',resources:[...pack.manifest.resources,...members],relations:members.map(role=>({kind:'role-connection',from:role.id,to:'app'})),applicationPresets:[{role:'analyst',application:'app',credentialSlot:'soc-logs',operations:[{operation:'search_logs',parameterLimits:{tenant:['security']},confirmation:'never'}]}]}
 const importTeam=(value:unknown)=>market.import(actor,{kind:'industry-template',requestId:randomUUID(),source:{kind:'upload',name:'权限准备验收'},manifestPath:'teloa.json',files:[file('teloa.json',value),file('app.json',pack.definition),...members.map(role=>file(role.source.path,{format:'teloa.role/v1',kind:'employee',name:role.title,duty:'检查日志',dataScope:'获准数据',executionScope:'执行已授权操作',runtimeConfig:{agentPresetId:'security-analyst'}}))],references:[]})
 assert.deepEqual(validateIndustryManifest(manifest).applicationPresets,manifest.applicationPresets)
 const invalid={...manifest,applicationPresets:[{...manifest.applicationPresets[0],credentialId:randomUUID()}]}
 assert.throws(()=>validateIndustryManifest(invalid),{code:'teloa/invalid-input'});await assert.rejects(importTeam(invalid),{code:'teloa/invalid-input'})
 const {content}=await importTeam(manifest),loads=new IndustryLoadService(pool,identity,createIndustryLoadSource(market)),space=await new BusinessSpaceService(pool,identity).ensurePersonal(owner)
 const load=await loads.create(owner,{requestId:randomUUID(),contentId:content.id,contentHash:content.hash,target:{kind:'existing',spaceId:space.id,expectedVersion:space.version}})
 const itemInstanceId=load.items.find(item=>item.localId==='app')!.instanceId,key={loadId:load.id,itemInstanceId},employees=new IndustryRoleService(pool,identity,loads,new IndustryRoleSource(market,loads),{get:async()=>assert.fail('没有知识依赖')},roles)
 const prepare=async(localId:string)=>(await employees.instantiate(owner,{requestId:randomUUID(),loadId:load.id,itemInstanceId:load.items.find(item=>item.localId===localId)!.instanceId})).role!
 const analyst=await prepare('analyst'),reviewer=await prepare('reviewer'),resume=(roleId:string,expectedVersion:number)=>lifecycle.change(owner,{roleId,expectedVersion,action:'resume',reason:'完成应用授权'})
 const applicationFacts=async()=>{const db=await pool.connect();try{return await applicationReadinessForLoad(db,owner,load.id,market)}finally{db.release()}}
 const readiness=async()=>(await applicationFacts())[itemInstanceId]!
 const empty=async()=>({items:[]}),roleHandler=createIndustryRolesHandler(owner,async()=>employees)
 const preparation=createIndustryPrepareHandler(owner,async()=>({loads:(_method,payload)=>loads.get(owner,payload),roles:roleHandler,knowledge:empty,skills:async()=>({items:[],usages:[]}),mcp:empty,dataSources:empty,executionTools:empty,plugins:empty,skillPrograms:async()=>[],executor:async()=>assert.fail('远程 MCP 不探测运行节点'),applicationReadiness:applicationFacts,lifecycle:payload=>lifecycle.change(owner,payload)}))
 assert.equal((await grants.get(owner,{roleId:analyst.id})).grant,null)
 await assert.rejects(resume(analyst.id,analyst.version),{code:'teloa/dependency-unavailable'})
 assert.equal((await readiness()).ready,false)
 const adoptions=new ApplicationAdoptionService(pool,market,identity),root=fileURLToPath(new URL('../../../',import.meta.url)),client=fileURLToPath(new URL('../../client/ui-workbench/src/client/',import.meta.url)),temp=await mkdtemp(join(root,'.runtime-application-preset-'))
 t.after(()=>rm(temp,{recursive:true,force:true}))
 const module=(name:string)=>JSON.stringify(join(client,name))
 await writeFile(join(temp,'fixture.tsx'),`import React,{useState} from 'react';import {createRoot} from 'react-dom/client';
 import {ApplicationAccessProvider,useApplicationConfigurationChanges} from ${module('ApplicationAccessPanel.tsx')};import {TeamApplicationDetail} from ${module('TeamApplicationDetail.tsx')};
 import {IndustryReadinessPanel} from ${module('IndustryReadinessPanel.tsx')};import {createIndustryLoadApi} from ${module('industry-load-api.ts')};
 import {createApplicationAccessApi} from ${module('application-access-api.ts')};import {createApplicationAdoptionApi} from ${module('application-adoption-api.ts')};
 import {MarketLibraryProvider} from ${module('MarketLibraryInstall.tsx')};import {createMarketLibraryApi} from ${module('market-library-api.ts')};
 import {createRoleApi} from ${module('role-api.ts')};import {createRoleToolGrantApi} from ${module('role-tool-grant-api.ts')};
 import {I18nProvider} from ${module('i18n/provider.tsx')};import {translateMessage} from ${module('i18n/messages.ts')};
 const call=async(endpoint,payload)=>{const r=await(await fetch('/rpc',{method:'POST',headers:{'content-type':'application/json'},body:JSON.stringify({endpoint,payload})})).json();if(!r.ok)throw Object.assign(Error(r.message),{code:r.code,rejected:true});return r.value};
 const journal=key=>({read:()=>localStorage.getItem(key),write:v=>localStorage.setItem(key,v),clear:()=>localStorage.removeItem(key)}),owner=${JSON.stringify(owner)};
 const grants=createRoleToolGrantApi(call,journal('grants')),access=createApplicationAccessApi(call,createRoleApi(call),grants,undefined,{owner,journal:journal('applications')}),adoptions=createApplicationAdoptionApi(call,owner,journal('adoptions')),library=createMarketLibraryApi(call);
 const snapshot={locale:'zh-CN',dshLocale:'zh',revision:1},runtime={t:(key,params)=>translateMessage('zh-CN',key,params),subscribe:()=>()=>{},getSnapshot:()=>snapshot};
 const key=${JSON.stringify(key)},loads=createIndustryLoadApi(call),port={read:loads.readiness,prepare:loads.prepare};
 function Preparation(){const [revision,refresh]=useState(0),[readiness,onRead]=useState();useApplicationConfigurationChanges(()=>refresh(value=>value+1));return <><IndustryReadinessPanel loadId={key.loadId} port={port} refreshKey={String(revision)} relations={${JSON.stringify(load.relations)}} onOpen={()=>{}} onRead={onRead}/><TeamApplicationDetail api={adoptions} {...key} expected={readiness?.rows.find(row=>row.itemInstanceId===key.itemInstanceId)?.application}/></>}
 createRoot(document.getElementById('root')).render(<I18nProvider runtime={runtime}><MarketLibraryProvider api={library}><ApplicationAccessProvider api={access}><Preparation/></ApplicationAccessProvider></MarketLibraryProvider></I18nProvider>);`)
 const built=await build({configFile:false,root,logLevel:'silent',define:{'process.env.NODE_ENV':'"development"'},build:{write:false,minify:false,rollupOptions:{external:(id:string)=>id.startsWith('node:'),treeshake:{moduleSideEffects:false}},lib:{entry:join(temp,'fixture.tsx'),name:'ApplicationPresetFixture',formats:['iife']}}})
 const files=(Array.isArray(built)?built:[built]).flatMap(bundle=>'output'in bundle?bundle.output:[]),script=files.flatMap(file=>file.type==='chunk'?[file.code]:[]).join('\n'),styles=files.flatMap(file=>file.type==='asset'&&file.fileName.endsWith('.css')?[file.source]:[]).join('\n')
 const browser=await loadPlaywright().chromium.launch(launchOptions());t.after(()=>browser.close())
 const page=await browser.newPage({viewport:{width:390,height:900}});page.setDefaultTimeout(10000)
 let drop=true,command:Record<string,unknown>|undefined
 const errors:string[]=[],calls:string[]=[];page.on('pageerror',(error:Error)=>errors.push(error.message))
 await page.route('**/*',async(route:any)=>{
  const {pathname}=new URL(route.request().url())
  if(pathname==='/')return route.fulfill({contentType:'text/html; charset=utf-8',body:'<!doctype html><meta charset="utf-8"><style>body{margin:12px;font-family:system-ui}'+styles+'</style><div id="root"></div><script src="/fixture.js"></script>'})
  if(pathname==='/fixture.js')return route.fulfill({contentType:'text/javascript',body:script})
  if(pathname!=='/rpc')return route.abort()
  const {endpoint,payload}=route.request().postDataJSON();calls.push(endpoint)
  try{
   const value=endpoint.startsWith('industry-loads/')?await preparation(endpoint,payload):endpoint==='application-adoptions/directory'?await adoptions.directory({ownerId:owner,scopeIds:[load.scope]},payload):endpoint.startsWith('applications/')?await handler(endpoint,payload,()=>{}):endpoint==='market-library/inspect'?await library.inspect(owner,payload):endpoint==='market-library/install'?await library.install(owner,payload):endpoint==='market-library/list'?await library.list(owner,payload):endpoint==='roles/list'?await roles.list(owner,{}):endpoint==='role-tools/get'?await grants.get(owner,payload):endpoint==='role-tools/change'?await grants.change(owner,payload):assert.fail(endpoint)
   if(endpoint==='applications/presets/adopt'&&drop){command=payload;drop=false;return route.abort('failed')}
   return route.fulfill({json:{ok:true,value}})
  }catch(error){return route.fulfill({json:{ok:false,code:(error as {code?:string}).code,message:(error as Error).message}})}
 })
 const subject={kind:'employee' as const,id:analyst.id},secret='browser-upstream-'+randomUUID()
 upstream.accounts.set(secret,{tools:[applicationMcpTool(),applicationMcpTool('new_operation')]})
 await page.goto('http://127.0.0.1/')
 await page.getByRole('button',{name:'安装此版本应用',exact:true}).click()
 const panel=page.getByRole('region',{name:'应用连接与身份'}),selectConnection=panel.getByLabel('应用连接',{exact:true}),selectSubject=panel.getByLabel('使用主体',{exact:true})
 await panel.getByLabel('连接名称',{exact:true}).fill('生产日志');await panel.getByLabel('环境名称（例如生产、测试）').fill('生产');await panel.getByLabel('服务基础地址').fill(upstream.url);await panel.getByLabel('网络范围',{exact:true}).selectOption('private');await panel.getByRole('button',{name:'保存连接',exact:true}).click()
 await panel.getByLabel('身份名称',{exact:true}).fill('日志账号');await panel.getByLabel('上游账号标识',{exact:true}).fill('logs-user');await panel.getByLabel('新密钥',{exact:true}).fill(secret);await panel.getByRole('checkbox',{name:/我已核对，新密钥/}).check()
 const [credentialResponse]=await Promise.all([page.waitForResponse((response:any)=>response.url().endsWith('/rpc')&&response.request().postDataJSON()?.endpoint==='applications/credential'),panel.getByRole('button',{name:'保存调用身份',exact:true}).click()])
 assert.equal((await credentialResponse.json()).ok,true)
 const {connections,credentials}=await app.list(owner,{}),connection=connections[0]!,credential=credentials[0]!
 await selectSubject.selectOption(analyst.id);await panel.getByText('soc-logs',{exact:true}).waitFor()
 assert.equal(await panel.getByText('核对包内授权预设',{exact:true}).count(),0)
 await panel.getByLabel('采用账号',{exact:true}).selectOption(credential.id);await panel.getByRole('button',{name:'保存身份绑定',exact:true}).click()
 await panel.getByText('核对包内授权预设',{exact:true}).click()
 const adopt=panel.getByRole('button',{name:'采用预设并保存授权',exact:true})
 assert.equal(await adopt.isDisabled(),true);await assert.rejects(resume(analyst.id,analyst.version),{code:'teloa/dependency-unavailable'})
 await panel.getByRole('button',{name:'发现或刷新此身份的工具',exact:true}).click();await panel.getByRole('checkbox',{name:/new_operation/}).waitFor()
 assert.equal(upstream.counts.calls.length,0);assert.equal((await grants.get(owner,{roleId:analyst.id})).grant,null)
 await adopt.click();await panel.getByRole('button',{name:'核对原请求',exact:true}).waitFor()
 await page.reload();await panel.getByRole('button',{name:'核对原请求',exact:true}).click()
 await selectConnection.selectOption(connection.id);await selectSubject.selectOption(analyst.id)
 assert.ok(command);const adopted=(await grants.get(owner,{roleId:analyst.id})).grant!;assert.equal(adopted.roleVersion,analyst.version+1)
 assert.equal(await panel.getByRole('checkbox',{name:/new_operation/}).isChecked(),false)
 const adoptedOps=applicationOperationGrants(adopted.rules);assert.equal(adoptedOps.length,1);assert.equal(adoptedOps[0]!.parameterLimits,'{"tenant":["security"]}')
 const receipt=(await pool.query('select result from teloa_application_changes where owner_id=$1 and request_id=$2',[owner,command.requestId])).rows[0].result
 assert.deepEqual(receipt.source,{...key,contentId:content.id,contentHash:content.hash,resourceId:'app',credentialSlot:'soc-logs'})
 assert.equal((await grants.get(owner,{roleId:reviewer.id})).grant,null)
 await assert.rejects(handler('applications/presets/adopt',{...command,requestId:randomUUID(),roleId:reviewer.id,expectedRoleVersion:reviewer.version},()=>{}),{code:'teloa/version-conflict'})
 await assert.rejects(app.packagePresets(randomUUID(),key),{code:'teloa/not-found'})
 const preparationPanel=page.getByRole('region',{name:'模板准备就绪'})
 await preparationPanel.getByRole('button',{name:'继续准备就绪员工',exact:true}).click()
 const [preparationResponse]=await Promise.all([page.waitForResponse((response:any)=>response.url().endsWith('/rpc')&&response.request().postDataJSON()?.endpoint==='industry-loads/prepare'),preparationPanel.getByRole('button',{name:'确认',exact:true}).click()])
 const preparationResult=await preparationResponse.json();assert.equal(preparationResult.ok,true)
 assert.deepEqual(preparationResult.value.results.filter((row:{step:string})=>row.step==='role-resume').map((row:{title:string;outcome:string})=>[row.title,row.outcome]).sort(),[['手动员工','skipped'],['预设员工','done']])
 const enabled=(await roles.get(owner,analyst.id))!;assert.equal(enabled.state,'active');assert.equal((await roles.get(owner,reviewer.id))?.state,'paused')
 await selectSubject.selectOption(reviewer.id);await panel.getByLabel('采用账号',{exact:true}).selectOption(credential.id);await panel.getByRole('button',{name:'保存身份绑定',exact:true}).click()
 await panel.getByRole('button',{name:'发现或刷新此身份的工具',exact:true}).click()
 await panel.getByRole('checkbox',{name:/search_logs/}).check();await panel.getByLabel('执行确认',{exact:true}).selectOption('never');await panel.getByLabel(/参数允许值/).fill('{"tenant":["security"]}')
 await Promise.all([page.waitForResponse((response:any)=>response.url().endsWith('/rpc')&&response.request().postDataJSON()?.endpoint==='role-tools/change'),panel.getByRole('button',{name:'保存操作授权',exact:true}).click()])
 assert.deepEqual((await grants.get(owner,{roleId:reviewer.id})).grant?.rules,adopted.rules)
 assert.equal((await readiness()).ready,true)
 const task=await new TaskService(pool,identity).create(owner,{requestId:randomUUID(),fields:{title:'检索日志',goal:'检查安全日志',scope:load.scope},assignee:{roleId:enabled.id,expectedVersion:enabled.version}}),sessionId=randomUUID(),conversationId=randomUUID(),inspect=async()=>({id:conversationId,ownerId:owner,sessionId,status:'ready'})
 await new ObjectConversationService(pool,inspect,identity.now).change(owner,{requestId:randomUUID(),kind:'task',objectId:task.id,expectedObjectVersion:task.version,sessionId,expectedLinkVersion:0,action:'link'})
 const runs=new TaskRunService(pool,identity,inspect,{allowedTools:[],roleGrants:{validate:(rules,_knowledge,context)=>validateApplicationGrants(context.db,owner,subject,rules),recheck:async()=>{}}}),run=await runs.prepare(owner,{requestId:randomUUID(),taskId:task.id,expectedTaskVersion:task.version,roleId:enabled.id,expectedRoleVersion:enabled.version,sessionId,expectedLinkVersion:1})
 await runs.claim(owner,{runId:run.id})
 const args={application:'example.apps/remote',operation:'search_logs',parameters:'{"tenant":"security","filter":{"severity":"high"}}'},policy=await runs.toolPolicy(owner,{sessionId})
 assert.ok(policy);assert.ok(policy.allowedTools.includes(applicationCallToolName)&&applicationCallAllowed(policy.argumentRules,args))
 assert.equal(applicationCallAllowed(policy.argumentRules,{...args,operation:'new_operation'}),false)
 const transport=createApplicationHttpTransport();t.after(()=>transport.dispose())
 await executeApplicationCall({owner,service:async()=>app,mcp,caller:async()=>({id:run.id,roleId:enabled.id,sessionId})},{name:applicationCallToolName,callId:randomUUID(),arguments:args,signal:AbortSignal.timeout(5000)} as Parameters<typeof executeApplicationCall>[1],transport)
 assert.deepEqual(upstream.counts.calls,[{token:secret,name:'search_logs',arguments:JSON.parse(args.parameters)}])
 await grants.change(owner,{roleId:enabled.id,expectedRoleVersion:enabled.version,action:'revoke',rules:[]})
 assert.deepEqual(await handler('applications/presets/adopt',command,()=>{}),receipt)
 assert.equal((await grants.get(owner,{roleId:enabled.id})).grant?.state,'revoked')
 assert.ok(!(await page.evaluate(()=>JSON.stringify(localStorage))).includes(secret));assert.deepEqual(errors,[])
 const directory=await app.packagePresets(owner,key)
 assert.deepEqual(directory.items.map(item=>item.roleId),[analyst.id]);assert.equal(calls.filter(endpoint=>endpoint==='applications/presets/list').length,2,'授权保存仅刷新授权状态')
})
