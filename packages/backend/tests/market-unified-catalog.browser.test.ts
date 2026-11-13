import test from 'node:test'
import assert from 'node:assert/strict'
import {mkdtemp,readFile,writeFile,rm} from 'node:fs/promises'
import {fileURLToPath} from 'node:url'
import {join} from 'node:path'
import {randomUUID} from 'node:crypto'
import {build} from 'vite'
import {PostgreSqlContainer} from '@testcontainers/postgresql'
import {Pool} from './postgres-test-lifecycle.ts'
import {useLocalContainerRuntime} from './testcontainers-env.ts'
import {BusinessScopeService,initializeTeloaDatabase,listMarketLibraryAdoptions} from '../src/index.ts'
import {businessDashboardRuntime} from './fixtures/business-dashboard-runtime.ts'
import {applicationDefinition} from './fixtures/application-package.ts'
import {OfficialCatalogService} from '../src/market/official-catalog.ts'
import {MarketLibraryService} from '../src/market/library.ts'
import {BusinessSpaceService} from '../src/work/business-spaces.ts'
import {IndustryLoadService} from '../src/work/industry-loads.ts'
import {createIndustryLoadSource} from '../src/work/industry-load-source.ts'
import {ApplicationAdoptionService} from '../src/work/application-adoptions.ts'
import {BusinessDefinitionSourceReader} from '../src/work/business-definition-source.ts'
import {BusinessDefinitionPreviewService} from '../src/work/business-definition-preview.ts'
import {BusinessLocalDefinitionService} from '../src/work/business-definition-local.ts'
import {BusinessLedgerService} from '../src/work/business-view-compute.ts'
import {IndustryKnowledgeService} from '../src/work/industry-knowledge.ts'
import {KnowledgeAdoptionService} from '../src/work/knowledge-adoptions.ts'
import {IndustryReferenceCatalog} from '../src/capabilities/industry-reference-catalog.ts'
import {ResourceService} from '../src/capabilities/resources.ts'
import {createApplicationAdoptionHandler} from '../../harness-dsh/src/application-adoptions.ts'
import {createMarketLibraryHandler} from '../../harness-dsh/src/market-library.ts'
import {createMarketContentHandler,encodeReceipt} from '../../harness-dsh/src/market-content.ts'
import {createMarketCatalogHandler} from '../../harness-dsh/src/market-catalog.ts'
import {createMarketModuleCatalogHandler} from '../../harness-dsh/src/market-module-catalog.ts'
import {createBusinessDashboardResourceHandler} from '../../harness-dsh/src/business-dashboard-resource.ts'
import {createBusinessScopeHandler} from '../../harness-dsh/src/business-scopes.ts'
import {createBusinessBuilderHandler} from '../../harness-dsh/src/business-builder.ts'
import {activeSourceIds,createBusinessDefinitionHandler} from '../../harness-dsh/src/business-definitions.ts'
import {createIndustryLoadsHandler} from '../../harness-dsh/src/industry-loads.ts'
import {unifiedMarketSnapshot,unifiedUpstreamEntry} from './fixtures/unified-market-snapshot.ts'
import {adoptRemoteUpstreamEntries} from '../src/market/official-upstream.ts'
// @ts-expect-error 本工作树的真实浏览器驱动。
import {loadPlaywright,launchOptions} from '../../client/ui-workbench/tests/fixtures/load-playwright.mjs'

test('完整市场页：AI 团队、全部与类型页共用索引，保留分页和来源，已安装团队按业务域显示',{timeout:90000},async t=>{
 useLocalContainerRuntime();adoptRemoteUpstreamEntries([unifiedUpstreamEntry()])
 const root=fileURLToPath(new URL('../../../',import.meta.url)),client=fileURLToPath(new URL('../../client/ui-workbench/src/client/',import.meta.url)),temp=await mkdtemp(join(root,'.runtime-remote-modules-'))
 t.after(()=>rm(temp,{recursive:true,force:true}))
 const container=await new PostgreSqlContainer('postgres@sha256:18cfe3ef5e6815560c98237d6216d1e5119702fb0f3894c8785dd58b8bbe5d73').start(),pool=new Pool({connectionString:container.getConnectionUri()})
 t.after(async()=>{await pool.end();await container.stop()});await initializeTeloaDatabase(pool)
 const owner=randomUUID(),identity={id:randomUUID,now:()=>new Date().toISOString()},dashboard=businessDashboardRuntime(pool,identity),market=dashboard.market
 const snapshot=unifiedMarketSnapshot({dashboard:true,definitions:true})
 const library=new MarketLibraryService(pool,market,identity,listMarketLibraryAdoptions),catalog=new OfficialCatalogService(market,snapshot)
 const loads=new IndustryLoadService(pool,identity,createIndustryLoadSource(market)),loadHandler=createIndustryLoadsHandler(owner,async()=>loads)
 const actor={ownerId:owner,kind:'human' as const},localPrefix='example.team-1/1.0.0/'
 const localFiles=Object.entries(snapshot.files).filter(([path])=>path.startsWith(localPrefix)).map(([path,body])=>({path:path.slice(localPrefix.length),bytes:Buffer.from(body,'base64')}))
 const {content:localTeam}=await market.import(actor,{kind:'industry-template',requestId:randomUUID(),source:{kind:'upload',name:'team-1.zip'},manifestPath:'teloa.json',files:localFiles,references:[]})
 const businessSpaces=new BusinessSpaceService(pool,identity),initialSpace=await businessSpaces.ensurePersonal(owner)
 const scopes=new BusinessScopeService(pool),scopeIds=async()=>(await scopes.list(owner)).map(scope=>scope.scope).filter(scope=>scope!=='general')
 const seal={assertCurrent:()=>{}},applicationAdoptions=new ApplicationAdoptionService(pool,market,identity,async()=>seal)
 const applicationHandler=createApplicationAdoptionHandler(owner,scopeIds,async()=>applicationAdoptions)
 const dashboardHandler=createBusinessDashboardResourceHandler(owner,scopeIds,async()=>dashboard.resource)
 const scopeHandler=createBusinessScopeHandler(owner,async()=>scopes)
 const builderHandler=createBusinessBuilderHandler(owner,scopeIds,async()=>dashboard as never)
 const libraryHandler=createMarketLibraryHandler(owner,async()=>library),moduleHandler=createMarketModuleCatalogHandler(owner,async()=>catalog)
 const catalogHandler=createMarketCatalogHandler(owner,async()=>({list:(actor,input)=>catalog.list(actor,input),add:(actor,input)=>catalog.add(actor,input),solutionPackage:async(_actor,input)=>catalog.solutionPackage(input.entryId),addRole:async()=>assert.fail('取得定义不能创建员工')}),encodeReceipt)
 const contentHandler=createMarketContentHandler(owner,async()=>({import:(actor,input)=>market.import(actor,input),get:(actor,input)=>market.get(actor,input),getImport:(actor,input)=>market.getImport(actor,input),list:(actor,input)=>market.list(actor,input),importGithub:async()=>assert.fail('不访问外网'),importGithubSkill:async()=>assert.fail('不访问外网')}))
 await writeFile(join(temp,'fixture.tsx'),`import React from 'react';import {createRoot} from 'react-dom/client';
import {MarketLibraryProvider} from '${client}MarketLibraryInstall.tsx';import {createMarketLibraryApi} from '${client}market-library-api.ts';
import {MarketModuleCatalogProvider} from '${client}market-module-catalog-context.tsx';import {createMarketModuleCatalogApi} from '${client}market-module-catalog-api.ts';
import {createMarketCatalogApi} from '${client}market-catalog-api.ts';import {createMarketContentApi} from '${client}market-content-api.ts';
import {createBusinessDashboardResourceApi} from '${client}business-dashboard-resource-api.ts';
import {ApplicationAdoptionPanel} from '${client}ApplicationAdoptionPanel.tsx';
import {createApplicationAdoptionApi} from '${client}application-adoption-api.ts';
import {createDashboardMarketJournal} from '${client}business-dashboard-market-journal.ts';
import {createIndustryLoadApi} from '${client}industry-load-api.ts';
import {MarketPage} from '${client}MarketPage.tsx';import {BusinessScopeProvider} from '${client}business-scope-context.tsx';
import {I18nProvider} from '${client}i18n/provider.tsx';import {translateMessage} from '${client}i18n/messages.ts';
const call=async(endpoint,payload)=>{const response=await fetch('/rpc',{method:'POST',body:JSON.stringify({endpoint,payload})});const result=await response.json();if(!result.ok)throw Object.assign(Error(result.message),{code:result.code,rejected:true});return result.value};
const library=createMarketLibraryApi(call,{read:()=>localStorage.getItem('install'),write:value=>localStorage.setItem('install',value),clear:()=>localStorage.removeItem('install')}),modules=createMarketModuleCatalogApi(call),catalog=createMarketCatalogApi(call),content=createMarketContentApi(call);
const adoptionCall=async(endpoint,payload)=>{const result=await call(endpoint,payload);if(endpoint==='business-dashboard-resources/apply'||endpoint==='application-adoptions/change')library.invalidateAdoptions();return result};
const dashboard=createBusinessDashboardResourceApi(adoptionCall,createDashboardMarketJournal(localStorage,'fixture'));
const applications=createApplicationAdoptionApi(adoptionCall,'${owner}',{read:()=>localStorage.getItem('applications'),write:value=>localStorage.setItem('applications',value),clear:()=>localStorage.removeItem('applications')});
const loadApi=createIndustryLoadApi(call);
const snapshot={locale:'zh-CN',dshLocale:'zh',revision:1},runtime={t:(key,params)=>translateMessage('zh-CN',key,params),subscribe:()=>()=>{},getSnapshot:()=>snapshot};
const noWrite=()=>{throw Error('浏览目录不得执行其他写入')},skills={list:async()=>({items:[],usages:[]}),pending:()=>undefined,recoveryMessage:()=>undefined,preview:async()=>{throw Error('原生技能预览不在本夹具内')}};
function App(){
 const [state,setState]=React.useState({items:[],intents:[]}),[selected,setSelected]=React.useState(null),[spaces,setSpaces]=React.useState(null),[loads,setLoads]=React.useState(null),[destination,setDestination]=React.useState(''),[space,setSpace]=React.useState(${JSON.stringify(initialSpace)});
 const refreshScopes=React.useCallback(async()=>{setSpaces((await call('business-scopes/list',{})).items)},[]);
 const refresh=React.useCallback(async()=>{await Promise.all([refreshScopes(),loadApi.list().then(setLoads),call('fixture/space',{}).then(setSpace)])},[refreshScopes]);
 React.useEffect(()=>{void refresh()},[refresh]);
 const loadTeam=async input=>{await loadApi.create(input);await refresh()};
 const labels=spaces??[],activeLoads=loads??[];
 return <I18nProvider runtime={runtime}><BusinessScopeProvider labels={labels}><MarketLibraryProvider api={library}><MarketModuleCatalogProvider api={modules}><MarketPage visible state={state} change={setState} itemId={selected} intentId={null} open={id=>setSelected(id??null)} seed={null} clearSeed={()=>{}} contentApi={content} marketCatalogApi={catalog} dashboardResources={dashboard} refreshScopes={refreshScopes} scopesKnown={spaces!==null} skillInstallApi={skills} githubSourceApi={{pending:()=>undefined,recoveryMessage:()=>undefined}} marketPluginInstallApi={{pending:()=>undefined}} installations={{visible:false,selected:null,open:noWrite,market:()=>{}}} industryLoads={{api:loadApi,loads:activeLoads,error:undefined,save:loadTeam,recover:noWrite}} industryReview={{loads:activeLoads,upgrade:noWrite,rolesReady:true,rolesFailed:false,refreshRoles:()=>{},context:{industryRoles:[],tasks:[],plans:[]},open:()=>{}}} mine={{industryLoadsReady:loads!==null}} saveResolved={()=>{}} space={space} spaces={labels} targets={[]} planFromTemplate={noWrite} manageIndustryLoad={id=>setDestination('load '+id)} openBusiness={scope=>setDestination('scope '+scope)} update={noWrite} prepare={noWrite} capabilities={()=>{}} nativeSettings={()=>{}} nativeModels={()=>{}} openRole={noWrite} configureBinding={()=>{}} openTarget={()=>{}}/><output data-destination>{destination}</output>
 {destination.startsWith('load ')&&<section aria-label="管理应用采用"><ApplicationAdoptionPanel api={applications} loadId={destination.slice(5)} onChanged={()=>{}}/></section>}
 </MarketModuleCatalogProvider></MarketLibraryProvider></BusinessScopeProvider></I18nProvider>
}
createRoot(document.getElementById('root')).render(<App/>);`)
 const built=await build({configFile:false,root,logLevel:'silent',define:{'process.env.NODE_ENV':'"development"'},build:{write:false,minify:false,rollupOptions:{external:(id:string)=>id.startsWith('node:'),treeshake:{moduleSideEffects:false}},lib:{entry:join(temp,'fixture.tsx'),name:'RemoteModulesFixture',formats:['iife']}}})
 const chunks=(Array.isArray(built)?built:[built]).flatMap(bundle=>'output' in bundle?bundle.output:[]),script=chunks.flatMap(file=>file.type==='chunk'?[file.code]:[]).join('\n'),styles=chunks.flatMap(file=>file.type==='asset'&&file.fileName.endsWith('.css')?[file.source]:[]).join('\n')
 const browser=await loadPlaywright().chromium.launch(launchOptions());t.after(()=>browser.close())
 const page=await browser.newPage({viewport:{width:390,height:900}});page.setDefaultTimeout(8000)
 const errors:string[]=[],calls:{endpoint:string;payload:any}[]=[];page.on('pageerror',(error:Error)=>errors.push(error.message))
 let failRead=false,heldRead:Promise<void>|undefined,releaseRead:(()=>void)|undefined
 let dropDefinitionApply=false,dropLibraryInstall=false
 await page.route('**/*',async(route:any)=>{
  const url=new URL(route.request().url())
  if(url.pathname==='/')return route.fulfill({contentType:'text/html; charset=utf-8',body:'<!doctype html><meta charset="utf-8"><style>:root{font-size:20px;--teloa-font-caption:.85rem;--teloa-text:#ddd;--teloa-muted:#aaa;--teloa-border:#555;--teloa-background:#222;--teloa-surface:#333;--teloa-focus:#e9c56b;--teloa-leading-body:1.5}body{margin:16px;background:#222;color:#ddd;font-family:system-ui}button{font:inherit}'+styles+'</style><div id="root"></div><script src="/fixture.js"></script>'})
  if(url.pathname==='/fixture.js')return route.fulfill({contentType:'text/javascript',body:script})
  if(url.pathname==='/rpc'){
   const {endpoint,payload}=route.request().postDataJSON();calls.push({endpoint,payload})
   if((endpoint==='market-modules/list'||endpoint==='market-catalog/list')&&failRead)return route.fulfill({json:{ok:false,code:'teloa/storage-unavailable',message:'暂时离线'}})
   if(endpoint==='market-modules/list'||endpoint==='market-catalog/list')await heldRead
   try{
    if(endpoint==='fixture/space')return route.fulfill({json:{ok:true,value:await businessSpaces.ensurePersonal(owner)}})
    const value=endpoint==='market-catalog/ranking'?{asOf:new Date().toISOString(),entries:[]}:endpoint==='market-modules/list'?await moduleHandler(payload):endpoint.startsWith('market-library/')?await libraryHandler(endpoint,payload):endpoint.startsWith('market-catalog/')?await catalogHandler(endpoint,payload):endpoint.startsWith('business-dashboard-resources/')||endpoint==='business-configuration/prepare-market-definitions'?await dashboardHandler(endpoint,payload):endpoint==='business-scopes/list'?await scopeHandler(endpoint,payload):endpoint==='business-configuration/current'?await builderHandler(endpoint,payload):endpoint.startsWith('industry-loads/')?await loadHandler(endpoint,payload):endpoint.startsWith('application-adoptions/')?await applicationHandler(endpoint,payload,seal):await contentHandler(endpoint,payload)
    if(dropDefinitionApply&&endpoint==='business-dashboard-resources/apply'){dropDefinitionApply=false;return route.abort()}
    if(dropLibraryInstall&&endpoint==='market-library/install'){dropLibraryInstall=false;return route.abort()}
    return route.fulfill({json:{ok:true,value}})
   }catch(error){return route.fulfill({json:{ok:false,code:(error as any).code,message:(error as Error).message}})}
  }
  return route.abort()
 })
 await page.goto('http://127.0.0.1/')
 const navigation=page.getByRole('combobox',{name:'资源类型'})
 const teams=page.getByRole('region',{name:'AI 团队',exact:true}),teamCards=teams.locator('[data-module]'),teamSearch=teams.getByRole('textbox',{name:'搜索市场'})
 const teamZero=teams.locator('[data-catalog-row="example.team-0"]'),teamOne=teamCards.filter({has:page.locator('[data-catalog-row="example.team-1"]')})
 await teams.getByText('4 项业务包',{exact:true}).waitFor()
 assert.equal(await navigation.inputValue(),'teams');assert.equal(await teamCards.count(),4)
 await teamOne.getByText('来源与版本 · 2',{exact:true}).waitFor()
 assert.equal(calls.filter(row=>row.endpoint==='market-modules/list'||row.endpoint==='market-library/list').length,0,'只浏览团队不读取其他模块与个人安装记录')
 await navigation.selectOption('knowledge')
 await page.getByRole('region',{name:'知识',exact:true}).getByText('105 项资源',{exact:true}).waitFor()
 assert.equal(calls.filter(row=>row.endpoint==='market-catalog/list').length,2,'首次切换模块页不为计数再次读取目录')
 await navigation.selectOption('teams')
 await teamSearch.fill('不存在的团队 12345');await teams.getByText('没有匹配的团队。',{exact:true}).waitFor()
 assert.equal(await teamCards.count(),0)
 await teamSearch.fill('远程团队 0');assert.equal(await teamCards.count(),1)
 await teams.getByRole('group',{name:'用途分类'}).getByRole('button',{name:'办公与文档',exact:true}).click()
 await teamZero.click();await page.getByRole('dialog').waitFor()
 await page.getByRole('dialog').getByRole('button',{name:'新建团队',exact:true}).waitFor()
 await page.keyboard.press('Escape');await teams.locator('[data-catalog-row="example.team-0"]:focus').waitFor()
 assert.equal(await teamSearch.inputValue(),'远程团队 0')
 assert.equal(calls.filter(row=>row.endpoint==='market-catalog/list').length,2)
 await teamSearch.fill('');await teams.getByRole('group',{name:'用途分类'}).getByRole('button',{name:'全部',exact:true}).click()
 await navigation.selectOption('skill')
 const panel=page.getByRole('region',{name:'技能',exact:true}),cards=panel.locator('[data-module]'),search=panel.getByRole('textbox',{name:'搜索模块'})
 await panel.getByText('58 项资源',{exact:true}).waitFor();assert.equal(await cards.count(),50)
 assert.equal(calls.filter(row=>row.endpoint==='market-catalog/list').length,2)
 assert.equal(calls.filter(row=>row.endpoint==='market-modules/list').length,2)
 assert.equal(await page.getByRole('region',{name:'发现更多资源'}).count(),0)
 await panel.getByRole('button',{name:'再显示 50 项'}).click();assert.equal(await cards.count(),58)
 await search.fill('独立方法 054');assert.equal(await cards.count(),1,'搜索覆盖尚未展示的完整目录')
 await search.fill('独立方法 000');assert.equal(await cards.count(),1,'公共模块两次引用与独立目录只有一张卡片')
 await cards.first().locator('summary').click()
 assert.equal(await panel.getByRole('button',{name:'取得来源内容',exact:true}).count(),1)
 await panel.getByRole('button',{name:'查看来源与详情'}).last().click()
 await page.getByRole('dialog').getByText('独立方法 000',{exact:true}).first().waitFor()
 assert.equal(calls.filter(row=>row.endpoint==='market-catalog/list').length,2,'详情复用同一份目录')
 await page.keyboard.press('Escape');await cards.first().waitFor()
 assert.equal(await search.inputValue(),'独立方法 000');assert.equal(calls.filter(row=>row.endpoint==='market-catalog/list').length,2)
 assert.equal(await cards.first().getAttribute('open'),'','来源详情返回后仍保留展开')
 heldRead=new Promise(resolve=>{releaseRead=resolve})
 await panel.getByRole('button',{name:'取得来源内容',exact:true}).click()
 await page.getByRole('dialog').waitFor();await page.keyboard.press('Escape')
 releaseRead!();heldRead=undefined
 await panel.getByRole('button',{name:'安装此版本',exact:true}).waitFor().catch(async(error:unknown)=>{await writeFile('/tmp/teloa-market-all-failure.json',JSON.stringify({errors,html:await panel.innerHTML(),calls},null,2));throw error})
 assert.equal(await cards.count(),1);assert.equal((await library.list(owner,{})).total,0)
 await panel.getByText('资源库未安装',{exact:true}).waitFor()
 await panel.getByRole('button',{name:'安装此版本',exact:true}).click();await panel.getByText('模块已安装到个人资源库。',{exact:true}).waitFor()
 assert.equal((await library.list(owner,{})).total,1)
 await panel.getByRole('button',{name:'已安装',exact:true}).click();await search.fill('');assert.equal(await cards.count(),1)
 await panel.getByRole('button',{name:'目录',exact:true}).click();await panel.getByText('58 项资源',{exact:true}).waitFor()
 await page.getByRole('combobox',{name:'资源类型'}).selectOption('employees')
 const employees=page.getByRole('region',{name:'员工',exact:true});await employees.getByText('1 项资源',{exact:true}).waitFor()
 assert.equal(await employees.locator('[data-module]').count(),1,'派生员工与所属团队里的同一员工只显示一次')
 await page.getByRole('combobox',{name:'资源类型'}).selectOption('apps')
 const apps=page.getByRole('region',{name:'应用模块',exact:true});await apps.getByText('1 项资源',{exact:true}).waitFor()
 await page.getByRole('combobox',{name:'资源类型'}).selectOption('all')
 const all=page.getByRole('region',{name:'全部',exact:true}),allCards=all.locator('[data-module]'),allSearch=all.getByRole('textbox',{name:'搜索模块'})
 await all.getByText('174 项资源',{exact:true}).waitFor();assert.equal(await allCards.count(),50)
 assert.equal(await allCards.first().getAttribute('data-resource-type'),'teams','聚合目录仍以团队优先')
 await all.getByRole('button',{name:'再显示 50 项'}).click();assert.equal(await allCards.count(),100)
 const selectedCard=allCards.filter({hasText:'工作资料 029'});await selectedCard.locator('summary').click()
 await selectedCard.getByRole('button',{name:'查看来源与详情'}).scrollIntoViewIfNeeded()
 const returnTop=await selectedCard.evaluate((node:HTMLElement)=>node.getBoundingClientRect().top)
 await selectedCard.getByRole('button',{name:'查看来源与详情'}).click()
 await page.getByRole('dialog').waitFor();const readCounts=calls.filter(row=>row.endpoint==='market-catalog/list'||row.endpoint==='market-modules/list').length
 await page.keyboard.press('Escape');await allCards.first().waitFor()
 assert.equal(await allCards.count(),100,'详情返回保留已展开的分页范围')
 assert.equal(calls.filter(row=>row.endpoint==='market-catalog/list'||row.endpoint==='market-modules/list').length,readCounts,'全部与类型页及详情共用完整缓存')
 assert.equal(await selectedCard.getAttribute('open'),'');assert.equal(await selectedCard.getByRole('button',{name:'查看来源与详情'}).evaluate((node:HTMLElement)=>node===document.activeElement),true)
 assert.ok(Math.abs(await selectedCard.evaluate((node:HTMLElement)=>node.getBoundingClientRect().top)-returnTop)<2,'返回同一目录滚动位置')
 await allSearch.fill('工作资料 104');assert.equal(await allCards.count(),1,'全部搜索能命中远程包后续页内的资料')
 await all.getByRole('group',{name:'功能筛选'}).getByRole('button',{name:/^其他/}).click()
 await allCards.first().locator('summary').click();await all.getByRole('button',{name:'取得来源内容',exact:true}).click()
 await page.getByRole('dialog').waitFor();await page.keyboard.press('Escape')
 await all.getByRole('button',{name:'安装此版本',exact:true}).waitFor();assert.equal((await library.list(owner,{})).total,1,'取得团队包仍不安装其全部模块')
 await allSearch.fill('');await all.getByRole('group',{name:'功能筛选'}).getByRole('button',{name:'全部',exact:true}).click()
 await all.getByText('174 项资源',{exact:true}).waitFor()
 const merged=allCards.filter({hasText:'远程团队 0'}).filter({has:page.locator('[data-catalog-row="example.team-0"]')})
 assert.equal(await merged.count(),1,'导入后团队目录与本机包合并')
 const mergedKey=await merged.getAttribute('data-module'),directoryReads=calls.filter(row=>row.endpoint==='market-catalog/list'||row.endpoint==='market-modules/list').length
 await navigation.selectOption('teams')
 const mergedTeam=teamCards.filter({has:page.locator('[data-catalog-row="example.team-0"]')});await mergedTeam.getByText('来源与版本 · 2',{exact:true}).waitFor()
 assert.equal(await mergedTeam.getAttribute('data-module'),mergedKey,'团队专页使用与全部相同的固定身份')
 assert.equal(calls.filter(row=>row.endpoint==='market-catalog/list'||row.endpoint==='market-modules/list').length,directoryReads,'切换回团队专页使用已读取的目录')
 await navigation.selectOption('all')
 assert.equal(await page.evaluate(()=>document.documentElement.scrollWidth<=innerWidth),true)
 await page.evaluate(()=>window.scrollTo(0,0));await page.screenshot({path:'/tmp/teloa-market-all-acceptance.png'})
 await all.getByRole('button',{name:'已安装',exact:true}).click();assert.equal(await allCards.count(),1,'没有团队采用记录时只显示真正安装的模块')
 await all.getByRole('button',{name:'目录',exact:true}).click()

 const readsBefore=calls.filter(row=>row.endpoint==='market-content/get'||row.endpoint==='market-library/list').length
 await navigation.selectOption('business-view')
 const views=page.getByRole('region',{name:'业务视图',exact:true}),view=views.locator('[data-module]')
 await view.getByText('状态',{exact:true}).waitFor()
 await navigation.selectOption('object-type')
 const objects=page.getByRole('region',{name:'对象类型',exact:true}),object=objects.locator('[data-module]').filter({has:page.getByText('告警',{exact:true})})
 await object.getByText('告警',{exact:true}).waitFor()
 assert.equal(calls.filter(row=>row.endpoint==='market-content/get'||row.endpoint==='market-library/list').length,readsBefore)
 await object.locator('summary').click()
 await object.getByRole('button',{name:'取得来源内容',exact:true}).click()
 const details=page.getByRole('dialog')
 await details.getByRole('button',{name:'生成配置草稿'}).click()
 await details.getByRole('button',{name:'刷新预览',exact:true}).click()
 const save=details.getByRole('button',{name:'保存业务',exact:true})
 await save.waitFor()
 assert.deepEqual((await library.list(owner,{})).configurationAdoptions,[],'草案未成为团队采用')
 const libraryReadsBeforeSave=calls.filter(row=>row.endpoint==='market-library/list').length
 await save.click()
 await details.getByText('业务已保存',{exact:true}).waitFor()
 await page.keyboard.press('Escape')
 await objects.getByRole('button',{name:'已安装',exact:true}).click()
 await object.getByText('团队已采用 1.0.0',{exact:true}).waitFor()
 assert.equal(calls.filter(row=>row.endpoint==='market-library/list').length,libraryReadsBeforeSave+1)
 assert.equal((await library.list(owner,{})).total,1,'采用不产生个人库安装回执')
 if(await object.getAttribute('open')===null)await object.locator('summary').click()
 await object.getByRole('button',{name:'安装所属配置',exact:true}).click()
 await object.getByText('随配置安装到资源库',{exact:false}).waitFor()
 const installed=await library.list(owner,{})
 assert.equal(installed.total,2)
 assert.deepEqual(installed.items.filter(item=>item.kind==='business-configuration').map(item=>item.source.resourceId),['soc-overview'])
 await navigation.selectOption('business-view')
 await views.getByRole('button',{name:'已安装',exact:true}).click()
 await view.locator('summary').getByText('团队已采用 1.0.0',{exact:false}).waitFor()
 assert.equal(await view.count(),1)

 await navigation.selectOption('object-type')
 await objects.getByRole('button',{name:'目录',exact:true}).click()
 const standalone=objects.locator('[data-module]').filter({has:page.getByText('事件记录',{exact:true})})
 await standalone.locator('summary').click()
 await standalone.getByRole('button',{name:'取得来源内容',exact:true}).click()
 const installPanel=details.getByRole('region',{name:'模块安装',exact:true})
 await installPanel.getByRole('checkbox',{name:'选择全部可安装模块',exact:true}).check()
 await installPanel.getByRole('button',{name:'安装所选模块',exact:true}).click()
 const adoption=details.getByRole('region',{name:'采用业务定义',exact:true})
 const existing=(await scopes.list(owner)).find(row=>row.scope!=='general')!
 await adoption.getByRole('combobox',{name:'目标业务'}).selectOption(existing.scope)
 await adoption.getByRole('checkbox',{name:/事件记录/}).check()
 await adoption.getByRole('checkbox',{name:/事件状态/}).check()
 await adoption.getByRole('button',{name:'预览采用',exact:true}).click()
 await adoption.getByText('配置变更',{exact:true}).waitFor()
 assert.equal((await library.list(owner,{})).configurationAdoptions?.filter(row=>!row.configuration).length,0)
 dropDefinitionApply=true
 await adoption.getByRole('button',{name:'保存采用',exact:true}).click()
 await adoption.getByRole('alert').waitFor()
 await adoption.getByRole('button',{name:/核对/}).click()
 await adoption.getByText('业务已保存 · v2',{exact:true}).waitFor()
 const applies=calls.filter(row=>row.endpoint==='business-dashboard-resources/apply').slice(-2)
 assert.equal(applies[0]?.payload.requestId,applies[1]?.payload.requestId)
 await page.keyboard.press('Escape')
 await objects.getByRole('button',{name:'已安装',exact:true}).click()
 await standalone.locator('summary').getByText('团队已采用 1.0.0',{exact:false}).waitFor()
 await navigation.selectOption('business-view')
 await views.locator('[data-module]').filter({has:page.getByText('事件状态',{exact:true})}).locator('summary').getByText('团队已采用 1.0.0',{exact:false}).waitFor()

 await page.getByRole('combobox',{name:'资源类型'}).selectOption('skill')
 failRead=true;await panel.getByRole('button',{name:'刷新远程目录'}).click()
 await panel.getByRole('alert').filter({hasText:'独立资源目录读取失败'}).waitFor()
 await panel.getByRole('alert').filter({hasText:'远程模块目录读取失败'}).waitFor()
 await panel.getByText('58 项资源',{exact:true}).waitFor();await search.fill('独立方法 054');assert.equal(await cards.count(),1)
 assert.equal(await page.evaluate(()=>document.documentElement.scrollWidth<=innerWidth),true)
 await page.evaluate(()=>window.scrollTo(0,0));await page.screenshot({path:'/tmp/teloa-unified-catalog-acceptance.png'})

 assert.ok(calls.some(call=>call.endpoint==='market-catalog/add'&&call.payload.entryId==='example.team-0'))
 const officialId=(await catalog.list(actor,{kind:'solution'})).items.find(item=>item.entry.id==='example.team-0')?.addedContentId
 assert.ok(officialId,'远程团队使用浏览器已取得的固定内容')
 const officialTeam=await market.get(actor,{contentId:officialId})
 const spaces=new BusinessSpaceService(pool,identity),adopted=[]
 for(const content of [officialTeam,localTeam]){
  const space=await spaces.ensurePersonal(owner)
  adopted.push(await loads.create(owner,{requestId:randomUUID(),contentId:content.id,contentHash:content.hash,target:{kind:'existing',spaceId:space.id,expectedVersion:space.version}}))
 }
 assert.deepEqual(adopted.map(load=>load.scope),['soc','soc'])
 assert.equal((await scopes.list(owner)).filter(row=>row.scope==='soc').length,1)
 failRead=false;await page.reload()
 await teams.getByRole('button',{name:'已安装',exact:true}).click()
 await teams.getByText('2 个团队',{exact:true}).waitFor()
 const adoptedTeam=teamCards.filter({hasText:'远程团队 0'})
 assert.equal(await adoptedTeam.count(),1);await adoptedTeam.locator('summary').click()
 await adoptedTeam.getByText('远程团队 1',{exact:true}).waitFor()
 assert.equal(await adoptedTeam.getByRole('button',{name:'管理采用'}).count(),2)
 for(const load of adopted){
  await adoptedTeam.locator('li').filter({has:page.getByText(load.templateTitle,{exact:true})}).getByRole('button',{name:'管理采用'}).click()
  assert.equal(await page.locator('[data-destination]').textContent(),'load '+load.id)
 }
 await adoptedTeam.getByRole('button',{name:'打开业务'}).click();assert.equal(await page.locator('[data-destination]').textContent(),'scope soc')
 const installedKey=await adoptedTeam.getAttribute('data-module')
 await navigation.selectOption('all');await all.getByRole('button',{name:'已安装',exact:true}).click()
 const allTeams=all.locator('[data-module][data-resource-type="teams"]')
 await allTeams.filter({hasText:'远程团队 0'}).waitFor();assert.equal(await allTeams.count(),2)
 assert.equal(await allTeams.filter({hasText:'远程团队 0'}).getAttribute('data-module'),installedKey,'全部和团队专页引用同一个业务域')

 const jsonFile=(path:string,value:unknown)=>({path,bytes:Buffer.from(JSON.stringify(value))})
 const importApp=async(version:string)=>{
  const definition={...applicationDefinition(),version,companionSkills:[]},title='日志独立 '+version
  const resource={id:'logs',kind:'application',identity:definition.identity,title:definition.title,version,required:true,source:{kind:'local',path:'app.json'}}
  const manifest={format:'teloa.business-package/v5',id:'logs-app',identity:{namespace:'example.kits',name:'logs-app'},purpose:'application',title,version,
   scope:'general',domain:'security',description:'日志应用固定版本',resources:[resource],relations:[],entrypoints:[]}
  const {content}=await market.import(actor,{kind:'industry-template',requestId:randomUUID(),source:{kind:'upload',name:title},manifestPath:'teloa.json',
   files:[jsonFile('teloa.json',manifest),jsonFile('app.json',definition)],references:[]})
  return {content,manifest,resource}
 }
 const [original,updated]=await Promise.all([importApp('1.0.0'),importApp('2.0.0')])
 for(const [scope,title] of [['logs-1','日志一组'],['logs-2','日志二组']] as const){
  const manifest={...original.manifest,id:scope,identity:{namespace:'example.teams',name:scope},purpose:'team',scope,title,
   resources:[{...original.resource,id:'shared-logs',source:{kind:'public',id:'logs',version:'1.0.0'}}]}
  const {content}=await market.import(actor,{kind:'industry-template',requestId:randomUUID(),source:{kind:'upload',name:title},manifestPath:'teloa.json',
   files:[jsonFile('teloa.json',manifest)],references:[{resourceId:'shared-logs',sourceContentId:original.content.id,sourceHash:original.content.hash,sourceItemId:'directory-'+original.content.hash,sourceResourceId:'logs'}]})
  const space=await spaces.ensurePersonal(owner)
  await loads.create(owner,{requestId:randomUUID(),contentId:content.id,contentHash:content.hash,target:{kind:'existing',spaceId:space.id,expectedVersion:space.version}})
 }
 await page.reload()
 await teams.getByRole('button',{name:'已安装',exact:true}).click()
 const logTeam=teamCards.filter({has:page.getByText('日志一组',{exact:true})})
 await logTeam.locator('summary').click()
 await logTeam.getByRole('button',{name:'管理采用'}).click()
 await navigation.selectOption('apps')
 const logApp=apps.locator('[data-module]').filter({has:page.getByText('日志搜索',{exact:true})})
 await apps.getByRole('button',{name:'已安装',exact:true}).click()
 await logApp.locator('summary').getByText('团队已采用 1.0.0',{exact:true}).waitFor()
 await apps.getByRole('button',{name:'目录',exact:true}).click()
 if(await logApp.getAttribute('open')===null)await logApp.locator('summary').click()
 const updatedSource=logApp.locator('li').filter({has:page.getByText(updated.manifest.title,{exact:true})})
 await updatedSource.getByRole('button',{name:'安装此版本',exact:true}).click()
 await apps.getByText('模块已安装到个人资源库。',{exact:true}).waitFor()
 await apps.getByRole('button',{name:'已安装',exact:true}).click()

 const manageApps=page.getByRole('region',{name:'管理应用采用'})
 await manageApps.getByText('应用采用版本',{exact:true}).click()
 await manageApps.getByText('查找已安装版本',{exact:true}).click()
 await manageApps.getByRole('combobox',{name:'选择采用版本'}).selectOption({label:'日志搜索 · 2.0.0'})
 await manageApps.getByRole('button',{name:'预览所选变更（1）'}).click()
 const adoptionReads=()=>calls.filter(row=>row.endpoint==='market-library/list'||row.endpoint==='market-modules/list'||row.endpoint==='market-catalog/list').length
 const beforeChange=adoptionReads()
 await manageApps.getByRole('checkbox',{name:/确认应用以上版本/}).check()
 await manageApps.getByRole('button',{name:'确认采用',exact:true}).click()
 if(await logApp.getAttribute('open')===null)await logApp.locator('summary').click()
 const uses=logApp.getByRole('list',{name:'采用此资源的团队'})
 await uses.getByText('日志一组 · 采用版本 2.0.0',{exact:true}).waitFor()
 await uses.getByText('日志二组 · 采用版本 1.0.0',{exact:true}).waitFor()
 assert.equal(await logApp.count(),1)
 assert.equal(adoptionReads(),beforeChange+1,'采用只重新读取安装和采用列表')
 assert.equal(calls.filter(row=>row.endpoint==='market-library/list').at(-1)?.payload.limit,1,'缓存有效时仅读取采用摘要所在的首批')
 assert.deepEqual((await library.list(owner,{})).moduleAdoptions?.filter(a=>a.kind==='application').map(a=>[a.scope,a.version,a.source.contentId]),[
  ['logs-1','2.0.0',updated.content.id],['logs-2','1.0.0',original.content.id],
 ])
 assert.deepEqual((await library.list(randomUUID(),{})).moduleAdoptions,[])

 await manageApps.getByText('应用版本切换历史',{exact:true}).click()
 await manageApps.getByRole('button',{name:'预览恢复此批次'}).click()
 await manageApps.getByRole('checkbox',{name:/确认应用以上版本/}).check()
 await manageApps.getByRole('button',{name:'确认采用',exact:true}).click()
 await uses.getByText('日志一组 · 采用版本 1.0.0',{exact:true}).waitFor()
 assert.equal(await uses.getByText('日志一组 · 采用版本 2.0.0',{exact:true}).count(),0)
 await logApp.locator('summary').getByText(/已安装版本：2\.0\.0.*团队已采用 1\.0\.0/).waitFor()
 assert.equal(await page.evaluate(()=>document.documentElement.scrollWidth<=innerWidth),true)

 const ledgerDir=new URL('../../../tests/fixtures/业务定制层/AppSec/',import.meta.url)
 const originalLedger=JSON.parse(await readFile(new URL('teloa.json',ledgerDir),'utf8'))
 const ledgerResources=originalLedger.resources.map((resource:{id:string;source:{path:string}})=>({...resource,identity:{namespace:'example.appsec',name:resource.id}}))
 const knowledgeId='triage-guide',knowledgeIdentity={namespace:'example.appsec',name:knowledgeId},knowledgeTitle='漏洞复核手册'
 const loadLedger=async(version:string,withDefinitions:boolean)=>{
  const id=withDefinitions?'appsec-ledger':'appsec-guides'
  const knowledge={id:knowledgeId,kind:'knowledge',identity:knowledgeIdentity,title:knowledgeTitle,version,required:true,source:{kind:'local',path:'guide.md'}}
  const manifest={...originalLedger,format:'teloa.business-package/v5',id,purpose:'team',identity:{namespace:'example.appsec',name:id},
   version,resources:[...(withDefinitions?ledgerResources:[]),knowledge],entrypoints:withDefinitions?originalLedger.entrypoints:[]}
  const files=withDefinitions?await Promise.all(ledgerResources.map(async(resource:{source:{path:string}})=>({
   path:resource.source.path,bytes:await readFile(new URL(resource.source.path,ledgerDir)),
  }))):[]
  const {content}=await market.import(actor,{kind:'industry-template',requestId:randomUUID(),source:{kind:'upload',name:id},manifestPath:'teloa.json',
   files:[jsonFile('teloa.json',manifest),{path:'guide.md',bytes:Buffer.from('# '+knowledgeTitle+' '+version)},...files],references:[]})
  const space=await spaces.ensurePersonal(owner)
  const load=await loads.create(owner,{requestId:randomUUID(),contentId:content.id,contentHash:content.hash,target:{kind:'existing',spaceId:space.id,expectedVersion:space.version}})
  return {content,load,item:load.items.find(row=>row.localId===knowledgeId)!}
 }
 const oldGuide=await loadLedger('1.0.0',true),newGuide=await loadLedger('2.0.0',false)
 const packageUses=async()=>(await library.list(owner,{})).moduleAdoptions!.filter(row=>row.scope==='AppSec')
 const beforeKnowledge=await packageUses()
 assert.equal(beforeKnowledge.some(row=>row.kind==='knowledge'),false)
 const declaredAction=beforeKnowledge.find(row=>row.kind==='business-action')!
 assert.deepEqual(declaredAction.source,{contentId:oldGuide.content.id,contentHash:oldGuide.content.hash,resourceId:'open-fix-ticket'})
 assert.equal(declaredAction.version,'1.0.1')
 const templateDefinitions=new BusinessDefinitionSourceReader(market,loads,{activeSourceIds})
 const local=new BusinessLocalDefinitionService(pool,identity,async(db,who,scope)=>new Map(
  (await templateDefinitions.forScope(db,who,scope)).flatMap(bundle=>bundle.actions.map(({definition})=>['action\0'+definition.id,definition.version])),
 ))
 const definitions=new BusinessDefinitionSourceReader(market,loads,{activeSourceIds},local)
 const ledger=new BusinessLedgerService(pool,identity,definitions)
 const ledgerHandler=createBusinessDefinitionHandler(owner,scopeIds,async()=>ledger)
 const viewOfVulnerability=await ledgerHandler('business-definitions/ledger',{scope:'AppSec',objectType:'vulnerability'})
 assert.deepEqual((viewOfVulnerability as Awaited<ReturnType<typeof ledger.read>>).blocks[0]?.defaultAction,
  {actionId:'open-fix-ticket',title:'开一张修复工单',targetKind:'work-template',available:true})

 const reference=new IndustryReferenceCatalog(pool,market,loads),resources=new ResourceService(pool,reference,identity)
 const knowledge=new IndustryKnowledgeService(pool,identity,loads,reference,resources),adoptionService=new KnowledgeAdoptionService(pool,resources,identity,async()=>seal)
 const appsec={...actor,scopeIds:['AppSec']}
 const prepareKnowledge=({load,item}:typeof oldGuide)=>knowledge.instantiate(owner,{requestId:randomUUID(),loadId:load.id,itemInstanceId:item.instanceId})
 await prepareKnowledge(oldGuide)
 const {resource:nextGuide}=await prepareKnowledge(newGuide)
 const source={kind:'select' as const,changes:[{loadId:oldGuide.load.id,itemInstanceId:oldGuide.item.instanceId,targetResourceId:nextGuide!.id}]}
 const previewGuide=await adoptionService.preview(appsec,{source})
 await adoptionService.change(appsec,{requestId:randomUUID(),source,expectedImpactDigest:previewGuide.impactDigest})
 await loads.unload(owner,{requestId:randomUUID(),loadId:newGuide.load.id,expectedMappingHash:newGuide.load.mappingHash})
 const activeGuide=(await packageUses()).filter(row=>row.kind==='knowledge')
 assert.deepEqual(activeGuide.map(row=>[row.itemInstanceId,row.version,row.source.contentId]),[[oldGuide.item.instanceId,'2.0.0',newGuide.content.id]])
 await page.reload()
 await navigation.selectOption('knowledge')
 const knowledgePanel=page.getByRole('region',{name:'知识',exact:true}),guideCard=knowledgePanel.locator('[data-module]').filter({hasText:knowledgeTitle})
 await knowledgePanel.getByRole('button',{name:'已安装',exact:true}).click()
 await guideCard.locator('summary').getByText('团队已采用 2.0.0',{exact:true}).waitFor()
 await guideCard.locator('summary').click()
 const guideUses=guideCard.getByRole('list',{name:'采用此资源的团队'})
 await guideUses.waitFor()
 assert.match(await guideUses.innerText(),/^应用安全(?:台账)? · 采用版本 2\.0\.0$/)
 await resources.withdraw(appsec,{resourceId:nextGuide!.id,expectedVersion:nextGuide!.version})
 await knowledgePanel.getByRole('button',{name:'刷新安装记录'}).click()
 await guideUses.getByText(/采用版本 2\.0\.0 · 资料已撤回/).waitFor()
 const installedGuide=await library.install(owner,{requestId:randomUUID(),contentId:newGuide.content.id,contentHash:newGuide.content.hash,resourceIds:[knowledgeId]})
 await knowledgePanel.getByRole('button',{name:'刷新安装记录'}).click()
 await guideCard.locator('summary').getByText(/已安装版本：2\.0\.0/).waitFor()
 const listReads=calls.filter(row=>row.endpoint==='market-library/list').length
 await guideCard.getByText('加入业务资料',{exact:true}).click()
 const guidePreparation=guideCard.getByRole('region',{name:'加入业务资料'})
 await guidePreparation.getByLabel('目标业务').selectOption('AppSec')
 await guidePreparation.getByRole('button',{name:'加入所选资料'}).click()
 await guidePreparation.getByText(/1 项知识的加入记录已确认/).waitFor()
 assert.equal((await pool.query('select 1 from teloa_market_knowledge_versions where owner_id=$1 and scope=$2 and library_entry_id=$3',
  [owner,'AppSec',installedGuide.resources[0]!.entry.id])).rowCount,1)
 assert.equal(calls.filter(row=>row.endpoint==='market-library/list').length,listReads)

 await navigation.selectOption('business-action')
 const actionsPanel=page.getByRole('region',{name:'业务动作',exact:true}),actionCard=actionsPanel.locator('[data-module]').filter({hasText:'开一张修复工单'})
 await actionsPanel.getByRole('button',{name:'已安装',exact:true}).click()
 await actionCard.locator('summary').getByText('团队已采用 1.0.1',{exact:true}).waitFor()
 await actionCard.locator('summary').click()
 await actionCard.getByRole('button',{name:'安装此版本',exact:true}).click()
 await actionCard.locator('summary').getByText(/已安装版本：1\.0\.1/).waitFor()

 const {localized:_,...actionBody}=JSON.parse(await readFile(new URL('actions/open-fix-ticket.json',ledgerDir),'utf8'))
 const draft=await local.draft(appsec,{scope:'AppSec',kind:'action',requestId:randomUUID(),definition:{...actionBody,title:'本地修复工单',version:'2.0.0'}})
 const trial=await new BusinessDefinitionPreviewService(pool,identity,local,definitions,ledger).preview(appsec,{draftId:draft.id})
 await local.apply(appsec,{requestId:randomUUID(),draftId:draft.id,expectedDefinitionHash:draft.definitionHash,expectedCurrentVersion:0,previewReceipt:trial.receipt})
 const customized=await ledger.read(appsec,{scope:'AppSec',objectType:'vulnerability'})
 assert.equal(customized.blocks[0]?.defaultAction?.title,'本地修复工单')
 await actionsPanel.getByRole('button',{name:'刷新安装记录'}).click()
 await actionCard.locator('summary').getByText('已安装版本：1.0.1',{exact:true}).waitFor()
 await local.revert(appsec,{requestId:randomUUID(),scope:'AppSec',kind:'action',localId:actionBody.id,target:{kind:'template'},expectedCurrentVersion:1})
 await actionsPanel.getByRole('button',{name:'刷新安装记录'}).click()
 await actionCard.locator('summary').getByText(/团队已采用 1\.0\.1/).waitFor()

 await loads.unload(owner,{requestId:randomUUID(),loadId:oldGuide.load.id,expectedMappingHash:oldGuide.load.mappingHash})
 await actionsPanel.getByRole('button',{name:'刷新安装记录'}).click()
 await actionCard.locator('summary').getByText('已安装版本：1.0.1',{exact:true}).waitFor()
 assert.deepEqual(await packageUses(),[])

 await navigation.selectOption('all')
 await all.getByRole('button',{name:'目录',exact:true}).click()
 await allSearch.fill('工作资料 104')
 await all.getByRole('button',{name:'批量安装',exact:true}).click()
 const batch=all.getByRole('group',{name:'批量安装',exact:true})
 const knowledgeCard=allCards.filter({has:page.getByText('工作资料 104',{exact:true})})
 if(await knowledgeCard.getAttribute('open')===null)await knowledgeCard.locator('summary').click()
 await knowledgeCard.getByRole('checkbox',{name:/选择 工作资料 104/}).check()
 await allSearch.fill('日志搜索')
 const appCard=allCards.filter({has:page.getByText('日志搜索',{exact:true})})
 if(await appCard.getAttribute('open')===null)await appCard.locator('summary').click()
 await appCard.getByRole('checkbox',{name:/选择 日志搜索 1\.0\.0 日志独立 1\.0\.0/}).check()
 await batch.getByText('已选模块 · 2',{exact:true}).click()
 await batch.getByText(/工作资料 104 · 1\.0\.0/).waitFor()
 await batch.getByText(/日志搜索 · 1\.0\.0 · 日志独立 1\.0\.0/).waitFor()
 const beforeBatch=await library.list(owner,{}),beforeInstallReads=adoptionReads()
 dropLibraryInstall=true
 await batch.getByRole('button',{name:'安装所选模块',exact:true}).click()
 await all.getByRole('button',{name:'重试原安装请求',exact:true}).waitFor()
 assert.equal(adoptionReads(),beforeInstallReads,'选取、筛选和安装不重复读取目录或资源库')
 const pending=await page.evaluate(()=>JSON.parse(localStorage.getItem('install')!))
 assert.deepEqual(pending.targets.map((target:any)=>target.contentId).sort(),[officialTeam.id,original.content.id].sort())
 const afterBatch=await library.list(owner,{})
 assert.equal(afterBatch.total,beforeBatch.total+2)
 assert.deepEqual(afterBatch.moduleAdoptions,beforeBatch.moduleAdoptions)
 assert.deepEqual(afterBatch.configurationAdoptions,beforeBatch.configurationAdoptions)
 await page.reload()
 await navigation.selectOption('all')
 await all.getByRole('button',{name:'重试原安装请求',exact:true}).click()
 await all.getByText('所选模块已安装到个人资源库。',{exact:true}).waitFor()
 const installs=calls.filter(row=>row.endpoint==='market-library/install').slice(-2)
 assert.deepEqual(installs.map(row=>row.payload),[pending,pending])
 assert.equal(await page.evaluate(()=>localStorage.getItem('install')),null)
 assert.deepEqual(await library.list(owner,{}),afterBatch)
 await all.getByRole('button',{name:'已安装',exact:true}).click()
 await allSearch.fill('工作资料 104')
 await knowledgeCard.locator('summary').getByText('已安装版本：1.0.0',{exact:true}).waitFor()
 await allSearch.fill('日志搜索')
 await appCard.locator('summary').getByText(/已安装版本：.*1\.0\.0/).waitFor()

 for(const load of adopted)await loads.unload(owner,{requestId:randomUUID(),loadId:load.id,expectedMappingHash:load.mappingHash})
 await page.reload()
 await teamZero.click()
 const archived=page.getByRole('dialog')
 await archived.getByRole('button',{name:'打开归档团队',exact:true}).click()
 assert.equal(await page.locator('[data-destination]').textContent(),'scope soc')
 assert.equal(await archived.getByRole('button',{name:'新建团队',exact:true}).count(),0)
 await archived.getByRole('button',{name:'为原团队准备资源',exact:true}).click()
 const confirmation=archived.getByRole('region',{name:'加载模板',exact:true})
 await confirmation.getByText(/沿用归档团队的身份和历史/).waitFor()
 const [prepared]=await Promise.all([page.waitForResponse((response:any)=>response.request().postDataJSON()?.endpoint==='industry-loads/create'),
  confirmation.getByRole('button',{name:'为原团队准备资源',exact:true}).click()])
 const preparation=await prepared.json();assert.equal(preparation.ok,true,preparation.message)
 assert.equal(calls.filter(row=>row.endpoint==='industry-loads/create').at(-1)?.payload.teamIntent,'prepare-archived')
 assert.equal(preparation.value.scope,'soc');assert.notEqual(preparation.value.id,adopted[0]!.id)
 assert.equal((await scopes.list(owner)).find(label=>label.scope==='soc')?.workState,'archived')
 assert.equal((await scopes.list(owner)).filter(label=>label.scope==='soc').length,1)
 assert.deepEqual(errors,[])
})
