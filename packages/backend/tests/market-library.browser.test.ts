import test from 'node:test'
import assert from 'node:assert/strict'
import {mkdtemp,writeFile,rm} from 'node:fs/promises'
import {fileURLToPath} from 'node:url'
import {join} from 'node:path'
import {randomUUID} from 'node:crypto'
import {build} from 'vite'
import {PostgreSqlContainer} from '@testcontainers/postgresql'
import {Pool} from './postgres-test-lifecycle.ts'
import {useLocalContainerRuntime} from './testcontainers-env.ts'
import {MarketContentStore} from '../src/market/content-store.ts'
import {MarketLibraryService} from '../src/market/library.ts'
import {initializeTeloaDatabase} from '../src/work/initialize-database.ts'
import {BusinessSpaceService} from '../src/work/business-spaces.ts'
import {BusinessScopeService} from '../src/work/business-scopes.ts'
import {createMarketLibraryHandler} from '../../harness-dsh/src/market-library.ts'
import {WorkError} from '@teloa/contract'
import {applicationPackage} from './fixtures/application-package.ts'
import {listMarketLibraryAdoptions} from '../src/work/market-configuration-adoptions.ts'
import {IndustryLoadService} from '../src/work/industry-loads.ts'
import {createIndustryLoadSource} from '../src/work/industry-load-source.ts'
import {IndustryKnowledgeService} from '../src/work/industry-knowledge.ts'
import {IndustryReferenceCatalog} from '../src/capabilities/industry-reference-catalog.ts'
import {IndustryRoleService} from '../src/work/industry-roles.ts'
import {IndustryRoleSource} from '../src/work/industry-role-source.ts'
import {ResourceService} from '../src/capabilities/resources.ts'
import {RoleService} from '../src/work/roles.ts'
import {RoleLifecycleService} from '../src/work/role-lifecycle.ts'
import {TaskService} from '../src/work/tasks.ts'
import {ObjectConversationService} from '../src/work/object-conversations.ts'
import {TaskRunService} from '../src/work/task-runs.ts'
import {IndustryPlanSource} from '../src/work/industry-plan-source.ts'
import {IndustryWorkSource} from '../src/work/industry-work-source.ts'
import {applicationReadinessForLoad} from '../src/work/role-application-readiness.ts'
import {createIndustryKnowledgeHandler} from '../../harness-dsh/src/industry-knowledge.ts'
import {createIndustryRolesHandler} from '../../harness-dsh/src/industry-roles.ts'
import {createIndustryPrepareHandler} from '../../harness-dsh/src/industry-prepare.ts'
// @ts-expect-error 使用工作树内真实浏览器驱动。
import {loadPlaywright,launchOptions} from '../../client/ui-workbench/tests/fixtures/load-playwright.mjs'

test('真实浏览器及 PG：窄屏安装和批量加入业务资料，断线后核对原请求',{timeout:60000},async t=>{
 useLocalContainerRuntime()
 const root=fileURLToPath(new URL('../../../',import.meta.url)),client=fileURLToPath(new URL('../../client/ui-workbench/src/client/',import.meta.url)),temp=await mkdtemp(join(root,'.runtime-market-library-'))
 t.after(()=>rm(temp,{recursive:true,force:true}))
 const container=await new PostgreSqlContainer('postgres@sha256:18cfe3ef5e6815560c98237d6216d1e5119702fb0f3894c8785dd58b8bbe5d73').start(),pool=new Pool({connectionString:container.getConnectionUri()})
 t.after(async()=>{await pool.end();await container.stop()})
 await initializeTeloaDatabase(pool)
 const owner=randomUUID(),identity={id:randomUUID,now:()=>new Date().toISOString()},market=new MarketContentStore(pool,identity),library=new MarketLibraryService(pool,market,identity),handler=createMarketLibraryHandler(owner,async()=>library)
 const space=await new BusinessSpaceService(pool,identity).ensurePersonal(owner)
 await BusinessScopeService.ensure(pool,owner,{scope:'soc',title:'安全运营',kind:'domain',spaceId:space.id})
 const resources=Array.from({length:52},(_,i)=>({id:'manual-'+i,identity:{namespace:'example.security-operations',name:'manual-'+i},kind:'knowledge',title:(i===0?'包含长名称的安全运营参考资料与事件处理规则':'参考资料')+' '+i,version:'1.0.0',required:true,source:{kind:'local',path:'manual-'+i+'.md'}}))
 const manifest={format:'teloa.business-package/v5',id:'team',identity:{namespace:'example',name:'team'},title:'安全团队',version:'1.0.0',domain:'soc',scope:'soc',description:'参考资料',resources,relations:[],entrypoints:[]},file=(path:string,text:string)=>({path,bytes:new TextEncoder().encode(text)})
 const content=(await market.import({ownerId:owner,kind:'human'},{kind:'industry-template',requestId:randomUUID(),source:{kind:'upload',name:'团队'},manifestPath:'teloa.json',files:[file('teloa.json',JSON.stringify(manifest)),...resources.map(resource=>file(resource.source.path,'# '+resource.title))],references:[]})).content
 const target={contentId:content.id,contentHash:content.hash}
 await writeFile(join(temp,'fixture.tsx'),`import React from 'react';import {createRoot} from 'react-dom/client';
import {MarketLibraryProvider,MarketLibraryInstall} from '${client}MarketLibraryInstall.tsx';import {createMarketLibraryApi} from '${client}market-library-api.ts';
import {I18nProvider} from '${client}i18n/provider.tsx';import {translateMessage} from '${client}i18n/messages.ts';
const journal=key=>({read:()=>localStorage.getItem(key),write:value=>localStorage.setItem(key,value),clear:()=>localStorage.removeItem(key)});
const api=createMarketLibraryApi(async(endpoint,payload)=>{const response=await fetch('/rpc',{method:'POST',body:JSON.stringify({endpoint,payload})});const result=await response.json();if(!result.ok)throw Object.assign(Error(result.message),{code:result.code,rejected:true});return result.value},journal('install'),undefined,journal('knowledge'));
const snapshot={locale:'zh-CN',dshLocale:'zh',revision:1},runtime={t:(key,params)=>translateMessage('zh-CN',key,params),subscribe:()=>()=>{},getSnapshot:()=>snapshot};
function App(){const [shown,setShown]=React.useState(true),[resource,setResource]=React.useState('');return <I18nProvider runtime={runtime}><MarketLibraryProvider api={api}><button onClick={()=>setShown(value=>!value)}>{shown?'离开详情':'返回详情'}</button>{shown&&<MarketLibraryInstall {...${JSON.stringify(target)}} knowledgeSpaces={[{scope:'soc',title:'安全运营'}]} openResource={setResource}/>}<output data-resource>{resource}</output></MarketLibraryProvider></I18nProvider>}
createRoot(document.getElementById('root')).render(<App/>);`)
 const built=await build({configFile:false,root,logLevel:'silent',define:{'process.env.NODE_ENV':'"development"'},build:{write:false,minify:false,rollupOptions:{external:(id:string)=>id.startsWith('node:'),treeshake:{moduleSideEffects:false}},lib:{entry:join(temp,'fixture.tsx'),name:'MarketLibraryFixture',formats:['iife']}}})
 const chunks=(Array.isArray(built)?built:[built]).flatMap(bundle=>'output' in bundle?bundle.output:[]),script=chunks.flatMap(file=>file.type==='chunk'?[file.code]:[]).join('\n'),styles=chunks.flatMap(file=>file.type==='asset'&&file.fileName.endsWith('.css')?[file.source]:[]).join('\n')
 const browser=await loadPlaywright().chromium.launch(launchOptions());t.after(()=>browser.close())
 const page=await browser.newPage({viewport:{width:390,height:900}});page.setDefaultTimeout(8000)
 const errors:string[]=[],calls:{endpoint:string;payload:any}[]=[];page.on('pageerror',(error:Error)=>errors.push(error.message))
 let failRead=true,dropWrite=true,dropKnowledge=true
 await page.route('**/*',async(route:any)=>{
  const url=new URL(route.request().url())
  if(url.pathname==='/')return route.fulfill({contentType:'text/html; charset=utf-8',body:'<!doctype html><meta charset="utf-8"><style>:root{font-size:20px;--teloa-font-caption:.85rem;--teloa-text:#ddd;--teloa-muted:#aaa;--teloa-border:#555;--teloa-background:#222;--teloa-surface:#333;--teloa-focus:#e9c56b;--teloa-leading-body:1.5}body{margin:16px;background:#222;color:#ddd;font-family:system-ui}button{font:inherit}'+styles+'</style><div id="root"></div><script src="/fixture.js"></script>'})
  if(url.pathname==='/fixture.js')return route.fulfill({contentType:'text/javascript',body:script})
  if(url.pathname==='/rpc'){
   const {endpoint,payload}=route.request().postDataJSON();calls.push({endpoint,payload})
   if(endpoint==='market-library/inspect'&&failRead)return route.fulfill({json:{ok:false,code:'teloa/storage-unavailable',message:'暂时离线'}})
   try{
    const value=await handler(endpoint,payload)
    if(endpoint==='market-library/install'&&dropWrite){dropWrite=false;return route.abort()}
    if(endpoint==='market-library/prepare-knowledge'&&dropKnowledge){dropKnowledge=false;return route.abort()}
    return route.fulfill({json:{ok:true,value}})
   }catch(error){return route.fulfill({json:{ok:false,code:(error as any).code,message:(error as Error).message}})}
  }
  return route.abort()
 })
 await page.goto('http://127.0.0.1/')
 const panel=page.getByRole('region',{name:'模块安装'})
 await panel.getByText('安装状态未知',{exact:true}).waitFor();assert.equal(await panel.getByRole('checkbox').count(),0)
 failRead=false;await panel.getByRole('button',{name:'刷新状态'}).click();await panel.getByRole('checkbox',{name:'选择全部可安装模块'}).waitFor()
 assert.equal(await panel.getByRole('listitem').count(),50)
 await panel.getByRole('checkbox',{name:'选择全部可安装模块'}).check();await panel.getByRole('button',{name:'安装所选模块'}).click()
 await panel.getByRole('button',{name:'重试原安装请求'}).waitFor()
 assert.equal((await library.list(owner,{})).total,52)
 await panel.getByRole('button',{name:'重试原安装请求'}).click();await panel.getByText('模块已安装到个人资源库。',{exact:true}).waitFor()
 assert.equal(await panel.getByText('已安装到资源库',{exact:true}).count(),50)
 const writes=calls.filter(row=>row.endpoint==='market-library/install');assert.equal(writes.length,2);assert.equal(writes[0]!.payload.requestId,writes[1]!.payload.requestId);assert.equal(writes[0]!.payload.resourceIds.length,52)
 const reads=calls.filter(row=>row.endpoint==='market-library/inspect').length
 await page.getByRole('button',{name:'离开详情'}).click();await page.getByRole('button',{name:'返回详情'}).click();await panel.getByText('已安装到资源库',{exact:true}).first().waitFor()
 assert.equal(calls.filter(row=>row.endpoint==='market-library/inspect').length,reads)
 await panel.getByRole('button',{name:'再显示 50 项'}).click();assert.equal(await panel.getByRole('listitem').count(),52)
 assert.equal(await page.evaluate(()=>document.documentElement.scrollWidth<=innerWidth),true)
 await page.evaluate(()=>window.scrollTo(0,0));await page.screenshot({path:'/tmp/teloa-market-library-acceptance.png'})
 await page.reload();await panel.getByText('已安装到资源库',{exact:true}).first().waitFor()
 await panel.getByText('加入业务资料',{exact:true}).click()
 const knowledge=panel.getByRole('region',{name:'加入业务资料'})
 await knowledge.getByLabel('目标业务').selectOption('soc')
 await knowledge.getByRole('checkbox').nth(0).check()
 await knowledge.getByRole('checkbox').nth(1).check()
 await knowledge.getByRole('button',{name:'加入所选资料'}).click()
 await knowledge.getByRole('alert').waitFor()
 assert.equal((await pool.query('select 1 from teloa_market_knowledge_versions where owner_id=$1 and scope=$2',[owner,'soc'])).rowCount,2)
 await page.reload()
 await panel.getByText('加入业务资料',{exact:true}).click()
 await knowledge.getByRole('button',{name:'核对原请求'}).click()
 await knowledge.getByText('安全运营 · 2 项知识的加入记录已确认。',{exact:true}).waitFor()
 await knowledge.getByRole('button',{name:/查看资料/}).first().click()
 const selected=await page.locator('[data-resource]').textContent()
 assert.equal((await pool.query('select 1 from teloa_market_knowledge_versions where owner_id=$1 and resource_id=$2',[owner,selected])).rowCount,1)
 const preparations=calls.filter(row=>row.endpoint==='market-library/prepare-knowledge')
 assert.equal(preparations.length,2)
 assert.deepEqual(preparations[0]?.payload,preparations[1]?.payload)
 assert.equal((await pool.query('select 1 from teloa_industry_loads where owner_id=$1',[owner])).rowCount,0)
 assert.equal(await page.evaluate(()=>document.documentElement.scrollWidth<=innerWidth),true)
 await panel.getByText('加入业务资料',{exact:true}).click()
 failRead=true;await panel.getByRole('button',{name:'刷新状态'}).click();await panel.getByRole('alert').waitFor()
 assert.equal(await panel.getByText('已安装到资源库',{exact:true}).count(),50,'失败保留已确认事实，不重置为未安装')
 assert.equal((await library.list(owner,{})).total,52);assert.deepEqual(errors,[])
 assert.ok(calls.every(row=>row.endpoint.startsWith('market-library/')))
})

test('市场安装后批量采用员工模板，恢复原请求并按目标业务准备和领取工作',{timeout:90000},async t=>{
 useLocalContainerRuntime()
 const root=fileURLToPath(new URL('../../../',import.meta.url)),client=fileURLToPath(new URL('../../client/ui-workbench/src/client/',import.meta.url))
 const temp=await mkdtemp(join(root,'.runtime-market-employees-'));t.after(()=>rm(temp,{recursive:true,force:true}))
 const container=await new PostgreSqlContainer('postgres@sha256:18cfe3ef5e6815560c98237d6216d1e5119702fb0f3894c8785dd58b8bbe5d73').start()
 const pool=new Pool({connectionString:container.getConnectionUri()});t.after(async()=>{await pool.end();await container.stop()})
 await initializeTeloaDatabase(pool)
 const owner=randomUUID(),actor={ownerId:owner,kind:'human' as const},identity={id:randomUUID,now:()=>new Date().toISOString()}
 const market=new MarketContentStore(pool,identity),library=new MarketLibraryService(pool,market,identity,listMarketLibraryAdoptions)
 const loads=new IndustryLoadService(pool,identity,createIndustryLoadSource(market)),handler=createMarketLibraryHandler(owner,async()=>library,async()=>loads)
 const space=await new BusinessSpaceService(pool,identity).ensurePersonal(owner)
 await BusinessScopeService.ensure(pool,owner,{scope:'audit',title:'审计团队',kind:'domain',spaceId:space.id})
 await BusinessScopeService.ensure(pool,owner,{scope:'soc',title:'安全团队',kind:'domain',spaceId:space.id})
 const spaces=(await new BusinessScopeService(pool).list(owner)).filter(scope=>scope.kind==='domain')
 const pack=applicationPackage({skill:false})
 const resource=(id:string,kind:string,title:string,path:string)=>({id,kind,title,version:'1.0.0',identity:{namespace:'example.employee-adoption',name:id},required:true,source:{kind:'local',path}})
 const members=[resource('reader','role','审计员','reader.json'),resource('operator','role','日志操作员','operator.json')]
 const deps=[resource('guide','knowledge','核对规则','guide.md'),resource('report','work-template','调查模板','report.json'),resource('daily','plan','每日调查','daily.json')]
 const manifest={...pack.manifest,purpose:'team',scope:'author-scope',resources:[...pack.manifest.resources,...members,...deps],relations:[
  {kind:'role-knowledge',from:'reader',to:'guide'},{kind:'role-work',from:'reader',to:'daily'},{kind:'role-connection',from:'operator',to:'app'},
 ],entrypoints:['report']}
 const file=(path:string,value:unknown)=>({path,bytes:Buffer.from(typeof value==='string'?value:JSON.stringify(value))})
 const {content}=await market.import(actor,{kind:'industry-template',requestId:randomUUID(),source:{kind:'upload',name:'员工模板包'},manifestPath:'teloa.json',files:[
  file('teloa.json',manifest),file('app.json',pack.definition),file('guide.md','核对身份和时间戳。'),
  file('report.json',{format:'teloa.work-template/v1',id:'report',version:'1.0.0',title:'调查模板',domain:'general',description:'核对日志',requirements:['完成复核'],output:'调查报告',skills:[]}),
  file('daily.json',{format:'teloa.plan/v1',version:'1.0.0',title:'每日调查',workTemplate:'report',dataScope:'本业务日志',trigger:{kind:'schedule',cadence:'daily',weekday:1,time:'09:00',timezone:'Asia/Singapore'}}),
  ...members.map(member=>file(member.source.path,{format:'teloa.role/v1',kind:'employee',name:member.title,duty:'核对日志',dataScope:'已授权资料',executionScope:'核对日志',runtimeConfig:{agentPresetId:'security-analyst'}})),
 ]})
 const roles=new RoleService(pool,identity),reference=new IndustryReferenceCatalog(pool,market,loads),resources=new ResourceService(pool,reference,identity)
 const knowledge=new IndustryKnowledgeService(pool,identity,loads,reference,resources)
 const employees=new IndustryRoleService(pool,identity,loads,new IndustryRoleSource(market,loads),knowledge,roles)
 const lifecycle=new RoleLifecycleService(pool,identity,undefined,undefined,undefined,undefined,{
  verify:async(db,ownerId,role,ids)=>{for(const id of ids)await resources.readFixedInTransaction(db,{ownerId,kind:'human',scopeIds:role.scopes},id)},
 })
 const empty=async()=>({items:[]})
 const prepare=createIndustryPrepareHandler(owner,async()=>({
  loads:(_endpoint,input)=>loads.get(owner,input),knowledge:createIndustryKnowledgeHandler(owner,async()=>knowledge),roles:createIndustryRolesHandler(owner,async()=>employees),
  mcp:empty,dataSources:empty,executionTools:empty,plugins:empty,skills:async()=>({items:[],usages:[]}),skillPrograms:async()=>[],
  executor:async()=>assert.fail('此模板不需要运行节点'),
  applicationReadiness:async loadId=>{const db=await pool.connect();try{return await applicationReadinessForLoad(db,owner,loadId,market)}finally{db.release()}},
  lifecycle:input=>lifecycle.change(owner,input),
 }))
 await writeFile(join(temp,'fixture.tsx'),`import React from 'react';import {createRoot} from 'react-dom/client';
import {MarketLibraryProvider,MarketLibraryInstall} from '${client}MarketLibraryInstall.tsx';
import {MarketModuleDirectory} from '${client}MarketModuleDirectory.tsx';import {BusinessScopeProvider} from '${client}business-scope-context.tsx';
import {IndustryReadinessPanel} from '${client}IndustryReadinessPanel.tsx';import {createIndustryLoadApi} from '${client}industry-load-api.ts';
import {createMarketLibraryApi} from '${client}market-library-api.ts';import {I18nProvider} from '${client}i18n/provider.tsx';import {translateMessage} from '${client}i18n/messages.ts';
const call=async(endpoint,payload)=>{const result=await(await fetch('/rpc',{method:'POST',body:JSON.stringify({endpoint,payload})})).json();if(!result.ok)throw Object.assign(Error(result.message),{code:result.code,rejected:true});return result.value};
const journal={read:()=>localStorage.getItem('employees'),write:value=>localStorage.setItem('employees',value),clear:()=>localStorage.removeItem('employees')};
const api=createMarketLibraryApi(call,undefined,undefined,undefined,journal),loads=createIndustryLoadApi(call),port={read:loads.readiness,prepare:loads.prepare};
const spaces=${JSON.stringify(spaces)},target=${JSON.stringify({contentId:content.id,contentHash:content.hash})};
const snapshot={locale:'zh-CN',dshLocale:'zh',revision:1},runtime={t:(key,params)=>translateMessage('zh-CN',key,params),subscribe:()=>()=>{},getSnapshot:()=>snapshot};
function App(){const [directory,showDirectory]=React.useState(false),[query,setQuery]=React.useState(''),[load,setLoad]=React.useState();
 const openLoad=async loadId=>setLoad(await loads.get(loadId));
 return <I18nProvider runtime={runtime}><BusinessScopeProvider labels={spaces}><MarketLibraryProvider api={api}>
 <button onClick={()=>{showDirectory(true);setLoad(undefined)}}>员工模板目录</button>
 {directory?<MarketModuleDirectory type="employees" items={[]} query={query} onQueryChange={setQuery} open={()=>{}} teamScopes={spaces} manageTeam={openLoad}/>:<MarketLibraryInstall {...target}/>}
 {load&&<IndustryReadinessPanel key={load.id} loadId={load.id} port={port} relations={load.relations} onOpen={()=>{}}/>}
 </MarketLibraryProvider></BusinessScopeProvider></I18nProvider>}
createRoot(document.getElementById('root')).render(<App/>);`)
 const built=await build({configFile:false,root,logLevel:'silent',define:{'process.env.NODE_ENV':'"development"'},build:{write:false,minify:false,rollupOptions:{external:(id:string)=>id.startsWith('node:'),treeshake:{moduleSideEffects:false}},lib:{entry:join(temp,'fixture.tsx'),name:'MarketEmployeesFixture',formats:['iife']}}})
 const chunks=(Array.isArray(built)?built:[built]).flatMap(bundle=>'output'in bundle?bundle.output:[])
 const script=chunks.flatMap(file=>file.type==='chunk'?[file.code]:[]).join('\n'),styles=chunks.flatMap(file=>file.type==='asset'&&file.fileName.endsWith('.css')?[file.source]:[]).join('\n')
 const browser=await loadPlaywright().chromium.launch(launchOptions());t.after(()=>browser.close())
 const page=await browser.newPage({viewport:{width:390,height:900}});page.setDefaultTimeout(10000)
 const requests:unknown[]=[],libraryReads:number[]=[],errors:string[]=[];let drop=true
 page.on('pageerror',(error:Error)=>errors.push(error.message))
 await page.route('**/*',async(route:any)=>{
  const {pathname}=new URL(route.request().url())
  if(pathname==='/')return route.fulfill({contentType:'text/html; charset=utf-8',body:'<!doctype html><meta charset="utf-8"><style>:root{font-size:20px}body{margin:12px}'+styles+'</style><div id="root"></div><script src="/fixture.js"></script>'})
  if(pathname==='/fixture.js')return route.fulfill({contentType:'text/javascript',body:script})
  if(pathname!=='/rpc')return route.abort()
  const {endpoint,payload}=route.request().postDataJSON()
  if(endpoint==='market-library/list')libraryReads.push(payload.limit)
  try{
   const value=endpoint==='industry-loads/get'?await loads.get(owner,payload):endpoint.startsWith('industry-loads/')?await prepare(endpoint,payload):await handler(endpoint,payload)
   if(endpoint==='market-library/adopt-employees'){requests.push(payload);if(drop){drop=false;return route.abort()}}
   return route.fulfill({json:{ok:true,value}})
  }catch(error){return route.fulfill({json:{ok:false,code:(error as any).code,message:(error as Error).message}})}
 })
 await page.goto('http://127.0.0.1/')
 const install=page.getByRole('region',{name:'模块安装'})
 for(const member of members)await install.getByRole('checkbox',{name:new RegExp(member.title)}).check()
 await install.getByRole('button',{name:'安装所选模块'}).click()
 await install.getByText('模块已安装到个人资源库。',{exact:true}).waitFor()
 const installed=(await library.list(owner,{})).items
 assert.equal(installed.length,2);assert.ok(installed.every(entry=>entry.kind==='role'))
 assert.deepEqual((await loads.list(owner,{})).items,[])
 assert.deepEqual(await roles.list(owner,{}),[])
 const command={requestId:randomUUID(),scope:'audit',entryIds:installed.map(entry=>entry.id)}
 await assert.rejects(loads.adoptInstalledEmployees(owner,{...command,scope:'author-scope'},()=>{}),{code:'teloa/forbidden'})
 let checks=0
 await assert.rejects(loads.adoptInstalledEmployees(owner,command,()=>{
  if(++checks===4)throw new WorkError('teloa/forbidden','当前本人已变化')
 }),{code:'teloa/forbidden'})
 assert.deepEqual((await loads.list(owner,{})).items,[])
 assert.equal((await pool.query('select count(*)::int n from teloa_market_contents where owner_id=$1',[owner])).rows[0].n,1)
 assert.equal((await pool.query('select 1 from teloa_market_employee_adoption_requests where owner_id=$1',[owner])).rowCount,0)

 const openSelection=async()=>{
  await page.getByRole('button',{name:'员工模板目录'}).click()
  const directory=page.getByRole('region',{name:'员工',exact:true})
  await directory.getByRole('button',{name:'已安装',exact:true}).click()
  await directory.getByText('采用员工模板',{exact:true}).click()
  return directory.getByRole('region',{name:'采用员工模板'})
 }
 const first=await openSelection()
 await first.getByLabel('目标业务').selectOption('audit')
 for(const member of members)await first.getByRole('checkbox',{name:new RegExp(member.title)}).check()
 await first.getByRole('button',{name:'采用所选模板'}).click()
 await first.getByText(/采用结果待核对/).waitFor()
 assert.deepEqual(await roles.list(owner,{}),[])
 await page.reload()
 const recovered=await openSelection()
 const readsBeforeRecovery=libraryReads.length
 await recovered.getByRole('button',{name:'核对原请求'}).click()
 await recovered.getByText('审计团队 · 2 项员工模板已采用。',{exact:true}).waitFor()
 const adoptedBadges=page.getByRole('region',{name:'员工',exact:true}).getByText(/团队已采用 1\.0\.0/)
 await adoptedBadges.first().waitFor()
 assert.equal(await adoptedBadges.count(),2)
 assert.deepEqual(libraryReads.slice(readsBeforeRecovery),[1])
 assert.equal(requests.length,2);assert.deepEqual(requests[0],requests[1])
 const adopted=(await loads.list(owner,{})).items
 assert.equal(adopted.length,2);assert.ok(adopted.every(load=>load.scope==='audit'))
 const readerLoad=adopted.find(load=>load.templateTitle==='审计员')!
 assert.deepEqual(readerLoad.items.map(item=>item.localId),['daily','guide','reader','report'])
 const fixedPlan=await new IndustryPlanSource(market,loads,new IndustryWorkSource(market,loads)).read(owner,readerLoad.id,readerLoad.items.find(item=>item.localId==='daily')!.instanceId)
 assert.equal(fixedPlan.scope,'audit');assert.equal(fixedPlan.work.templateId,'report')
 assert.deepEqual(adopted.find(load=>load.templateTitle==='日志操作员')!.items.map(item=>item.localId),['app','operator'])
 assert.equal((await library.list(owner,{})).total,2)
 assert.deepEqual((await new BusinessScopeService(pool).list(owner)).filter(row=>row.kind==='domain').map(row=>row.scope).sort(),['audit','soc'])
 const repeat=await loads.adoptInstalledEmployees(owner,command,()=>{})
 assert.deepEqual(repeat.items.map(item=>item.loadId).sort(),adopted.map(load=>load.id).sort())
 const revisions=(await pool.query(`select snapshot from teloa_team_configuration_revisions
  where owner_id=$1 and scope='audit' and change->>'kind'='package-load'`,[owner])).rows
 assert.equal(revisions.length,1)
 assert.deepEqual(revisions[0]!.snapshot.packages.map((item:{loadId:string})=>item.loadId).sort(),adopted.map(load=>load.id).sort())
 const other=await loads.adoptInstalledEmployees(owner,{...command,requestId:randomUUID(),scope:'soc',entryIds:[installed.find(entry=>entry.title==='审计员')!.id]},()=>{})
 assert.ok(adopted.every(load=>load.id!==other.items[0]!.loadId))
 assert.equal((await loads.get(owner,{loadId:other.items[0]!.loadId})).scope,'soc')

 const readiness=page.getByRole('region',{name:'模板准备就绪'})
 const prepareEmployee=async(title:string,action:string)=>{
  await recovered.getByRole('button',{name:'准备员工 '+title,exact:true}).click()
  await readiness.getByRole('button',{name:action,exact:true}).click()
  await Promise.all([page.waitForResponse((response:any)=>response.request().postDataJSON()?.endpoint==='industry-loads/prepare'),readiness.getByRole('button',{name:'确认',exact:true}).click()])
 }
 await prepareEmployee('审计员','一键准备')
 const reader=(await roles.list(owner,{})).find(role=>role.name==='审计员')!
 assert.equal(reader.state,'active');assert.deepEqual(reader.scopes,['audit']);assert.equal(reader.knowledge.length,1)
 await prepareEmployee('日志操作员','仍要先创建暂停的员工')
 const operator=(await roles.list(owner,{})).find(role=>role.name==='日志操作员')!
 assert.equal(operator.state,'paused');assert.deepEqual(operator.scopes,['audit'])
 await assert.rejects(lifecycle.change(owner,{roleId:operator.id,expectedVersion:operator.version,action:'resume',reason:'验收缺失授权'}),{code:'teloa/dependency-unavailable'})
 assert.equal((await pool.query('select 1 from teloa_application_credentials where owner_id=$1',[owner])).rowCount,0)
 const tasks=new TaskService(pool,identity),task=await tasks.create(owner,{requestId:randomUUID(),fields:{title:'核对日志',goal:'使用审计员的团队资料',scope:'audit'},assignee:{roleId:reader.id,expectedVersion:reader.version}})
 const id=randomUUID(),sessionId=randomUUID(),inspect=async()=>({id,sessionId,ownerId:owner,status:'ready'})
 await new ObjectConversationService(pool,inspect,identity.now).change(owner,{requestId:randomUUID(),kind:'task',objectId:task.id,expectedObjectVersion:task.version,sessionId,expectedLinkVersion:0,action:'link'})
 const runs=new TaskRunService(pool,identity,inspect)
 const run=await runs.prepare(owner,{requestId:randomUUID(),taskId:task.id,expectedTaskVersion:task.version,roleId:reader.id,expectedRoleVersion:reader.version,sessionId,expectedLinkVersion:1},
  undefined,(target,employee,db)=>resources.executionKnowledgeInTransaction(db,{ownerId:owner,kind:'agent',scopeIds:['audit']},['audit'],employee.knowledge,undefined,target.fixedKnowledgeRead))
 const claimed=await runs.claim(owner,{runId:run.id})
 assert.equal(claimed.dispatch,true);assert.equal(claimed.target?.scope,'audit');assert.equal(claimed.run.roleId,reader.id)
 assert.equal(run.knowledge[0]?.text,'核对身份和时间戳。')
 assert.equal(await page.evaluate(()=>document.documentElement.scrollWidth<=innerWidth),true)
 assert.deepEqual(errors,[])
})
