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
import {BusinessScopeService,initializeTeloaDatabase,listMarketConfigurationAdoptions} from '../src/index.ts'
import {businessDashboardRuntime} from './fixtures/business-dashboard-runtime.ts'
import {OfficialCatalogService} from '../src/market/official-catalog.ts'
import {MarketLibraryService} from '../src/market/library.ts'
import {createMarketLibraryHandler} from '../../harness-dsh/src/market-library.ts'
import {createMarketContentHandler,encodeReceipt} from '../../harness-dsh/src/market-content.ts'
import {createMarketCatalogHandler} from '../../harness-dsh/src/market-catalog.ts'
import {createMarketModuleCatalogHandler} from '../../harness-dsh/src/market-module-catalog.ts'
import {createBusinessDashboardResourceHandler} from '../../harness-dsh/src/business-dashboard-resource.ts'
import {createBusinessScopeHandler} from '../../harness-dsh/src/business-scopes.ts'
import {createBusinessBuilderHandler} from '../../harness-dsh/src/business-builder.ts'
import {unifiedMarketSnapshot,unifiedUpstreamEntry} from './fixtures/unified-market-snapshot.ts'
import {adoptRemoteUpstreamEntries} from '../src/market/official-upstream.ts'
// @ts-expect-error 本工作树的真实浏览器驱动。
import {loadPlaywright,launchOptions} from '../../client/ui-workbench/tests/fixtures/load-playwright.mjs'

test('完整市场页：全部与类型页共用索引，延迟导入去重、返回分页与滚动、安装隔离及窄屏',{timeout:90000},async t=>{
 useLocalContainerRuntime();adoptRemoteUpstreamEntries([unifiedUpstreamEntry()])
 const root=fileURLToPath(new URL('../../../',import.meta.url)),client=fileURLToPath(new URL('../../client/ui-workbench/src/client/',import.meta.url)),temp=await mkdtemp(join(root,'.runtime-remote-modules-'))
 t.after(()=>rm(temp,{recursive:true,force:true}))
 const container=await new PostgreSqlContainer('postgres@sha256:18cfe3ef5e6815560c98237d6216d1e5119702fb0f3894c8785dd58b8bbe5d73').start(),pool=new Pool({connectionString:container.getConnectionUri()})
 t.after(async()=>{await pool.end();await container.stop()});await initializeTeloaDatabase(pool)
 const owner=randomUUID(),identity={id:randomUUID,now:()=>new Date().toISOString()},dashboard=businessDashboardRuntime(pool,identity),market=dashboard.market
 const library=new MarketLibraryService(pool,market,identity,listMarketConfigurationAdoptions),catalog=new OfficialCatalogService(market,unifiedMarketSnapshot({dashboard:true,definitions:true}))
 const scopes=new BusinessScopeService(pool),scopeIds=async()=>(await scopes.list(owner)).map(scope=>scope.scope).filter(scope=>scope!=='general')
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
import {createDashboardMarketJournal} from '${client}business-dashboard-market-journal.ts';
import {MarketPage} from '${client}MarketPage.tsx';import {BusinessScopeProvider} from '${client}business-scope-context.tsx';
import {I18nProvider} from '${client}i18n/provider.tsx';import {translateMessage} from '${client}i18n/messages.ts';
const call=async(endpoint,payload)=>{const response=await fetch('/rpc',{method:'POST',body:JSON.stringify({endpoint,payload})});const result=await response.json();if(!result.ok)throw Object.assign(Error(result.message),{code:result.code,rejected:true});return result.value};
const library=createMarketLibraryApi(call,{read:()=>localStorage.getItem('install'),write:value=>localStorage.setItem('install',value),clear:()=>localStorage.removeItem('install')}),modules=createMarketModuleCatalogApi(call),catalog=createMarketCatalogApi(call),content=createMarketContentApi(call);
const dashboard=createBusinessDashboardResourceApi(async(endpoint,payload)=>{const result=await call(endpoint,payload);if(endpoint==='business-dashboard-resources/apply')library.invalidateConfigurationAdoptions();return result},createDashboardMarketJournal(localStorage,'fixture'));
const snapshot={locale:'zh-CN',dshLocale:'zh',revision:1},runtime={t:(key,params)=>translateMessage('zh-CN',key,params),subscribe:()=>()=>{},getSnapshot:()=>snapshot};
const noWrite=()=>{throw Error('浏览目录不得执行其他写入')},skills={list:async()=>({items:[],usages:[]}),pending:()=>undefined,recoveryMessage:()=>undefined,preview:async()=>{throw Error('原生技能预览不在本夹具内')}};
function App(){
 const [state,setState]=React.useState({items:[],intents:[]}),[selected,setSelected]=React.useState(null),[spaces,setSpaces]=React.useState([]);
 const refreshScopes=React.useCallback(async()=>{setSpaces((await call('business-scopes/list',{})).items)},[]);
 return <I18nProvider runtime={runtime}><BusinessScopeProvider labels={spaces}><MarketLibraryProvider api={library}><MarketModuleCatalogProvider api={modules}><MarketPage visible navigationState={{category:'skill'}} state={state} change={setState} itemId={selected} intentId={null} open={id=>setSelected(id??null)} seed={null} clearSeed={()=>{}} contentApi={content} marketCatalogApi={catalog} dashboardResources={dashboard} refreshScopes={refreshScopes} skillInstallApi={skills} githubSourceApi={{pending:()=>undefined,recoveryMessage:()=>undefined}} marketPluginInstallApi={{pending:()=>undefined}} installations={{visible:false,selected:null,open:noWrite,market:()=>{}}} industryLoads={{loads:[],error:undefined,save:noWrite,recover:noWrite}} industryReview={{loads:[],upgrade:noWrite,rolesReady:true,rolesFailed:false,refreshRoles:()=>{},context:{industryRoles:[],tasks:[],plans:[]},open:()=>{}}} mine={{industryLoadsReady:true}} saveResolved={()=>{}} spaces={spaces} targets={[]} planFromTemplate={noWrite} manageIndustryLoad={noWrite} update={noWrite} prepare={noWrite} capabilities={()=>{}} nativeSettings={()=>{}} nativeModels={()=>{}} openRole={noWrite} configureBinding={()=>{}} openTarget={()=>{}}/></MarketModuleCatalogProvider></MarketLibraryProvider></BusinessScopeProvider></I18nProvider>
}
createRoot(document.getElementById('root')).render(<App/>);`)
 const built=await build({configFile:false,root,logLevel:'silent',define:{'process.env.NODE_ENV':'"development"'},build:{write:false,minify:false,rollupOptions:{external:(id:string)=>id.startsWith('node:'),treeshake:{moduleSideEffects:false}},lib:{entry:join(temp,'fixture.tsx'),name:'RemoteModulesFixture',formats:['iife']}}})
 const chunks=(Array.isArray(built)?built:[built]).flatMap(bundle=>'output' in bundle?bundle.output:[]),script=chunks.flatMap(file=>file.type==='chunk'?[file.code]:[]).join('\n'),styles=chunks.flatMap(file=>file.type==='asset'&&file.fileName.endsWith('.css')?[file.source]:[]).join('\n')
 const browser=await loadPlaywright().chromium.launch(launchOptions());t.after(()=>browser.close())
 const page=await browser.newPage({viewport:{width:390,height:900}});page.setDefaultTimeout(8000)
 const errors:string[]=[],calls:{endpoint:string;payload:any}[]=[];page.on('pageerror',(error:Error)=>errors.push(error.message))
 let failRead=false,heldRead:Promise<void>|undefined,releaseRead:(()=>void)|undefined
 let dropDefinitionApply=false
 await page.route('**/*',async(route:any)=>{
  const url=new URL(route.request().url())
  if(url.pathname==='/')return route.fulfill({contentType:'text/html; charset=utf-8',body:'<!doctype html><meta charset="utf-8"><style>:root{font-size:20px;--teloa-font-caption:.85rem;--teloa-text:#ddd;--teloa-muted:#aaa;--teloa-border:#555;--teloa-background:#222;--teloa-surface:#333;--teloa-focus:#e9c56b;--teloa-leading-body:1.5}body{margin:16px;background:#222;color:#ddd;font-family:system-ui}button{font:inherit}'+styles+'</style><div id="root"></div><script src="/fixture.js"></script>'})
  if(url.pathname==='/fixture.js')return route.fulfill({contentType:'text/javascript',body:script})
  if(url.pathname==='/rpc'){
   const {endpoint,payload}=route.request().postDataJSON();calls.push({endpoint,payload})
   if((endpoint==='market-modules/list'||endpoint==='market-catalog/list')&&failRead)return route.fulfill({json:{ok:false,code:'teloa/storage-unavailable',message:'暂时离线'}})
   if(endpoint==='market-modules/list'||endpoint==='market-catalog/list')await heldRead
   try{
    const value=endpoint==='market-catalog/ranking'?{asOf:new Date().toISOString(),entries:[]}:endpoint==='market-modules/list'?await moduleHandler(payload):endpoint.startsWith('market-library/')?await libraryHandler(endpoint,payload):endpoint.startsWith('market-catalog/')?await catalogHandler(endpoint,payload):endpoint.startsWith('business-dashboard-resources/')||endpoint==='business-configuration/prepare-market-definitions'?await dashboardHandler(endpoint,payload):endpoint==='business-scopes/list'?await scopeHandler(endpoint,payload):endpoint==='business-configuration/current'?await builderHandler(endpoint,payload):await contentHandler(endpoint,payload)
    if(dropDefinitionApply&&endpoint==='business-dashboard-resources/apply'){dropDefinitionApply=false;return route.abort()}
    return route.fulfill({json:{ok:true,value}})
   }catch(error){return route.fulfill({json:{ok:false,code:(error as any).code,message:(error as Error).message}})}
  }
  return route.abort()
 })
 await page.goto('http://127.0.0.1/')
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
 await all.getByText('174 项资源',{exact:true}).waitFor();assert.equal(await allCards.filter({hasText:'远程团队 0'}).filter({has:page.locator('[data-catalog-row="example.team-0"]')}).count(),1,'导入后团队目录与本机包合并')
 assert.equal(await page.evaluate(()=>document.documentElement.scrollWidth<=innerWidth),true)
 await page.evaluate(()=>window.scrollTo(0,0));await page.screenshot({path:'/tmp/teloa-market-all-acceptance.png'})
 await all.getByRole('button',{name:'已安装',exact:true}).click();assert.equal(await allCards.count(),1,'没有团队采用记录时只显示真正安装的模块')
 await all.getByRole('button',{name:'目录',exact:true}).click()

 const navigation=page.getByRole('combobox',{name:'资源类型'})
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
 assert.deepEqual(errors,[])
})
