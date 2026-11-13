import test from 'node:test'
import assert from 'node:assert/strict'
import {mkdtemp,readFile,writeFile,rm} from 'node:fs/promises'
import {fileURLToPath} from 'node:url'
import {join} from 'node:path'
import {createHash,randomUUID} from 'node:crypto'
import {build} from 'vite'
import {PostgreSqlContainer} from '@testcontainers/postgresql'
import {Pool} from './postgres-test-lifecycle.ts'
import {useLocalContainerRuntime} from './testcontainers-env.ts'
import {MarketContentStore} from '../src/market/content-store.ts'
import {MarketLibraryService} from '../src/market/library.ts'
import {initializeTeloaDatabase} from '../src/work/initialize-database.ts'
import {BusinessSpaceService} from '../src/work/business-spaces.ts'
import {BusinessScopeService} from '../src/work/business-scopes.ts'
import {BusinessConfigurationDraftService} from '../src/work/business-configuration-drafts.ts'
import {BusinessConfigurationStore} from '../src/work/business-configuration-store.ts'
import {BusinessConfigurationService} from '../src/work/business-configuration.ts'
import {BusinessConfigurationPageService} from '../src/work/business-configuration-page.ts'
import {BusinessConfigurationPreviewService} from '../src/work/business-configuration-preview.ts'
import {BusinessDefinitionSourceReader} from '../src/work/business-definition-source.ts'
import {BusinessRecordService} from '../src/work/business-records.ts'
import {BusinessSnapshotReferenceService} from '../src/work/business-snapshot-references.ts'
import {BusinessRuntimeService} from '../src/work/business-runtime.ts'
import {BusinessSyncService} from '../src/work/business-sync.ts'
import {businessDataPortSyncSource} from '../src/work/business-sync-sources.ts'
import {BusinessWarehouseService} from '../src/work/business-warehouse.ts'
import {TeamConfigurationRevisionService} from '../src/work/team-configuration-revisions.ts'
import {TeamConfigurationRestoreService} from '../src/work/team-configuration-restore.ts'
import {TeamBusinessConfigurationRestore} from '../src/work/team-configuration-business.ts'
import {TeamKnowledgeConfigurationRestore} from '../src/work/team-configuration-knowledge-restore.ts'
import {TeamPackageRestorationPlanner} from '../src/work/team-configuration-package-restore.ts'
import {createMarketLibraryHandler} from '../../harness-dsh/src/market-library.ts'
import {createBusinessBuilderHandler} from '../../harness-dsh/src/business-builder.ts'
import {createTeamConfigurationHandler} from '../../harness-dsh/src/team-configuration.ts'
import {createTeamConfigurationRestoreHandler} from '../../harness-dsh/src/team-configuration-restore.ts'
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
import {EmployeeKnowledgeService,resolveRuntimeEmployeeKnowledge} from '../src/capabilities/employee-knowledge.ts'
import {MarkdownKnowledgeService} from '../src/capabilities/markdown-knowledge.ts'
import {KnowledgeAdoptionService} from '../src/work/knowledge-adoptions.ts'
import {RoleService} from '../src/work/roles.ts'
import {testRoleResponsibility} from './role-test-fixture.ts'
import {RoleLifecycleService} from '../src/work/role-lifecycle.ts'
import {TaskService} from '../src/work/tasks.ts'
import {TaskTransitions} from '../src/work/task-transitions.ts'
import {ObjectConversationService} from '../src/work/object-conversations.ts'
import {TaskRunService} from '../src/work/task-runs.ts'
import {IndustryPlanSource} from '../src/work/industry-plan-source.ts'
import {IndustryWorkSource} from '../src/work/industry-work-source.ts'
import {applicationReadinessForLoad} from '../src/work/role-application-readiness.ts'
import {createIndustryKnowledgeHandler} from '../../harness-dsh/src/industry-knowledge.ts'
import {createIndustryRolesHandler} from '../../harness-dsh/src/industry-roles.ts'
import {createIndustryPrepareHandler} from '../../harness-dsh/src/industry-prepare.ts'
import {IndustryTaskService} from '../src/work/industry-tasks.ts'
import {IndustryPlanService} from '../src/work/industry-plans.ts'
import {IndustryDataSourceService,activeSourceIds} from '../src/work/industry-data-sources.ts'
import {IndustryDataSourceSource} from '../src/work/industry-data-source-source.ts'
import {createIndustryDataSourceReadiness,type ReadyDataSourcePort} from '../../harness-dsh/src/industry-data-source-readiness.ts'
import {PlanService} from '../src/work/plans.ts'
import {PlanOccurrenceService} from '../src/work/plan-occurrences.ts'
import {resolveIndustryRunSkillBindings} from '../src/work/industry-skill-bindings.ts'
import {SkillInstallSource} from '../src/market/skill-install-source.ts'
import {SkillInstallationService} from '../src/market/skill-installations.ts'
import {SkillAdoptionService} from '../src/market/skill-adoptions.ts'
import {verifySkillAdoptionTarget} from '../../harness-dsh/src/skill-adoptions.ts'
import {ManagedSkillFiles} from '../../harness-dsh/src/managed-skill-files.ts'
import {createIndustryLoadsHandler} from '../../harness-dsh/src/industry-loads.ts'
import {createIndustryTasksHandler} from '../../harness-dsh/src/industry-tasks.ts'
import {createIndustryPlansHandler} from '../../harness-dsh/src/industry-plans.ts'
import {createIndustryDataSourceHandler} from '../../harness-dsh/src/industry-data-sources.ts'
import {ownerAuthority} from './role-work-test-fixture.ts'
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

test('市场安装后批量采用员工模板，恢复原请求并按目标业务准备和领取工作，换版及回退沿用原员工',{timeout:120000},async t=>{
 useLocalContainerRuntime()
 const root=fileURLToPath(new URL('../../../',import.meta.url)),client=fileURLToPath(new URL('../../client/ui-workbench/src/client/',import.meta.url))
 const temp=await mkdtemp(join(root,'.runtime-market-employees-'));t.after(()=>rm(temp,{recursive:true,force:true}))
 const container=await new PostgreSqlContainer('postgres@sha256:18cfe3ef5e6815560c98237d6216d1e5119702fb0f3894c8785dd58b8bbe5d73').start()
 const pool=new Pool({connectionString:container.getConnectionUri()});t.after(async()=>{await pool.end();await container.stop()})
 await initializeTeloaDatabase(pool)
 const owner=randomUUID(),actor={ownerId:owner,kind:'human' as const},identity={id:randomUUID,now:()=>new Date().toISOString()}
 const market=new MarketContentStore(pool,identity),library=new MarketLibraryService(pool,market,identity,listMarketLibraryAdoptions)
 const loads:IndustryLoadService=new IndustryLoadService(pool,identity,createIndustryLoadSource(market),undefined,{
  applyTemplateInTransaction:(db,actor,input,outer)=>employees.applyTemplateInTransaction(db,actor,input,outer),
  applyEmployeeTemplateInTransaction:(db,actor,change,outer)=>employees.applyEmployeeTemplateInTransaction(db,actor,change,lifecycle,outer),
 }),handler=createMarketLibraryHandler(owner,async()=>library,async()=>loads)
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
 let rejectRestoreWrite=false
 const roles=new RoleService(pool,identity,undefined,undefined,async(_role,db)=>{
  if(!rejectRestoreWrite)return
  assert.ok((await db!.query("select 1 from teloa_employee_knowledge_import_transitions where owner_id=$1 and state='cancelled'",[owner])).rowCount)
  throw new WorkError('teloa/forbidden','恢复确认已撤回')
 }),reference=new IndustryReferenceCatalog(pool,market,loads),resources=new ResourceService(pool,reference,identity)
 const knowledge=new IndustryKnowledgeService(pool,identity,loads,reference,resources)
 const employees:IndustryRoleService=new IndustryRoleService(pool,identity,loads,new IndustryRoleSource(market,loads),knowledge,roles)
 const lifecycle=new RoleLifecycleService(pool,identity,undefined,undefined,undefined,undefined,{
  verify:async(db,ownerId,role,ids)=>{for(const id of ids)await resources.readFixedInTransaction(db,{ownerId,kind:'human',scopeIds:role.scopes},id)},
 })
 const team={ownerId:owner,scopeIds:['audit','soc']},history=new TeamConfigurationRevisionService(pool),seal={assertCurrent(){}}
 const knowledgeAdoptions=new KnowledgeAdoptionService(pool,resources,identity)
 const employeeKnowledge=new EmployeeKnowledgeService(pool,new MarkdownKnowledgeService(pool,temp,'default',identity),resources,identity)
 const restore=new TeamConfigurationRestoreService(pool,identity,roles,lifecycle,{authorize:async()=>seal},undefined,undefined,
  new TeamKnowledgeConfigurationRestore(employeeKnowledge,identity),knowledgeAdoptions,undefined,undefined,new TeamPackageRestorationPlanner(loads,market,undefined,knowledgeAdoptions))
 const revisionsRpc=createTeamConfigurationHandler(owner,async()=>team.scopeIds,async()=>history)
 const restoreRpc=createTeamConfigurationRestoreHandler(owner,async()=>team.scopeIds,async()=>restore)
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
import {TeamConfigurationHistory} from '${client}TeamConfigurationHistory.tsx';import {createTeamConfigurationApi} from '${client}team-configuration-api.ts';
import {createTeamConfigurationRestoreApi} from '${client}team-configuration-restore-api.ts';
import {createMarketLibraryApi} from '${client}market-library-api.ts';import {I18nProvider} from '${client}i18n/provider.tsx';import {translateMessage} from '${client}i18n/messages.ts';
const call=async(endpoint,payload)=>{const result=await(await fetch('/rpc',{method:'POST',body:JSON.stringify({endpoint,payload})})).json();if(!result.ok)throw Object.assign(Error(result.message),{code:result.code,details:result.details,rejected:true});return result.value};
const journal=key=>({read:()=>localStorage.getItem(key),write:value=>localStorage.setItem(key,value),clear:()=>localStorage.removeItem(key)});
const api=createMarketLibraryApi(call,undefined,undefined,undefined,journal('employees'),journal('mixed')),loads=createIndustryLoadApi(call),port={read:loads.readiness,prepare:loads.prepare};
const owner=${JSON.stringify(owner)},revisions=createTeamConfigurationApi(call,owner),restoration=createTeamConfigurationRestoreApi(call,owner,journal('restoration'));
const spaces=${JSON.stringify(spaces)},target=${JSON.stringify({contentId:content.id,contentHash:content.hash})};
const snapshot={locale:'zh-CN',dshLocale:'zh',revision:1},runtime={t:(key,params)=>translateMessage('zh-CN',key,params),subscribe:()=>()=>{},getSnapshot:()=>snapshot};
function App(){const [directory,showDirectory]=React.useState(''),[query,setQuery]=React.useState(''),[load,setLoad]=React.useState(),[showHistory,setShowHistory]=React.useState(false);
 const openLoad=async loadId=>setLoad(await loads.get(loadId));
 return <I18nProvider runtime={runtime}><BusinessScopeProvider labels={spaces}><MarketLibraryProvider api={api}>
 <button onClick={()=>{showDirectory('employees');setShowHistory(false);setLoad(undefined)}}>员工模板目录</button>
 <button onClick={()=>{showDirectory('all');setShowHistory(false);setLoad(undefined)}}>全部模块目录</button>
 <button onClick={()=>{setShowHistory(true);setLoad(undefined)}}>配置历史</button>
 {showHistory?<TeamConfigurationHistory scope="audit" api={revisions} restoreApi={restoration}/>:directory?<MarketModuleDirectory key={directory} type={directory} items={[]} query={query} onQueryChange={setQuery} open={()=>{}} teamScopes={spaces} manageTeam={openLoad}/>:<MarketLibraryInstall {...target}/>}
 {load&&<IndustryReadinessPanel key={load.id} loadId={load.id} port={port} relations={load.relations} onOpen={()=>{}}/>}
 </MarketLibraryProvider></BusinessScopeProvider></I18nProvider>}
createRoot(document.getElementById('root')).render(<App/>);`)
 const built=await build({configFile:false,root,logLevel:'silent',define:{'process.env.NODE_ENV':'"development"'},build:{write:false,minify:false,rollupOptions:{external:(id:string)=>id.startsWith('node:'),treeshake:{moduleSideEffects:false}},lib:{entry:join(temp,'fixture.tsx'),name:'MarketEmployeesFixture',formats:['iife']}}})
 const chunks=(Array.isArray(built)?built:[built]).flatMap(bundle=>'output'in bundle?bundle.output:[])
 const script=chunks.flatMap(file=>file.type==='chunk'?[file.code]:[]).join('\n'),styles=chunks.flatMap(file=>file.type==='asset'&&file.fileName.endsWith('.css')?[file.source]:[]).join('\n')
 const browser=await loadPlaywright().chromium.launch(launchOptions());t.after(()=>browser.close())
 const page=await browser.newPage({viewport:{width:390,height:900}});page.setDefaultTimeout(10000)
 const requests:unknown[]=[],mixedRequests:unknown[]=[],restoreRequests:unknown[]=[],restoreErrors:string[]=[],libraryReads:number[]=[],errors:string[]=[];let drop=true,dropRestore=false,displaceMixedReply=true
 page.on('pageerror',(error:Error)=>errors.push(error.message))
 await page.route('**/*',async(route:any)=>{
  const {pathname}=new URL(route.request().url())
  if(pathname==='/')return route.fulfill({contentType:'text/html; charset=utf-8',body:'<!doctype html><meta charset="utf-8"><style>:root{font-size:20px}body{margin:12px}'+styles+'</style><div id="root"></div><script src="/fixture.js"></script>'})
  if(pathname==='/fixture.js')return route.fulfill({contentType:'text/javascript',body:script})
  if(pathname!=='/rpc')return route.abort()
  const {endpoint,payload}=route.request().postDataJSON()
  if(endpoint==='market-library/list')libraryReads.push(payload.limit)
  try{
   if(endpoint==='market-library/adopt-team-resources'){
    mixedRequests.push(payload)
    let current=true
    const mixedHandler=createMarketLibraryHandler(owner,async()=>library,async()=>({
     previewMarketTeamResources:loads.previewMarketTeamResources.bind(loads),
     async adoptInstalledTeamResources(...args:Parameters<typeof loads.adoptInstalledTeamResources>){
      const receipt=await loads.adoptInstalledTeamResources(...args)
      if(displaceMixedReply){displaceMixedReply=false;current=false}
      return receipt
     },
    }))
    const value=await mixedHandler(endpoint,payload,()=>{if(!current)throw new WorkError('teloa/forbidden','本人连接已变化')})
    return route.fulfill({json:{ok:true,value}})
   }
   const value=endpoint.startsWith('team-configuration/restore/')?await restoreRpc(endpoint,payload,seal):endpoint.startsWith('team-configuration/')?await revisionsRpc(endpoint,payload):
    endpoint==='industry-loads/get'?await loads.get(owner,payload):endpoint.startsWith('industry-loads/')?await prepare(endpoint,payload):await handler(endpoint,payload)
   if(endpoint==='market-library/adopt-employees'){requests.push(payload);if(drop){drop=false;return route.abort()}}
   if(endpoint==='team-configuration/restore/confirm'){restoreRequests.push(payload);if(dropRestore){dropRestore=false;return route.abort()}}
   return route.fulfill({json:{ok:true,value}})
  }catch(error){
   if(endpoint==='team-configuration/restore/confirm')restoreErrors.push(JSON.stringify({code:(error as WorkError).code,message:(error as Error).message}))
   return route.fulfill({json:{ok:false,code:(error as WorkError).code,message:(error as Error).message,details:(error as WorkError).details}})
  }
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
 await assert.rejects(loads.adoptInstalledTeamResources(owner,{...command,scope:'author-scope'},()=>{},true),{code:'teloa/forbidden'})
 let checks=0
 await assert.rejects(loads.adoptInstalledTeamResources(owner,command,()=>{
  if(++checks===4)throw new WorkError('teloa/forbidden','当前本人已变化')
 },true),{code:'teloa/forbidden'})
 assert.deepEqual((await loads.list(owner,{})).items,[])
 assert.equal((await pool.query('select count(*)::int n from teloa_market_contents where owner_id=$1',[owner])).rows[0].n,1)
 assert.equal((await pool.query('select 1 from teloa_market_team_adoption_requests where owner_id=$1',[owner])).rowCount,0)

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
 const repeat=await loads.adoptInstalledTeamResources(owner,command,()=>{},true)
 assert.deepEqual(repeat.items.map(item=>item.loadId).sort(),adopted.map(load=>load.id).sort())
 const revisions=(await pool.query(`select snapshot from teloa_team_configuration_revisions
  where owner_id=$1 and scope='audit' and change->>'kind'='package-load'`,[owner])).rows
 assert.equal(revisions.length,1)
 assert.deepEqual(revisions[0]!.snapshot.packages.map((item:{loadId:string})=>item.loadId).sort(),adopted.map(load=>load.id).sort())
 const other=await loads.adoptInstalledTeamResources(owner,{...command,requestId:randomUUID(),scope:'soc',entryIds:[installed.find(entry=>entry.title==='审计员')!.id]},()=>{},true)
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
 const revision=async(scope='audit')=>(await history.current(team,{scope})).revision!
 const beforeSwitch=await revision(),otherBefore=await revision('soc')
 const tasks=new TaskService(pool,identity),inspect=async(_owner:string,sessionId:string)=>({id:sessionId,sessionId,ownerId:owner,status:'ready'})
 const conversations=new ObjectConversationService(pool,inspect,identity.now),runs=new TaskRunService(pool,identity,inspect)
 const prepareWork=async(employee:typeof reader,title:string)=>{
  const task=await tasks.create(owner,{requestId:randomUUID(),fields:{title,goal:'使用审计员的团队资料',scope:'audit'},assignee:{roleId:employee.id,expectedVersion:employee.version}})
  const sessionId=randomUUID()
  await conversations.change(owner,{requestId:randomUUID(),kind:'task',objectId:task.id,expectedObjectVersion:task.version,sessionId,expectedLinkVersion:0,action:'link'})
  const run=await runs.prepare(owner,{requestId:randomUUID(),taskId:task.id,expectedTaskVersion:task.version,roleId:employee.id,expectedRoleVersion:employee.version,sessionId,expectedLinkVersion:1},
   undefined,(target,role,db)=>resources.executionKnowledgeInTransaction(db,{ownerId:owner,kind:'agent',scopeIds:['audit']},['audit'],role.knowledge,undefined,target.fixedKnowledgeRead),undefined,async()=>employee.runtimeConfig?.agentPresetId??'security-analyst')
  return {task,run,sessionId}
 }
 const {task,run,sessionId}=await prepareWork(reader,'核对日志')
 const claimed=await runs.claim(owner,{runId:run.id})
 assert.equal(claimed.dispatch,true);assert.equal(claimed.target?.scope,'audit');assert.equal(claimed.run.roleId,reader.id)
 assert.equal(run.knowledge[0]?.text,'核对身份和时间戳。')
 const withApplication={...manifest,version:'2.1.0',
  resources:manifest.resources.map(resource=>resource.id==='reader'?{...resource,version:'1.1.0'}:resource),
  relations:[...manifest.relations,{kind:'role-connection',from:'reader',to:'app'}]}
 const expanded=(await market.import(actor,{kind:'industry-template',requestId:randomUUID(),source:{kind:'upload',name:'新增应用依赖'},manifestPath:'teloa.json',
  files:[file('teloa.json',withApplication),...content.files.filter(entry=>entry.path!=='teloa.json').map(({path,bytes})=>({path,bytes}))],references:[]})).content
 const dependencyVersion=(await library.install(owner,{requestId:randomUUID(),contentId:expanded.id,contentHash:expanded.hash,resourceIds:['reader']})).resources[0]!.entry
 const dependencySelection={scope:'audit',entryIds:[dependencyVersion.id]}
 const dependencyPreview=await loads.previewMarketTeamResources(owner,dependencySelection,()=>{},true)
 assert.deepEqual(dependencyPreview.items[0]?.employeeChange?.fields,[])
 assert.equal(dependencyPreview.items[0]?.employeeChange?.mayPause,true)
 await assert.rejects(loads.adoptInstalledTeamResources(owner,{...dependencySelection,requestId:randomUUID(),previewHash:dependencyPreview.previewHash},()=>{},true),
  {code:'teloa/conflict',details:{reason:'role-work-outstanding'}})
 assert.deepEqual(await revision(),beforeSwitch)
 assert.equal((await roles.get(owner,reader.id))?.state,'active')
 const activeAdmission=await runs.executionAdmission(owner,run.id)
 activeAdmission.assertCurrent()
 await runs.record(owner,{runId:run.id,sessionId,nativeRequestId:run.nativeRequestId,evidence:{state:'ended',turn:0,messageSeq:1,endSeq:2,reason:'completed'}})
 const editReader=async(duty:string)=>{
  const {id,version,name,ownerId,state,createdAt,updatedAt,...fields}=(await roles.get(owner,reader.id))!
  return roles.edit(owner,{roleId:id,expectedVersion:version,expectedProfile:{name},fields:{...fields,name:'本地审计员',duty}})
 }
 await editReader('本人调整后的核对职责')
 const nextVersion='2.0.0',nextMembers=members.map(member=>({...member,id:member.id==='operator'?'log-operator':member.id,version:nextVersion}))
 const nextManifest={...manifest,version:'3.0.0',resources:manifest.resources.map(item=>item.id==='guide'?{...item,version:nextVersion}:
  nextMembers.find(member=>member.identity.name===item.identity.name)??item),
  relations:manifest.relations.map(link=>link.from==='operator'?{...link,from:'log-operator'}:link)}
 const {content:next}=await market.import(actor,{kind:'industry-template',requestId:randomUUID(),source:{kind:'upload',name:'新版员工模板包'},manifestPath:'teloa.json',files:[
  file('teloa.json',nextManifest),
  file('guide.md','核对事件字段和主体。'),
  ...content.files.filter(file=>!['teloa.json','guide.md'].includes(file.path)&&!members.some(member=>member.source.path===file.path)).map(({path,bytes})=>({path,bytes})),
  ...nextMembers.map(member=>file(member.source.path,{format:'teloa.role/v1',kind:'employee',name:member.title,duty:'发行版新增日志复核',dataScope:'仅经核对的日志',
   executionScope:'核对日志',runtimeConfig:{agentPresetId:'security-analyst'}})),
 ]})
 const v2=(await library.install(owner,{requestId:randomUUID(),contentId:next.id,contentHash:next.hash,resourceIds:nextMembers.map(member=>member.id)})).resources.map(item=>item.entry)
 const selection={scope:'audit',entryIds:v2.map(entry=>entry.id)}
 const stale=await loads.previewMarketTeamResources(owner,selection,()=>{},true)
 const readerEntry=v2.find(entry=>entry.title==='审计员')!
 assert.equal(stale.items.find(item=>item.entryId===readerEntry.id)?.employeeChange?.roleId,reader.id)
 await editReader('预览后更新的本地职责')
 await assert.rejects(loads.adoptInstalledTeamResources(owner,{...selection,requestId:randomUUID(),previewHash:stale.previewHash,
  employeeChoices:[{entryId:readerEntry.id,choice:'keep-local'}]},()=>{},true),{code:'teloa/version-conflict'})
 const blocked=await loads.previewMarketTeamResources(owner,selection,()=>{},true)
 await assert.rejects(loads.adoptInstalledTeamResources(owner,{...selection,requestId:randomUUID(),previewHash:blocked.previewHash,
  employeeChoices:[{entryId:readerEntry.id,choice:'keep-local'}]},()=>{},true),{code:'teloa/conflict',details:{reason:'role-work-outstanding'}})
 assert.ok((await loads.list(owner,{},'audit')).items.every(item=>item.templateVersion==='1.0.0'))
 const outstanding=(await tasks.list(owner,{})).find(item=>item.id===task.id)!
 await new TaskTransitions(pool,identity).change(owner,{taskId:task.id,requestId:randomUUID(),expectedVersion:outstanding.version,action:'cancel'})
 const chooseVersion=async(version:string)=>{
  await page.reload()
  const panel=await openSelection()
  await panel.getByLabel('目标业务').selectOption('audit')
  for(const member of members)await panel.getByRole('checkbox',{name:member.title+' · '+version,exact:true}).check()
  await panel.getByRole('button',{name:'采用所选模板'}).click()
  await panel.getByRole('region',{name:'版本切换预览'}).waitFor()
  return panel
 }
 const newer=await chooseVersion(nextVersion)
 await newer.getByText('预览后更新的本地职责',{exact:true}).waitFor()
 await newer.getByText('仅经核对的日志',{exact:true}).first().waitFor()
 assert.equal(await newer.getByRole('button',{name:'确认切换版本'}).isDisabled(),true)
 await newer.getByLabel('冲突字段处理').selectOption('keep-local')
 drop=true
 await newer.getByRole('button',{name:'确认切换版本'}).click()
 await newer.getByText(/采用结果待核对/).waitFor()
 await page.reload()
 const checked=await openSelection()
 const [resolved]=await Promise.all([page.waitForResponse((response:any)=>response.request().postDataJSON()?.endpoint==='market-library/adopt-employees'),checked.getByRole('button',{name:'核对原请求'}).click()])
 const recoveredResult=await resolved.json()
 assert.equal(recoveredResult.ok,true,JSON.stringify(recoveredResult))
 await checked.getByText('审计团队 · 2 项员工模板已采用。',{exact:true}).waitFor()
 assert.deepEqual(requests.at(-1),requests.at(-2))
 const changed=(await roles.get(owner,reader.id))!
 assert.deepEqual([changed.name,changed.duty,changed.dataScope,changed.state],['本地审计员','预览后更新的本地职责','仅经核对的日志','paused'])
 assert.deepEqual(changed.knowledge,reader.knowledge)
 const upgraded=(await loads.list(owner,{},'audit')).items
 assert.equal(upgraded.length,2);assert.ok(upgraded.every(item=>item.templateVersion===nextVersion))
 assert.equal(upgraded.find(load=>load.templateTitle==='日志操作员')!.items.find(item=>item.kind==='role')!.carriedFrom,adopted.find(load=>load.templateTitle==='日志操作员')!.items.find(item=>item.kind==='role')!.instanceId)
 assert.equal((await loads.get(owner,{loadId:other.items[0]!.loadId})).status,'active')
 const readGuide=async()=>{
  const role=(await roles.get(owner,reader.id))!
  const db=await pool.connect()
  try{
   const {ids,fixedKnowledgeRead}=await resolveRuntimeEmployeeKnowledge(db,owner,role)
   return (await resources.executionKnowledgeInTransaction(db,{ownerId:owner,kind:'agent',scopeIds:['audit']},['audit'],ids,undefined,fixedKnowledgeRead)).map(item=>item.text)
  }
  finally{db.release()}
 }
 const importGuide=async(load:typeof readerLoad)=>{
  const result=await knowledge.instantiate(owner,{requestId:randomUUID(),loadId:load.id,itemInstanceId:load.items.find(item=>item.localId==='guide')!.instanceId})
  assert.equal(result.state,'active');assert.ok(result.resource)
  return readGuide()
 }
 assert.deepEqual(await importGuide(upgraded.find(load=>load.templateTitle==='审计员')!),['核对事件字段和主体。'])
 const afterSwitch=await revision()

 const older=await chooseVersion('1.0.0')
 await older.getByLabel('冲突字段处理').selectOption('use-template')
 await older.getByRole('button',{name:'确认切换版本'}).click()
 await older.getByText('审计团队 · 2 项员工模板已采用。',{exact:true}).waitFor()
 const restored=(await roles.get(owner,reader.id))!
 assert.deepEqual([restored.name,restored.duty,restored.dataScope],['本地审计员','核对日志','已授权资料'])
 assert.equal((await roles.list(owner,{})).length,2)
 assert.deepEqual((await roles.get(owner,operator.id))?.id,operator.id)
 assert.equal((await tasks.list(owner,{})).find(item=>item.id===task.id)?.assigneeRoleId,reader.id)
 assert.deepEqual(await importGuide((await loads.list(owner,{},'audit')).items.find(load=>load.templateTitle==='审计员')!),['核对身份和时间戳。'])
 const switched=(await pool.query("select count(*)::int n from teloa_team_configuration_revisions where owner_id=$1 and scope='audit' and change->>'kind'='package-upgrade'",[owner])).rows[0]
 assert.equal(switched.n,2)
 for(const [target,text,version,duty] of [[afterSwitch,'核对事件字段和主体。','2.0.0','预览后更新的本地职责'],[beforeSwitch,'核对身份和时间戳。','1.0.0','核对日志']] as const){
  const preview=await restore.preview(team,{scope:'audit',version:target.version})
  assert.deepEqual(preview.blockers,[])
  const receipt=await restore.confirm(team,{scope:'audit',version:target.version,requestId:randomUUID(),previewHash:preview.previewHash})
  assert.equal(receipt.target.hash,target.hash)
  assert.ok((await loads.list(owner,{},'audit')).items.every(item=>item.templateVersion===version))
  assert.deepEqual(await readGuide(),[text]);assert.equal((await roles.get(owner,reader.id))?.duty,duty)
  assert.deepEqual(await revision('soc'),otherBefore)
 }
 const otherLoad=await loads.get(owner,{loadId:other.items[0]!.loadId})
 const otherGuide=await knowledge.instantiate(owner,{requestId:randomUUID(),loadId:otherLoad.id,itemInstanceId:otherLoad.items.find(item=>item.kind==='knowledge')!.instanceId})
 assert.equal(otherGuide.state,'active')
 const otherEmployee=(await employees.instantiate(owner,{requestId:randomUUID(),loadId:otherLoad.id,itemInstanceId:other.items[0]!.itemInstanceId})).role!
 const otherSelection={scope:'soc',entryIds:[readerEntry.id]},otherPreview=await loads.previewMarketTeamResources(owner,otherSelection,()=>{},true)
 const otherUpgrade=await loads.adoptInstalledTeamResources(owner,{...otherSelection,requestId:randomUUID(),previewHash:otherPreview.previewHash},()=>{},true)
 const otherRevision=await revision('soc')
 const staged=await loads.previewMarketTeamResources(owner,selection,()=>{},true)
 const stagedReceipt=await loads.adoptInstalledTeamResources(owner,{...selection,requestId:randomUUID(),previewHash:staged.previewHash},()=>{},true)
 const stagedLoad=stagedReceipt.items.find(item=>item.entryId===readerEntry.id)!.loadId
 const importState=async(roleId=reader.id,loadId=stagedLoad)=>String((await pool.query('select state from teloa_employee_knowledge_import_transitions where owner_id=$1 and role_id=$2 and load_id=$3',[owner,roleId,loadId])).rows[0]?.state)
 assert.equal(await importState(),'pending')
 assert.equal(await importState(otherEmployee.id,otherUpgrade.items[0]!.loadId),'pending')
 await assert.rejects(editReader('普通修改仍须等待接入'),(error:unknown)=>error instanceof WorkError&&error.details?.reason==='employee-knowledge-import-pending')
 const pendingRevision=await revision(),recovery=await restore.preview(team,{scope:'audit',version:beforeSwitch.version})
 assert.deepEqual(recovery.blockers,[]);assert.equal(recovery.packageLayout?.cancelledKnowledgeImports,1)
 rejectRestoreWrite=true
 try{await assert.rejects(restore.confirm(team,{scope:'audit',version:beforeSwitch.version,requestId:randomUUID(),previewHash:recovery.previewHash}),{code:'teloa/forbidden',message:'恢复确认已撤回'})}
 finally{rejectRestoreWrite=false}
 assert.equal(await importState(),'pending');assert.deepEqual(await revision(),pendingRevision)
 const openHistory=async(version=beforeSwitch.version)=>{
  await page.getByRole('button',{name:'配置历史',exact:true}).click()
  const panel=page.getByRole('region',{name:'团队配置历史',exact:true})
  await panel.getByRole('button',{name:'比较修订 '+version,exact:true}).click()
  return panel
 }
 const historyPanel=await openHistory()
 await historyPanel.getByRole('button',{name:'核对恢复条件',exact:true}).click()
 await historyPanel.getByText('恢复时将取消 1 项尚未完成的资料接入。',{exact:true}).waitFor()
 assert.equal(await importState(),'pending')
 await historyPanel.getByRole('checkbox',{name:/我确认恢复上述配置/}).check()
 dropRestore=true
 await historyPanel.getByRole('button',{name:'确认恢复配置',exact:true}).click()
 await historyPanel.locator('button:not(:disabled)').filter({hasText:'核对原恢复请求'}).waitFor()
 assert.equal(restoreRequests.length,1,restoreErrors.join('\n'))
 const recoveredVersion=(await revision()).version
 await page.reload()
 const reopenedHistory=await openHistory()
 const [replayResponse]=await Promise.all([page.waitForResponse((response:any)=>response.request().postDataJSON()?.endpoint==='team-configuration/restore/confirm'),
  reopenedHistory.getByRole('button',{name:'核对原恢复请求',exact:true}).click()])
 const replayed=await replayResponse.json();assert.equal(replayed.ok,true,JSON.stringify(replayed))
 await reopenedHistory.getByText(new RegExp('保存为修订 '+recoveredVersion+'。')).waitFor()
 assert.equal(restoreRequests.length,2);assert.deepEqual(restoreRequests[0],restoreRequests[1]);assert.equal((await revision()).version,recoveredVersion)
 assert.equal(await importState(),'cancelled')
 const superseded=await loads.get(owner,{loadId:stagedLoad})
 assert.equal(superseded.status,'superseded')
 await assert.rejects(knowledge.instantiate(owner,{requestId:randomUUID(),loadId:stagedLoad,itemInstanceId:superseded.items.find(item=>item.kind==='knowledge')!.instanceId}),{code:'teloa/conflict'})
 assert.deepEqual(await readGuide(),['核对身份和时间戳。'])
 assert.equal(await importState(otherEmployee.id,otherUpgrade.items[0]!.loadId),'pending')
 assert.deepEqual(await revision('soc'),otherRevision)
 const paused=(await roles.get(owner,reader.id))!
 assert.equal(paused.state,'paused')
 const {role:enabled}=await lifecycle.change(owner,{roleId:paused.id,expectedVersion:paused.version,action:'resume',reason:'核对恢复后的资料'})
 const {run:afterRecovery}=await prepareWork(enabled,'使用恢复后的版本核对日志')
 assert.equal((await runs.claim(owner,{runId:afterRecovery.id})).dispatch,true)
 assert.equal(afterRecovery.roleId,reader.id);assert.equal(afterRecovery.knowledge[0]?.text,'核对身份和时间戳。')

 const withoutNewEmployee=await revision(),newEmployee=await roles.create(owner,{requestId:randomUUID(),fields:{
  name:'补录审计员',kind:'employee',scopes:['audit'],duty:'核对规则',dataScope:'当前业务',executionScope:'只读',
  skills:[],knowledge:[reader.knowledge[0]!],responsibility:testRoleResponsibility,
 }},{state:'paused'}),withNewEmployee=await revision()
 const restoreEmployee=async(version:number,previewText:RegExp,resultText:RegExp)=>{
  await page.reload()
  const history=await openHistory(version)
  await history.getByRole('button',{name:'核对恢复条件',exact:true}).click()
  await history.getByText(previewText).waitFor()
  await history.getByRole('checkbox',{name:'我确认恢复上述配置及员工采用变更。',exact:true}).check()
  await history.getByRole('button',{name:'确认恢复配置',exact:true}).click()
  await history.getByText(resultText).waitFor()
 }
 await restoreEmployee(withoutNewEmployee.version,/退出当前业务配置并停止接单.*补录审计员/,/已解除员工采用.*补录审计员/)
 assert.equal((await roles.get(owner,newEmployee.id))?.state,'retired')
 await restoreEmployee(withNewEmployee.version,/恢复以下员工的原身份和配置.*补录审计员/,/已恢复原员工.*补录审计员/)
 const returned=(await roles.get(owner,newEmployee.id))!
 assert.equal(returned.state,'paused');assert.equal(returned.id,newEmployee.id)
 const ready=await lifecycle.change(owner,{roleId:returned.id,expectedVersion:returned.version,action:'resume',reason:'核对补录审计员的资料'})
 const work=await prepareWork(ready.role,'恢复原身份后读取固定知识')
 assert.equal((await runs.claim(owner,{runId:work.run.id})).dispatch,true)
 assert.equal(work.run.roleId,newEmployee.id);assert.equal(work.run.knowledge[0]?.text,'核对身份和时间戳。')
 const installedWork=(await library.install(owner,{requestId:randomUUID(),contentId:content.id,contentHash:content.hash,resourceIds:['report']})).resources[0]!.entry
 const report=deps.find(item=>item.id==='report')!
 const reportVersion=(await market.import(actor,{kind:'industry-template',requestId:randomUUID(),source:{kind:'upload',name:report.title},manifestPath:'teloa.json',files:[
  file('teloa.json',{...manifest,id:'report-releases',identity:{namespace:'example',name:'report-releases'},version:nextVersion,
   resources:[{...report,version:nextVersion}],relations:[]}),
  file('report.json',{format:'teloa.work-template/v1',id:'report',version:nextVersion,title:report.title,domain:'general',description:'核对日志和追踪号',requirements:['完成复核'],output:'调查报告',skills:[]}),
 ]})).content
 const nextWork=(await library.install(owner,{requestId:randomUUID(),contentId:reportVersion.id,contentHash:reportVersion.hash,resourceIds:['report']})).resources[0]!.entry
 const operatorEntry=installed.find(entry=>entry.title==='日志操作员')!,nextOperator=v2.find(entry=>entry.title==='日志操作员')!
 const mixed={scope:'audit',entryIds:[operatorEntry.id,installedWork.id].sort()}
 await assert.rejects(loads.previewMarketTeamResources(owner,mixed,()=>{},true),{code:'teloa/invalid-input'})
 await assert.rejects(loads.adoptInstalledTeamResources(owner,{...mixed,requestId:randomUUID()},()=>{}),{code:'teloa/conflict'})
 const openMixed=async()=>{
  await page.getByRole('button',{name:'全部模块目录'}).click()
  const directory=page.getByRole('region',{name:'全部',exact:true})
  await directory.getByRole('button',{name:'已安装',exact:true}).click()
  await directory.getByText('采用到团队',{exact:true}).click()
  return {panel:directory.getByRole('region',{name:'采用到团队'}),search:directory.getByRole('textbox',{name:'搜索模块'})}
 }
 const chooseMixed=async(version:string)=>{
  const {panel,search}=await openMixed()
  await panel.getByLabel('目标业务').selectOption('audit')
  await search.fill('日志操作员')
  await panel.getByRole('checkbox',{name:'日志操作员 · '+version,exact:true}).check()
  await search.fill(report.title)
  assert.equal(await panel.getByRole('checkbox',{name:'日志操作员 · '+version,exact:true}).isChecked(),true)
  await panel.getByRole('checkbox',{name:report.title+' · '+version,exact:true}).check()
  await panel.getByRole('button',{name:'采用所选资源'}).click()
  return panel
 }
 const beforeMixed=await revision(),rolesBeforeMixed=await roles.list(owner,{})
 await page.reload()
 const adoption=await chooseMixed('1.0.0')
 await adoption.getByRole('region',{name:'批量采用预览'}).getByText(report.title,{exact:true}).waitFor()
 assert.equal(mixedRequests.length,0)
 await adoption.getByRole('button',{name:'确认采用',exact:true}).click()
 await adoption.getByText(/采用结果待核对/).waitFor()
 await page.reload()
 const mixedRecovery=(await openMixed()).panel
 await mixedRecovery.getByRole('button',{name:'核对原请求'}).click()
 await mixedRecovery.getByText('审计团队 · 2 项资源已采用。',{exact:true}).waitFor()
 await mixedRecovery.getByRole('button',{name:'准备员工 日志操作员',exact:true}).waitFor()
 assert.equal(mixedRequests.length,2);assert.deepEqual(mixedRequests[0],mixedRequests[1])
 assert.deepEqual((mixedRequests[0] as typeof mixed).entryIds,mixed.entryIds)
 assert.deepEqual(await roles.list(owner,{}),rolesBeforeMixed)
 const adoptedMixed=await revision()
 assert.equal(adoptedMixed.version,beforeMixed.version+1)
 const currentMixedVersions=async()=>(await loads.list(owner,{},'audit')).items.filter(item=>item.templateTitle==='日志操作员'||item.standaloneResourceId==='report').map(item=>item.templateVersion)
 assert.deepEqual(await currentMixedVersions(),['1.0.0','1.0.0'])
 for(const [entry,workEntry,from,to,expectedRevision] of [[nextOperator,nextWork,'1.0.0',nextVersion,adoptedMixed.version+1],
  [operatorEntry,installedWork,nextVersion,'1.0.0',adoptedMixed.version+2]] as const){
  await page.reload()
  const panel=await chooseMixed(to)
  const preview=panel.getByRole('region',{name:'版本切换预览'})
  await preview.getByText(from+' → '+to,{exact:true}).first().waitFor()
  assert.equal(await preview.getByText(from+' → '+to,{exact:true}).count(),2)
  await panel.getByRole('button',{name:'确认切换版本'}).click()
  await panel.getByText('审计团队 · 2 项资源已采用。',{exact:true}).waitFor()
  assert.deepEqual((mixedRequests.at(-1) as typeof mixed).entryIds,[entry.id,workEntry.id].sort())
  assert.equal((await revision()).version,expectedRevision)
  assert.deepEqual(await currentMixedVersions(),[to,to])
  assert.equal((await roles.get(owner,operator.id))?.state,'paused')
 }
 assert.equal(mixedRequests.length,4)
 assert.deepEqual(await revision('soc'),otherRevision)
 assert.equal(await page.evaluate(()=>document.documentElement.scrollWidth<=innerWidth),true)
 assert.deepEqual(errors,[])
})

test('市场批量采用、切换和回退独立资源，核对连接、计划与在途任务',{timeout:120000},async t=>{
 useLocalContainerRuntime()
 const root=fileURLToPath(new URL('../../../',import.meta.url)),client=fileURLToPath(new URL('../../client/ui-workbench/src/client/',import.meta.url))
 const temp=await mkdtemp(join(root,'.runtime-market-team-resources-'));t.after(()=>rm(temp,{recursive:true,force:true}))
 const container=await new PostgreSqlContainer('postgres@sha256:18cfe3ef5e6815560c98237d6216d1e5119702fb0f3894c8785dd58b8bbe5d73').start()
 const pool=new Pool({connectionString:container.getConnectionUri()});t.after(async()=>{await pool.end();await container.stop()})
 await initializeTeloaDatabase(pool)
 let now='2030-01-02T01:00:00.000Z'
 const owner=randomUUID(),identity={id:randomUUID,now:()=>now},market=new MarketContentStore(pool,identity)
 const library=new MarketLibraryService(pool,market,identity,listMarketLibraryAdoptions),plans=new PlanService(pool,identity,market,ownerAuthority)
 const loads=new IndustryLoadService(pool,identity,createIndustryLoadSource(market),plans),handler=createMarketLibraryHandler(owner,async()=>library,async()=>loads)
 const spacesService=new BusinessSpaceService(pool,identity),drafts=new BusinessConfigurationDraftService(pool,identity),store=new BusinessConfigurationStore(pool)
 const definitions=new BusinessDefinitionSourceReader(market,loads,{activeSourceIds},undefined,store),runtimeService=new BusinessRuntimeService(pool,identity)
 const configuration=new BusinessConfigurationService(pool,identity,{drafts,store,definitions,runtime:runtimeService,spaces:spacesService})
 const configurationPreview=new BusinessConfigurationPreviewService(pool,drafts,definitions,identity)
 const actor={ownerId:owner,scopeIds:[] as string[]}
 let draft=await drafts.begin(actor,{requestId:randomUUID(),title:'审计团队'})
 const audit=draft.scope
 const mapping={format:'teloa.business-source-mapping/v1',id:'ledger-sync',version:'1.0.0',domain:audit,title:'账目采集',objectType:'ledger-entry',
  source:{kind:'business-data-port',sourceId:'audit-ledger'},mapping:[],primaryKey:['id'],incrementalCursor:{kind:'sequence',path:'$.version'},
  deletionSemantics:'compare',schedule:{kind:'every',seconds:60},acknowledgeShortInterval:false}
 const adoptConfiguration=async(d:typeof draft)=>{
  const preview=await configurationPreview.preview(actor,{draftId:d.id,expectedRevision:d.revision})
  await configuration.apply(actor,{requestId:randomUUID(),draftId:d.id,expectedRevision:d.revision,expectedBaseVersion:d.baseVersion,previewReceipt:preview.receipt})
  return preview
 }
 draft=await drafts.revise(actor,{requestId:randomUUID(),draftId:draft.id,expectedRevision:draft.revision,patch:{
  upsertDefinitions:[{kind:'object-type',definition:{format:'teloa.business-object-type/v1',id:'ledger-entry',version:'1.0.0',domain:audit,title:'账目',unit:'条',lead:'原始账目',
   sourceId:draft.candidate.sources[0]!.sourceId,fields:[{name:'amount',type:'number',label:'金额',from:'金额',required:true}]}},{kind:'source-mapping',definition:mapping}],
  upsertPages:[{id:'records',title:'账目',kind:'records',objectType:'ledger-entry',fields:['amount'],allowCreate:false,allowEdit:false,allowArchive:false}],homePageId:'records',
 }})
 await adoptConfiguration(draft)
 const space=await spacesService.ensurePersonal(owner)
 await BusinessScopeService.ensure(pool,owner,{scope:'ops',title:'运维团队',kind:'domain',spaceId:space.id})
 actor.scopeIds=[audit,'ops']
 const warehouse=new BusinessWarehouseService(pool,identity),records=new BusinessRecordService(pool,identity,{definitions,warehouse,references:new BusinessSnapshotReferenceService(pool,identity)})
 const pages=new BusinessConfigurationPageService(pool,identity,{drafts,store,definitions,executor:{schema:'public',execute:async()=>{throw Error('记录页不执行看板查询')}}})
 const projection=await pages.read(actor,{scope:audit,pageId:'records'})
 const noConversation=async()=>{throw Error('记录页不访问业务会话')}
 const bindings={reserve:noConversation,abandonUnconfigured:noConversation,bind:noConversation,byRequest:noConversation,bySession:noConversation,list:noConversation,recentDaily:noConversation}
 const recordRpc=createBusinessBuilderHandler(owner,async()=>actor.scopeIds,async()=>({records,bindings,drafts,configuration,preview:configurationPreview,pages}))
 const spaces=(await new BusinessScopeService(pool).list(owner)).filter(scope=>scope.kind==='domain')
 const roles=new RoleService(pool,identity),makeEmployee=(name:string,scope:string,skills:string[])=>roles.create(owner,{requestId:randomUUID(),fields:{
  kind:'employee',name,scopes:[scope],duty:'核对账目',dataScope:'团队资料',executionScope:'只读核对',skills,knowledge:[],runtimeConfig:{agentPresetId:'audit-agent'},
  responsibility:{triggers:['收到任务'],autonomousActions:['整理明细'],confirmationPoints:['向外发送前确认'],escalationRules:['无法核对时告知本人'],deliveryChecks:['给出明细']},
 }})
 const role=await makeEmployee('账目核对员',audit,['review-method']),unbound=await makeEmployee('待绑定员工',audit,[]),outside=await makeEmployee('运维员工','ops',[])
 const resource=(id:string,kind:string,title:string,path:string)=>({id,identity:{namespace:'example.market-team-resources',name:id},kind,title,version:'1.0.0',required:true,source:{kind:'local',path}})
 const resources=[resource('ledger','data-source','账目数据源','ledger.json'),resource('review','work-template','单次核对','review.json'),resource('daily','plan','每日核对','daily.json'),resource('method','skill','核对方法','method/SKILL.md')]
 const body='核对原始账目并保留记录。',description='逐项核对账目',method='---\nname: review-method\ndescription: '+description+'\n---\n'+body
 const manifest={format:'teloa.business-package/v5',purpose:'team',id:'audit-bundle',identity:{namespace:'example',name:'audit-bundle'},title:'账目核对包',version:'1.0.0',domain:'accounting',scope:'author-scope',description,resources,relations:[],entrypoints:['review']}
 const file=(path:string,value:unknown)=>({path,bytes:Buffer.from(typeof value==='string'?value:JSON.stringify(value))})
 const publish=(version:string,workDescription:string,sourceId='audit-ledger')=>market.import({ownerId:owner,kind:'human'},{kind:'industry-template',requestId:randomUUID(),source:{kind:'upload',name:'账目核对包'},manifestPath:'teloa.json',files:[
  file('teloa.json',{...manifest,version,resources:resources.map(resource=>resource.kind==='skill'?resource:{...resource,version})}),
  file('ledger.json',{format:'teloa.data-source/v1',sourceId,scopes:[audit],...(version==='1.1.0'?{sourceNoun:'新版账目'}:{})}),
  file('review.json',{format:'teloa.work-template/v1',id:'review',version,title:'单次核对',domain:'general',description:workDescription,requirements:['账目日期'],output:'核对报告',skills:[{id:'method',title:'核对方法',version:'1.0.0'}]}),
  file('daily.json',{format:'teloa.plan/v1',version,title:'每日核对',workTemplate:'review',dataScope:'团队账目',trigger:{kind:'schedule',cadence:'daily',weekday:1,time:'09:00',timezone:'Asia/Singapore'}}),
  file('method/SKILL.md',method),
 ]})
 const updatedMethod='核对账目并补充来源凭据'
 const [{content},{content:updated},{content:changedSource}]=await Promise.all([publish('1.0.0',description),publish('1.1.0',updatedMethod),publish('1.2.0',updatedMethod,'other-ledger')])
 const availableSources=new Set<string>()
 const sourceChecks:unknown[]=[],fetches:unknown[]=[]
 const port=(id:string,recordId:string,version:number):ReadyDataSourcePort=>({
  id,scopes:[audit],
  ready:async scope=>{
   sourceChecks.push([id,scope])
   return availableSources.has(id)?{ready:true,probedAt:now}:{ready:false,reason:'账目连接尚未配置'}
  },
  query:async({scope,cursor})=>{
   if(!availableSources.has(id))throw new WorkError('teloa/source-unavailable','账目连接尚未配置')
   fetches.push({id,cursor})
   const capturedAt='2030-01-02T01:00:00.000Z'
   return {schema:'teloa.data-source-page/v1',sourceId:id,scope,capturedAt,items:Number(cursor)>=version?[]:[
    {scope,type:'ledger-entry',id:recordId,version,title:id==='audit-ledger'?'原来源账目':'新来源账目',source:id,observedAt:capturedAt,receivedAt:capturedAt,quality:'complete',summary:'',fields:[{label:'金额',value:10}]},
   ]}
  },
 })
 const ports=[port('audit-ledger','old-entry',1),port('other-ledger','new-entry',2)]
 const data=new IndustryDataSourceService(pool,identity,loads,new IndustryDataSourceSource(market,loads),createIndustryDataSourceReadiness(ports,identity.now))
 const sync=new BusinessSyncService(pool,identity,definitions,warehouse,async mapping=>{
  const source=mapping.source,registered=source.kind==='business-data-port'?ports.find(port=>port.id===source.sourceId&&port.scopes.includes(mapping.domain)):undefined
  if(!registered)throw new WorkError('teloa/source-unavailable','数据源未登记')
  return businessDataPortSyncSource(registered)
 })
 const tasks=new TaskService(pool,identity),work=new IndustryWorkSource(market,loads),industryTasks=new IndustryTaskService(pool,identity,work,tasks)
 const industryPlans=new IndustryPlanService(pool,identity,new IndustryPlanSource(market,loads,work),plans)
 const loadRpc=createIndustryLoadsHandler(owner,async()=>loads),taskRpc=createIndustryTasksHandler(owner,async()=>industryTasks)
 const planRpc=createIndustryPlansHandler(owner,async()=>industryPlans),dataRpc=createIndustryDataSourceHandler(owner,async()=>data)
 const target={contentId:content.id,contentHash:content.hash}
 const updateTarget={contentId:updated.id,contentHash:updated.hash}
 const sourceTarget={contentId:changedSource.id,contentHash:changedSource.hash}
 await writeFile(join(temp,'fixture.tsx'),`import React from 'react';import {createRoot} from 'react-dom/client';
import {MarketLibraryProvider,MarketLibraryInstall} from '${client}MarketLibraryInstall.tsx';
import {MarketModuleDirectory} from '${client}MarketModuleDirectory.tsx';import {BusinessScopeProvider} from '${client}business-scope-context.tsx';
import {BusinessRecordPage} from '${client}BusinessRecordPage.tsx';import {BusinessRecordFlow} from '${client}business-record-flow.ts';import {createBusinessRecordApi} from '${client}business-record-api.ts';
import {SavedIndustryDirectory} from '${client}SavedIndustryDirectory.tsx';import {createIndustryLoadApi} from '${client}industry-load-api.ts';
import {createIndustryTaskApi} from '${client}industry-task-api.ts';import {createIndustryPlanApi} from '${client}industry-plan-api.ts';
import {readSavedPlan} from '${client}plan-api.ts';
import {createIndustryDataSourceApi} from '${client}industry-data-source-api.ts';import {createSkillInstallApi} from '${client}skill-install-api.ts';
import {createMarketLibraryApi} from '${client}market-library-api.ts';import {I18nProvider} from '${client}i18n/provider.tsx';import {translateMessage} from '${client}i18n/messages.ts';
const call=async(endpoint,payload)=>{const result=await(await fetch('/rpc',{method:'POST',body:JSON.stringify({endpoint,payload})})).json();if(!result.ok)throw Object.assign(Error(result.message),{code:result.code,rejected:true});return result.value};
const journal={read:()=>localStorage.getItem('adoption'),write:value=>localStorage.setItem('adoption',value),clear:()=>localStorage.removeItem('adoption')};
const api=createMarketLibraryApi(call,undefined,undefined,undefined,undefined,journal),loads=createIndustryLoadApi(call);
const taskApi=createIndustryTaskApi(call),planApi=createIndustryPlanApi(call,undefined,readSavedPlan),dataApi=createIndustryDataSourceApi(call),skills=createSkillInstallApi(call);
const spaces=${JSON.stringify(spaces)},target=${JSON.stringify(target)},updateTarget=${JSON.stringify(updateTarget)},sourceTarget=${JSON.stringify(sourceTarget)},employees=${JSON.stringify([role,unbound,outside])};
const recordFlow=new BusinessRecordFlow(createBusinessRecordApi(call)),projection=${JSON.stringify(projection)};
const snapshot={locale:'zh-CN',dshLocale:'zh',revision:1},runtime={t:(key,params)=>translateMessage('zh-CN',key,params),subscribe:()=>()=>{},getSnapshot:()=>snapshot};
const noop=async()=>{},empty={items:[],partial:false,refresh:noop};
function App(){
 const [kind,setKind]=React.useState(''),[query,setQuery]=React.useState(''),[opened,setOpened]=React.useState(),[sources,setSources]=React.useState([]),[selectedVersion,setSelectedVersion]=React.useState(target);
 const [showRecords,setShowRecords]=React.useState(false);
 const refresh=async()=>{if(opened)setOpened({...opened,load:await loads.get(opened.load.id)});setSources((await dataApi.list()).items)};
 const openLoad=async(loadId,itemInstanceId)=>{setOpened({load:await loads.get(loadId),itemInstanceId});setSources((await dataApi.list()).items)};
 return <I18nProvider runtime={runtime}><BusinessScopeProvider labels={spaces}><MarketLibraryProvider api={api}>
 <button onClick={()=>{setKind('');setOpened(undefined);setSelectedVersion(target)}}>包详情</button>
 <button onClick={()=>{setKind('');setOpened(undefined);setSelectedVersion(updateTarget)}}>新版本包详情</button>
 <button onClick={()=>{setKind('');setOpened(undefined);setSelectedVersion(sourceTarget)}}>数据源变更包详情</button>
 <button onClick={()=>setShowRecords(value=>!value)}>打开业务记录</button>
 {showRecords&&<BusinessRecordPage projection={projection} flow={recordFlow}/>}
 {['data-source','work-template','plan'].map(value=><button key={value} onClick={()=>{setKind(value);setOpened(undefined)}}>{value}</button>)}
 {kind?<MarketModuleDirectory key={kind} type={kind} items={[]} query={query} onQueryChange={setQuery} open={()=>{}} teamScopes={spaces} manageTeam={openLoad}/>:<MarketLibraryInstall {...selectedVersion} knowledgeSpaces={spaces} openTeamResourceLoad={openLoad}/>}
 {opened&&<SavedIndustryDirectory key={opened.load.id} loads={[opened.load]} target={{loadId:opened.load.id,itemInstanceId:opened.itemInstanceId}} teamEmployees={employees}
  refresh={refresh} openMarket={noop} nativeSettings={noop} knowledge={empty} executionTools={empty} mcpConnections={empty} plugins={empty} roles={{...empty,open:noop}}
  dataSources={{...empty,items:sources,pending:dataApi.pending(),instantiate:async input=>{const row=await dataApi.instantiate(input);await refresh();return row},authorize:async input=>{const row=await dataApi.authorize(input);await refresh();return row}}}
  tasks={{api:taskApi,pending:false,create:taskApi.create,recover:noop}} plans={{api:planApi,pending:false,create:planApi.create,recover:noop,openRole:noop}} unload={{pending:false,run:noop,recover:noop}} skillInstallApi={skills}/>}
 </MarketLibraryProvider></BusinessScopeProvider></I18nProvider>;
}
createRoot(document.getElementById('root')).render(<App/>);`)
 const built=await build({configFile:false,root,logLevel:'silent',define:{'process.env.NODE_ENV':'"development"'},build:{write:false,minify:false,rollupOptions:{external:(id:string)=>id.startsWith('node:'),treeshake:{moduleSideEffects:false}},lib:{entry:join(temp,'fixture.tsx'),name:'TeamResourceAdoptionFixture',formats:['iife']}}})
 const chunks=(Array.isArray(built)?built:[built]).flatMap(bundle=>'output'in bundle?bundle.output:[])
 const script=chunks.flatMap(file=>file.type==='chunk'?[file.code]:[]).join('\n'),styles=chunks.flatMap(file=>file.type==='asset'&&file.fileName.endsWith('.css')?[file.source]:[]).join('\n')
 const browser=await loadPlaywright().chromium.launch(launchOptions());t.after(()=>browser.close())
 const page=await browser.newPage({viewport:{width:390,height:900}});page.setDefaultTimeout(10000)
 const adoptions:unknown[]=[],errors:string[]=[],recordReads:string[]=[];let loseResponse=true
 page.on('pageerror',(error:Error)=>errors.push(error.message))
 await page.route('**/*',async(route:any)=>{
  const {pathname}=new URL(route.request().url())
  if(pathname==='/')return route.fulfill({contentType:'text/html; charset=utf-8',body:'<!doctype html><meta charset="utf-8"><style>:root{font-size:20px}body{margin:12px}'+styles+'</style><div id="root"></div><script src="/fixture.js"></script>'})
  if(pathname==='/fixture.js')return route.fulfill({contentType:'text/javascript',body:script})
  if(pathname!=='/rpc')return route.abort()
  const {endpoint,payload}=route.request().postDataJSON()
  try{
   const recordRead=endpoint.startsWith('business-records/')
   if(recordRead)recordReads.push(endpoint)
   const dispatch=recordRead?recordRpc:endpoint.startsWith('industry-loads/')?loadRpc:endpoint.startsWith('industry-tasks/')?taskRpc:endpoint.startsWith('industry-plans/')?planRpc:endpoint.startsWith('industry-data-sources/')?dataRpc:handler
   const value=await dispatch(endpoint,payload)
   if(endpoint==='market-library/adopt-team-resources'){adoptions.push(payload);if(loseResponse){loseResponse=false;return route.abort()}}
   return route.fulfill({json:{ok:true,value}})
  }catch(error){return route.fulfill({json:{ok:false,code:(error as WorkError).code,message:(error as Error).message}})}
 })
 await page.goto('http://127.0.0.1/')
 const install=page.getByRole('region',{name:'模块安装'})
 await install.getByRole('checkbox',{name:'选择全部可安装模块'}).check()
 await install.getByRole('button',{name:'安装所选模块'}).click()
 await install.getByText('模块已安装到个人资源库。',{exact:true}).waitFor()
 const entries=(await library.list(owner,{})).items.filter(entry=>entry.kind!=='skill')
 assert.equal(entries.length,3);assert.deepEqual((await loads.list(owner,{})).items,[])
 assert.deepEqual((await data.list(owner,{})).items,[]);assert.deepEqual(await plans.list(owner,{}),[])
 const command={requestId:randomUUID(),scope:audit,entryIds:entries.map(entry=>entry.id)}
 await assert.rejects(loads.adoptInstalledTeamResources(owner,{...command,scope:'ops'},()=>{}),{code:'teloa/conflict'})
 let checks=0
 await assert.rejects(loads.adoptInstalledTeamResources(owner,command,()=>{
  if(++checks===5)throw new WorkError('teloa/forbidden','本人连接已变化')
 }),{code:'teloa/forbidden'})
 assert.deepEqual((await loads.list(owner,{})).items,[])
 assert.equal((await pool.query('select count(*)::int n from teloa_market_contents where owner_id=$1',[owner])).rows[0].n,3)
 const selection=install.getByRole('region',{name:'采用到团队'})
 await install.getByText('采用到团队',{exact:true}).click()
 await selection.getByLabel('目标业务').selectOption(audit)
 for(const entry of entries)await selection.getByRole('checkbox',{name:new RegExp(entry.title)}).check()
 await selection.getByRole('button',{name:'采用所选资源'}).click()
 await selection.getByRole('button',{name:'确认采用',exact:true}).click()
 await selection.getByRole('alert').waitFor()
 await page.reload()
 await install.getByText('采用到团队',{exact:true}).click()
 await selection.getByRole('button',{name:'核对原请求'}).click()
 await selection.getByText('审计团队 · 3 项资源已采用。',{exact:true}).waitFor()
 assert.equal(adoptions.length,2);assert.deepEqual(adoptions[0],adoptions[1])
 const saved=(await loads.list(owner,{})).items,sourceLoad=saved.find(load=>load.standaloneResourceId==='ledger')!,taskLoad=saved.find(load=>load.standaloneResourceId==='review')!,planLoad=saved.find(load=>load.standaloneResourceId==='daily')!
 assert.equal(saved.length,3);assert.ok(saved.every(load=>load.scope===audit&&load.relations.length===0&&load.items.every(item=>item.kind!=='role')))
 assert.deepEqual(planLoad.items.map(item=>item.kind).sort(),['plan','skill','work-template'])
 assert.equal((await new BusinessScopeService(pool).list(owner)).filter(scope=>scope.kind==='domain').length,2)
 assert.deepEqual((await data.list(owner,{})).items,[])
 const workEntryId=entries.find(entry=>entry.kind==='work-template')!.id
 const repeated=await loads.adoptInstalledTeamResources(owner,{...command,requestId:randomUUID(),entryIds:[workEntryId]},()=>{})
 assert.equal(repeated.items[0]?.loadId,taskLoad.id)
 const taskItem=taskLoad.items.find(item=>item.kind==='work-template')!,planItem=planLoad.items.find(item=>item.kind==='plan')!
 const taskInput={loadId:taskLoad.id,itemInstanceId:taskItem.instanceId,goal:'复核凭据',inputs:['1 月 2 日']}
 await assert.rejects(industryTasks.create(owner,{...taskInput,requestId:randomUUID(),assignee:{roleId:outside.id,expectedVersion:outside.version}}),{code:'teloa/forbidden'})
 await assert.rejects(industryTasks.create(owner,{...taskInput,requestId:randomUUID(),loadId:planLoad.id,itemInstanceId:planLoad.items.find(item=>item.kind==='work-template')!.instanceId}),{code:'teloa/conflict'})
 await selection.getByRole('button',{name:'打开团队资源 账目数据源'}).click()
 await page.getByRole('button',{name:'登记数据源',exact:true}).click()
 await page.getByRole('button',{name:'连接并核验',exact:true}).waitFor()
 const source=(await data.list(owner,{})).items[0]!
 assert.equal(source.loadId,sourceLoad.id);assert.equal(source.scope,audit);assert.equal(source.state,'needs_authorization');assert.equal(source.binding,null)
 await assert.rejects(data.authorize(owner,{requestId:randomUUID(),instanceId:source.id,expectedRevision:1},new AbortController().signal),{code:'teloa/dependency-unavailable'})
 availableSources.add('audit-ledger')
 await Promise.all([page.waitForResponse((response:any)=>response.request().postDataJSON()?.endpoint==='industry-data-sources/authorize'),page.getByRole('button',{name:'连接并核验',exact:true}).click()])
 assert.equal((await data.get(owner,{instanceId:source.id})).state,'active');assert.deepEqual(sourceChecks,[['audit-ledger',audit],['audit-ledger',audit]])

 await selection.getByRole('button',{name:'打开团队资源 单次核对'}).click()
 await page.getByRole('button',{name:'创建任务：单次核对',exact:true}).click()
 const taskForm=page.getByRole('dialog')
 await taskForm.getByLabel('本次工作目标').fill('复核凭据')
 await taskForm.getByRole('textbox',{name:/账目日期/}).fill('1 月 2 日')
 const taskAssignee=taskForm.getByRole('combobox',{name:'选择关联员工'})
 assert.equal(await taskAssignee.getByRole('option',{name:/运维员工/}).count(),0)
 await taskAssignee.selectOption(role.id)
 await taskForm.getByRole('button',{name:'创建任务',exact:true}).click()
 await taskForm.waitFor({state:'hidden'})
 const taskId=(await pool.query('select task_id from teloa_industry_task_sources where owner_id=$1',[owner])).rows[0]?.task_id
 assert.ok(taskId)
 assert.equal((await industryTasks.source(owner,{taskId}))?.scope,audit)

 await selection.getByRole('button',{name:'打开团队资源 每日核对'}).click()
 await page.getByRole('button',{name:'创建计划：每日核对',exact:true}).click()
 const planForm=page.getByRole('dialog')
 await planForm.getByLabel('工作目标').fill('每日核对凭据')
 await planForm.getByRole('combobox',{name:'选择关联员工'}).selectOption(role.id)
 await planForm.locator('select').filter({has:page.locator('option[value="attention"]')}).selectOption('attention')
 const [planResponse]=await Promise.all([page.waitForResponse((response:any)=>response.request().postDataJSON()?.endpoint==='industry-plans/create'),planForm.getByRole('button',{name:'创建自动化',exact:true}).click()])
 const planReply=await planResponse.json();assert.equal(planReply.ok,true,planReply.message)
 await planForm.waitFor({state:'hidden'})
 const [paused]=await plans.list(owner,{})
 assert.ok(paused);assert.equal(paused.state,'paused');assert.equal(paused.scope,audit);assert.equal(paused.roleId,role.id)
 const planSource=await industryPlans.source(owner,{planId:paused.id})
 assert.equal(planSource?.itemInstanceId,planItem.instanceId);assert.equal(planSource?.work.contentHash,planLoad.contentHash)

 for(const kind of ['data-source','work-template','plan']){
  await page.getByRole('button',{name:kind,exact:true}).click()
  await page.getByRole('button',{name:'已安装',exact:true}).click()
  const row=page.locator('details[data-module]').filter({hasText:'团队已采用 1.0.0'})
  await row.locator('summary').click()
  await row.getByRole('button',{name:'打开团队资源',exact:true}).click()
  await page.getByRole('heading',{name:entries.find(entry=>entry.kind===kind)!.title,exact:true}).first().waitFor()
 }

 await page.getByRole('button',{name:'work-template',exact:true}).click()
 await page.getByRole('button',{name:'已安装',exact:true}).click()
 await page.getByText('采用到团队',{exact:true}).click()
 const single=page.getByRole('region',{name:'采用到团队'})
 await single.getByLabel('目标业务').selectOption('ops')
 await single.getByRole('button',{name:'采用所选资源'}).click()
 await single.getByText('运维团队 · 1 项资源已采用。',{exact:true}).waitFor()
 const otherWork=(await loads.list(owner,{})).items.find(load=>load.scope==='ops')
 assert.equal(otherWork?.standaloneResourceId,'review')
 assert.notEqual(otherWork?.id,taskLoad.id)

 const hash=(value:string)=>createHash('sha256').update(value).digest('hex')
 const files=new ManagedSkillFiles(join(temp,'skills'),async dir=>{
  assert.equal(await readFile(join(dir,'SKILL.md'),'utf8'),method)
  return {name:'review-method',description,modelInvocable:true,userInvocable:false,bodyHash:hash(body)}
 },()=>{})
 const skillSource=new SkillInstallSource(market,loads),installer=new SkillInstallationService(pool,identity,skillSource,files)
 const attach=async(load:typeof taskLoad)=>{
  const input={kind:'industry' as const,loadId:load.id,itemInstanceId:load.items.find(item=>item.kind==='skill')!.instanceId},bundle=await skillSource.read(owner,input)
  const {installation}=await installer.install(owner,{requestId:randomUUID(),source:input,expectedBundleHash:bundle.bundleHash,expectedTrustHash:bundle.trustHash})
  return {installation,bundle}
 }
 const {installation,bundle}=await attach(taskLoad)
 assert.equal((await attach(planLoad)).installation.id,installation.id)
 const denied=await industryTasks.create(owner,{...taskInput,requestId:randomUUID(),assignee:{roleId:unbound.id,expectedVersion:unbound.version}})
 const runtime=new PlanOccurrenceService(pool,{id:randomUUID},market)
 const prepareRun=async(task:{id:string;version:number},employee:typeof role)=>{
  const sessionId=randomUUID(),id=randomUUID(),inspect=async()=>({id,sessionId,ownerId:owner,status:'ready'})
  await new ObjectConversationService(pool,inspect,identity.now).change(owner,{requestId:randomUUID(),kind:'task',objectId:task.id,expectedObjectVersion:task.version,sessionId,expectedLinkVersion:0,action:'link'})
  const runs=new TaskRunService(pool,identity,inspect,{allowedTools:[],industrySkills:resolveIndustryRunSkillBindings,
   industryContext:industryTasks.executionContextInTransaction.bind(industryTasks),
   planContext:async(db,actor,id)=>{const context=await runtime.executionContext(db,actor,id),work=await industryPlans.executionContextInTransaction(db,actor,id);return context?{...context,...(work?{work}:{})}:undefined},
  })
  const run=await runs.prepare(owner,{requestId:randomUUID(),taskId:task.id,expectedTaskVersion:task.version,roleId:employee.id,expectedRoleVersion:employee.version,sessionId,expectedLinkVersion:1},
   async(_session,_employee,_db,ids)=>{
    assert.deepEqual(ids,[installation.id])
    return [{name:installation.native.name,provider:'teloa-market',source:'global',description,content:body,sha256:hash(body),managed:{
     installationId:installation.id,bundleHash:bundle.bundleHash,files:bundle.files.map(file=>({path:file.path,hash:file.hash,size:file.bytes.length})),
    }}]
   })
  assert.equal(run.roleId,role.id);assert.equal(run.skills[0]?.managed?.installationId,installation.id)
  return {runs,run}
 }
 const claimRun=async({runs,run}:Awaited<ReturnType<typeof prepareRun>>)=>{
  const claimed=await runs.claim(owner,{runId:run.id});assert.equal(claimed.dispatch,true);assert.equal(claimed.target?.scope,audit)
  return JSON.parse(run.inputText)
 }
 const runFor=async(task:{id:string;version:number},employee:typeof role)=>claimRun(await prepareRun(task,employee))
 await assert.rejects(prepareRun(denied.task,unbound),{code:'teloa/forbidden'})
 const originalRun=await prepareRun({id:taskId,version:1},role)
 const assignee={roleId:role.id,expectedVersion:role.version}
 const queued=await industryTasks.create(owner,{...taskInput,requestId:randomUUID(),assignee})
 const originalConnection=await data.get(owner,{instanceId:source.id})
 let active=await plans.changeConfirmed(owner,{requestId:randomUUID(),planId:paused.id,expectedVersion:paused.version,action:'enable'})
 const history=new TeamConfigurationRevisionService(pool)
 const auditLoads=async()=>new Map((await loads.list(owner,{})).items.filter(load=>load.scope===audit).map(load=>[load.standaloneResourceId,load]))

 await page.getByRole('button',{name:'新版本包详情',exact:true}).click()
 await install.getByRole('checkbox',{name:'选择全部可安装模块'}).check()
 await install.getByRole('button',{name:'安装所选模块'}).click()
 await install.getByText('模块已安装到个人资源库。',{exact:true}).waitFor()
 assert.ok([...(await auditLoads()).values()].every(load=>load.templateVersion==='1.0.0'))
 const openSelection=async()=>{
  await install.getByText('采用到团队',{exact:true}).click()
  await selection.getByLabel('目标业务').selectOption(audit)
  for(const entry of entries)await selection.getByRole('checkbox',{name:new RegExp(entry.title)}).check()
  await selection.getByRole('button',{name:'采用所选资源'}).click()
  await selection.getByRole('region',{name:'版本切换预览'}).waitFor()
 }
 await openSelection()
 assert.equal(await selection.getByText('1.0.0 → 1.1.0',{exact:true}).count(),3)
 await selection.getByText('停止接收新工作的计划 1',{exact:true}).waitFor()
 assert.equal(await page.evaluate(()=>document.documentElement.scrollWidth<=innerWidth),true)
 const beforeConfirm=adoptions.length
 const pausedAgain=await plans.changeConfirmed(owner,{requestId:randomUUID(),planId:active.id,expectedVersion:active.version,action:'pause'})
 const [staleResponse]=await Promise.all([page.waitForResponse((response:any)=>response.request().postDataJSON()?.endpoint==='market-library/adopt-team-resources'),selection.getByRole('button',{name:'确认切换版本'}).click()])
 assert.equal((await staleResponse.json()).code,'teloa/version-conflict')
 assert.equal(adoptions.length,beforeConfirm)
 assert.equal((await auditLoads()).get('review')?.id,taskLoad.id)
 active=await plans.changeConfirmed(owner,{requestId:randomUUID(),planId:pausedAgain.id,expectedVersion:pausedAgain.version,action:'enable'})
 const historical=(await history.current(actor,{scope:audit})).revision!
 await selection.getByRole('button',{name:'采用所选资源'}).click()
 await selection.getByText('1.0.0 → 1.1.0',{exact:true}).first().waitFor()
 loseResponse=true
 await selection.getByRole('button',{name:'确认切换版本'}).click()
 await selection.getByText(/采用结果待核对/).waitFor()
 await page.reload()
 await install.getByText('采用到团队',{exact:true}).click()
 await selection.getByRole('button',{name:'核对原请求'}).click()
 await selection.getByText('审计团队 · 3 项资源已采用。',{exact:true}).waitFor()
 assert.deepEqual(adoptions.at(-1),adoptions.at(-2))
 const successor=await auditLoads()
 assert.ok([...successor.values()].every(load=>load.templateVersion==='1.1.0'))
 assert.equal((await history.current(actor,{scope:audit})).revision?.version,historical.version+1)
 assert.equal(successor.get('ledger')!.items[0]!.carriedFrom,source.itemInstanceId)
 assert.deepEqual(await data.get(owner,{instanceId:source.id}),originalConnection)
 assert.equal((await loads.list(owner,{})).items.find(load=>load.scope==='ops')?.id,otherWork?.id)
 const retired=await plans.get(owner,{planId:active.id})
 assert.equal(retired.triggerRetirement?.reason,'package-upgrade');assert.equal(retired.id,active.id);assert.equal(retired.version,active.version)
 assert.equal((await runtime.overview(owner,{planId:active.id})).nextAt,null)
 await assert.rejects(runtime.claim(owner,{planId:active.id,now}),{code:'teloa/conflict'})
 assert.equal((await claimRun(originalRun)).industryContext.method,description)
 assert.equal((await runFor(queued.task,role)).industryContext.method,description)
 await assert.rejects(industryTasks.create(owner,{...taskInput,requestId:randomUUID(),assignee}),{code:'teloa/conflict'})
 const nextWork=successor.get('review')!,nextTask=await industryTasks.create(owner,{...taskInput,loadId:nextWork.id,itemInstanceId:nextWork.items.find(item=>item.kind==='work-template')!.instanceId,requestId:randomUUID(),assignee})
 assert.equal((await runFor(nextTask.task,role)).industryContext.method,updatedMethod)
 const nextPlan=successor.get('daily')!
 assert.equal((await industryPlans.preview(owner,{loadId:nextPlan.id,itemInstanceId:nextPlan.items.find(item=>item.kind==='plan')!.instanceId})).work.method,updatedMethod)

 await page.getByRole('button',{name:'新版本包详情',exact:true}).click()
 await page.getByRole('button',{name:'包详情',exact:true}).click()
 await openSelection()
 assert.equal(await selection.getByText('1.1.0 → 1.0.0',{exact:true}).count(),3)
 await selection.getByRole('button',{name:'确认切换版本'}).click()
 await selection.getByText('审计团队 · 3 项资源已采用。',{exact:true}).waitFor()
 const rolledBack=await auditLoads()
 assert.ok([...rolledBack.values()].every(load=>load.templateVersion==='1.0.0'))
 assert.equal(rolledBack.get('review')!.contentHash,taskLoad.contentHash)
 assert.equal(rolledBack.get('ledger')!.items[0]!.carriedFrom,source.itemInstanceId)
 assert.equal((await history.current(actor,{scope:audit})).revision?.version,historical.version+2)

 const restoreSkills=new SkillAdoptionService(pool,identity,(db,actor,installation,options)=>verifySkillAdoptionTarget(actor,installation,
  new SkillInstallSource({get:(principal,input)=>market.getInTransaction(db,principal,input)},{get:(principal,input)=>loads.getInTransaction(db,principal,input)}),files,options))
 const restore=new TeamConfigurationRestoreService(pool,identity,roles,new RoleLifecycleService(pool,identity),{authorize:async()=>({assertCurrent(){}})},
  new TeamBusinessConfigurationRestore(store,definitions,identity),restoreSkills,undefined,undefined,undefined,undefined,new TeamPackageRestorationPlanner(loads,market,restoreSkills))
 const preview=await restore.preview(actor,{scope:audit,version:historical.version})
 assert.deepEqual(preview.blockers,[])
 const restored=await restore.confirm(actor,{scope:audit,version:historical.version,previewHash:preview.previewHash,requestId:randomUUID()})
 assert.equal(restored.target.version,historical.version)
 const restoredPlan=await plans.get(owner,{planId:active.id})
 assert.equal(restoredPlan.id,active.id);assert.equal(restoredPlan.triggerRetirement?.reason,'configuration-restore')
 assert.equal((await runtime.overview(owner,{planId:active.id})).nextAt,null)
 active=await plans.activateRestoredConfirmed(owner,{requestId:randomUUID(),planId:active.id,expectedVersion:restoredPlan.version,
  restorationRequestId:restoredPlan.configurationRestoration!.retirement.requestId})
 now='2030-01-03T02:00:00.000Z'
 const claimed=await runtime.claim(owner,{planId:active.id,now})
 assert.equal(claimed.dispatch,true);assert.ok(claimed.occurrence)
 const {task}=await runtime.dispatchTask(owner,{claimId:claimed.occurrence.id,taskRequestId:claimed.occurrence.taskRequestId,now})
 assert.equal((await runFor(task,role)).planContext.work.method,description)
 assert.deepEqual(await roles.list(owner,{}),[role,unbound,outside].sort((a,b)=>a.id.localeCompare(b.id)))

 const targetMapping={scope:audit,mappingId:mapping.id}
 const enableSync=async()=>{
  const rule=await sync.rules.get(actor,targetMapping)
  return sync.rules.set(actor,{...targetMapping,requestId:randomUUID(),enabled:true,expectedRevision:rule.revision})
 }
 const runSync=()=>sync.run(actor,{...targetMapping,trigger:'schedule'})
 const runNextSync=()=>{
  now=new Date(Date.parse(now)+mapping.schedule.seconds*1000).toISOString()
  return runSync()
 }
 const readBaselines=async()=>(await pool.query('select generation,definition,previous_state from teloa_business_sync_baselines where owner_id=$1 and scope_id=$2 and mapping_id=$3 order by generation',[owner,audit,mapping.id])).rows
 const readRecords=async()=>(await pool.query('select object_id,object_version,snapshot from teloa_business_object_snapshots where owner_id=$1 and scope_id=$2 order by object_id,object_version',[owner,audit])).rows
 const changeMapping=async(sourceId:string,version:string)=>{
  const next=await drafts.begin(actor,{requestId:randomUUID(),scope:audit,title:'调整账目采集'})
  return adoptConfiguration(await drafts.revise(actor,{requestId:randomUUID(),draftId:next.id,expectedRevision:next.revision,
   patch:{upsertDefinitions:[{kind:'source-mapping',definition:{...mapping,version,source:{...mapping.source,sourceId}}}]}}))
 }
 await runtimeService.setSync(actor,{scope:audit,requestId:randomUUID(),enabled:true,expectedRevision:1})
 const originalRule=await enableSync()
 assert.equal((await runSync()).upserted,1)
 const initialBaselines=await readBaselines(),initialRecords=await readRecords()
 assert.equal(initialBaselines.length,1);assert.equal(initialRecords.length,1)

 await page.getByRole('button',{name:'数据源变更包详情',exact:true}).click()
 await install.getByRole('checkbox',{name:/账目数据源/}).check()
 await install.getByRole('button',{name:'安装所选模块'}).click()
 await install.getByText('模块已安装到个人资源库。',{exact:true}).waitFor()
 const selectSource=async()=>{
  await install.getByText('采用到团队',{exact:true}).click()
  await selection.getByLabel('目标业务').selectOption(audit)
  const sourceCheckbox=selection.getByRole('checkbox',{name:/账目数据源/})
  if(await sourceCheckbox.count())await sourceCheckbox.check()
  await selection.getByRole('button',{name:'采用所选资源'}).click()
  return selection.getByRole('region',{name:'版本切换预览'})
 }
 const sourcePreview=await selectSource()
 await sourcePreview.getByText(/原来源 audit-ledger/).waitFor()
 await sourcePreview.getByText(/待核验来源 other-ledger/).waitFor()
 await sourcePreview.getByText('引用原来源的采集规则 1',{exact:true}).click()
 await sourcePreview.getByText('账目采集 · ledger-sync',{exact:true}).waitFor()
 assert.equal(await page.evaluate(()=>document.documentElement.scrollWidth<=innerWidth),true)
 assert.deepEqual(await readBaselines(),initialBaselines)
 const confirmSource=async()=>{
  await selection.getByRole('button',{name:'确认切换版本'}).click()
  await selection.getByText('审计团队 · 1 项资源已采用。',{exact:true}).waitFor()
  const selected=(await auditLoads()).get('ledger')!
  assert.equal(selected.items[0]!.status,'pending-adapter')
  assert.equal(selected.items[0]!.carriedFrom,undefined)
  await selection.getByRole('button',{name:'打开团队资源 账目数据源'}).click()
  await page.getByRole('button',{name:'登记数据源',exact:true}).click()
  await page.getByRole('button',{name:'连接并核验',exact:true}).waitFor()
  const saved=(await data.list(owner,{})).items.find(item=>item.loadId===selected.id)!
  assert.equal(saved.state,'needs_authorization');assert.equal(saved.binding,null)
  return saved
 }
 const verifySource=async(instanceId:string,sourceId:string)=>{
  const [response]=await Promise.all([page.waitForResponse((response:any)=>response.request().postDataJSON()?.endpoint==='industry-data-sources/authorize'),
   page.getByRole('button',{name:'连接并核验',exact:true}).click()])
  assert.equal((await response.json()).ok,true)
  const saved=await data.get(owner,{instanceId})
  assert.equal(saved.state,'active');assert.equal(saved.binding?.sourceId,sourceId)
 }
 const newSource=await confirmSource()
 const old=await data.get(owner,{instanceId:source.id})
 assert.equal(old.state,'detached');assert.deepEqual(old.binding,originalConnection.binding)
 await assert.rejects(data.authorize(owner,{requestId:randomUUID(),instanceId:newSource.id,expectedRevision:1},new AbortController().signal),{code:'teloa/dependency-unavailable'})
 availableSources.add('other-ledger')
 await verifySource(newSource.id,'other-ledger')
 assert.deepEqual(await sync.rules.get(actor,targetMapping),originalRule)
 assert.equal((await runSync()).upserted,0)
 assert.deepEqual(fetches.at(-1),{id:'audit-ledger',cursor:'1'})
 assert.deepEqual(await readBaselines(),initialBaselines)

 const migrated=await changeMapping('other-ledger','1.1.0')
 assert.deepEqual(migrated.synchronization?.changes,[{mappingId:mapping.id,action:'restart',generation:1,nextGeneration:2,observedRecords:1,hasCursor:true,automatic:'pause',ruleRevision:originalRule.revision}])
 assert.equal((await sync.rules.get(actor,targetMapping)).enabled,false)
 await enableSync()
 assert.equal((await runNextSync()).upserted,1)
 assert.deepEqual(fetches.at(-1),{id:'other-ledger',cursor:undefined})
 const retainedRecords=await readRecords()
 assert.equal(retainedRecords.length,2);assert.deepEqual(retainedRecords.find(row=>row.object_id==='old-entry'),initialRecords[0])
 const sourceRevision=(await history.current(actor,{scope:audit})).revision!

 await page.getByRole('button',{name:'包详情',exact:true}).click()
 const rollbackPreview=await selectSource()
 await rollbackPreview.getByText(/原来源 other-ledger/).waitFor()
 await rollbackPreview.getByText(/待核验来源 audit-ledger/).waitFor()
 const restoredSource=await confirmSource()
 assert.notEqual(restoredSource.id,source.id)
 assert.equal((await data.get(owner,{instanceId:newSource.id})).state,'detached')
 await verifySource(restoredSource.id,'audit-ledger')
 await changeMapping('audit-ledger','1.0.0')
 assert.equal((await sync.rules.get(actor,targetMapping)).enabled,false)
 await enableSync()
 assert.equal((await runNextSync()).upserted,0)
 assert.deepEqual(fetches.at(-1),{id:'audit-ledger',cursor:undefined})
 assert.deepEqual(await readRecords(),retainedRecords)
 const baselines=await readBaselines()
 assert.deepEqual(baselines.map(row=>[row.generation,row.definition.source.sourceId,row.previous_state.progress?.cursor]),[
  ['1','audit-ledger',undefined],['2','other-ledger','1'],['3','audit-ledger','2'],
 ])
 assert.equal((await auditLoads()).get('review')!.contentHash,taskLoad.contentHash)

 const recovery=await restore.preview(actor,{scope:audit,version:sourceRevision.version})
 assert.deepEqual(recovery.blockers,[])
 assert.ok(recovery.packageLayout?.instanceAdoptions?.needsPreparation.includes(newSource.id))
 assert.equal(recovery.businessConfiguration?.synchronization?.changes[0]?.nextGeneration,4)
 const recovered=await restore.confirm(actor,{scope:audit,version:sourceRevision.version,previewHash:recovery.previewHash,requestId:randomUUID()})
 const restoredLoad=(await auditLoads()).get('ledger')!
 assert.equal(restoredLoad.restoration?.configurationVersion,sourceRevision.version)
 assert.equal(restoredLoad.items[0]!.status,'pending-adapter')
 assert.equal(restoredLoad.items[0]!.carriedFrom,undefined)
 assert.equal((await data.get(owner,{instanceId:restoredSource.id})).state,'detached')
 assert.equal((await sync.rules.get(actor,targetMapping)).enabled,false)
 assert.equal(recovered.result.snapshot.businessConfiguration?.hash,sourceRevision.snapshot.businessConfiguration?.hash)
 await page.reload()
 await page.getByRole('button',{name:'data-source',exact:true}).click()
 await page.getByRole('button',{name:'已安装',exact:true}).click()
 const restoredRow=page.locator('details[data-module]').filter({hasText:'团队已采用 1.2.0'})
 await restoredRow.locator('summary').click()
 await restoredRow.getByRole('button',{name:'打开团队资源',exact:true}).click()
 await page.getByRole('button',{name:'登记数据源',exact:true}).click()
 await page.getByRole('button',{name:'连接并核验',exact:true}).waitFor()
 const recoveredSource=(await data.list(owner,{})).items.find(item=>item.loadId===restoredLoad.id)!
 await verifySource(recoveredSource.id,'other-ledger')
 await enableSync()
 assert.equal((await runNextSync()).upserted,0)
 assert.deepEqual(fetches.at(-1),{id:'other-ledger',cursor:undefined})
 assert.deepEqual(await readRecords(),retainedRecords)

 await page.getByRole('button',{name:'打开业务记录',exact:true}).click()
 const recordPanel=page.getByRole('region',{name:'账目',exact:true})
 await recordPanel.getByRole('button',{name:/原来源账目/}).waitFor()
 await recordPanel.getByRole('button',{name:/新来源账目/}).waitFor()
 assert.deepEqual(recordReads,['business-records/list'])
 await recordPanel.getByText('按同步基线筛选',{exact:true}).click()
 assert.deepEqual(recordReads.slice(0,1),['business-records/list'])
 await recordPanel.getByRole('button',{name:/基线 1.*audit-ledger/}).click()
 await recordPanel.getByRole('button',{name:/原来源账目/}).waitFor()
 assert.equal(await recordPanel.getByRole('button',{name:/新来源账目/}).count(),0)
 await recordPanel.getByRole('button',{name:/基线 2.*other-ledger/}).click()
 await recordPanel.getByRole('button',{name:/新来源账目/}).waitFor()
 assert.equal(await recordPanel.getByRole('button',{name:/原来源账目/}).count(),0)
 assert.deepEqual(recordReads,['business-records/list','business-records/baselines','business-records/list','business-records/list'])
 assert.equal(await page.evaluate(()=>document.documentElement.scrollWidth<=innerWidth),true)
 assert.deepEqual(errors,[])
})
