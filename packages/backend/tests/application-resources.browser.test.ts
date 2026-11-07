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
import {MarketContentStore,initializeMarketContents} from '../src/market/content-store.ts'
import {MarketLibraryService} from '../src/market/library.ts'
import {createMarketLibraryHandler} from '../../harness-dsh/src/market-library.ts'
import {createMarketContentHandler} from '../../harness-dsh/src/market-content.ts'
import {createMarketContentApi} from '../../client/ui-workbench/src/client/market-content-api.ts'
import {applicationPackage} from './fixtures/application-package.ts'
// @ts-expect-error 本工作树的真实浏览器驱动。
import {loadPlaywright,launchOptions} from '../../client/ui-workbench/tests/fixtures/load-playwright.mjs'

test('真实应用目录、定义预览与配套技能选装：安装状态独立、MCP 未发现提示和窄屏布局',{timeout:90000},async t=>{
 useLocalContainerRuntime()
 const root=fileURLToPath(new URL('../../../',import.meta.url)),client=fileURLToPath(new URL('../../client/ui-workbench/src/client/',import.meta.url)),temp=await mkdtemp(join(root,'.runtime-application-resources-'))
 t.after(()=>rm(temp,{recursive:true,force:true}))
 const container=await new PostgreSqlContainer('postgres@sha256:18cfe3ef5e6815560c98237d6216d1e5119702fb0f3894c8785dd58b8bbe5d73').start(),pool=new Pool({connectionString:container.getConnectionUri()})
 t.after(async()=>{await pool.end();await container.stop()});await initializeMarketContents(pool)
 const owner=randomUUID(),identity={id:randomUUID,now:()=>new Date().toISOString()},market=new MarketContentStore(pool,identity),library=new MarketLibraryService(pool,market,identity)
 for(const pack of [applicationPackage(),applicationPackage({mcp:true,packageId:'remote-kit',skill:false})])await market.import({ownerId:owner,kind:'human'},{kind:'industry-template',requestId:randomUUID(),source:{kind:'upload',name:'应用定义'},manifestPath:'teloa.json',files:pack.files,references:[]})
 const contentHandler=createMarketContentHandler(owner,async()=>({import:(actor,input)=>market.import(actor,input),get:(actor,input)=>market.get(actor,input),getImport:(actor,input)=>market.getImport(actor,input),list:(actor,input)=>market.list(actor,input),importGithub:async()=>assert.fail('不访问外网'),importGithubSkill:async()=>assert.fail('不访问外网')})),libraryHandler=createMarketLibraryHandler(owner,async()=>library)
 const items=await createMarketContentApi(contentHandler).list()
 await writeFile(join(temp,'fixture.tsx'),`import React from 'react';import {createRoot} from 'react-dom/client';
import {MarketLibraryProvider,MarketLibraryInstall} from '${client}MarketLibraryInstall.tsx';import {createMarketLibraryApi} from '${client}market-library-api.ts';import {createMarketContentApi} from '${client}market-content-api.ts';
import {MarketModuleDirectory} from '${client}MarketModuleDirectory.tsx';import {MarketModuleNavigation} from '${client}MarketModuleNavigation.tsx';import {marketModuleType} from '${client}market-module-index.ts';import {IndustryContents} from '${client}IndustryContents.tsx';
import {I18nProvider} from '${client}i18n/provider.tsx';import {translateMessage} from '${client}i18n/messages.ts';
const call=async(endpoint,payload)=>{const response=await fetch('/rpc',{method:'POST',body:JSON.stringify({endpoint,payload})});const result=await response.json();if(!result.ok)throw Object.assign(Error(result.message),{code:result.code,rejected:true});return result.value};
const library=createMarketLibraryApi(call,{read:()=>localStorage.getItem('install'),write:value=>localStorage.setItem('install',value),clear:()=>localStorage.removeItem('install')}),content=createMarketContentApi(call),items=${JSON.stringify(items)};
const snapshot={locale:'zh-CN',dshLocale:'zh',revision:1},runtime={t:(key,params)=>translateMessage('zh-CN',key,params),subscribe:()=>()=>{},getSnapshot:()=>snapshot};
function App(){const [kind,setKind]=React.useState('apps'),[query,setQuery]=React.useState(''),[selected,setSelected]=React.useState(),[error,setError]=React.useState('');const type=marketModuleType(kind);const open=async id=>{try{setSelected(await content.hydrate(items.find(item=>item.id===id||item.contentStorage.contentId===id)))}catch(e){setError(e.message)}};return <I18nProvider runtime={runtime}><MarketLibraryProvider api={library}><MarketModuleNavigation kind={kind} select={value=>{setKind(value);setQuery('')}}/>{error&&<p role="alert">{error}</p>}{type&&<MarketModuleDirectory type={type} items={items} query={query} onQueryChange={setQuery} open={open} openContent={open}/>}<div data-detail>{selected&&<><h2>{selected.title}</h2><MarketLibraryInstall contentId={selected.contentStorage.contentId} contentHash={selected.packageContent.hash}/><IndustryContents manifest={selected.manifest} content={selected.packageContent} persisted/></>}</div></MarketLibraryProvider></I18nProvider>}
createRoot(document.getElementById('root')).render(<App/>);`)
 const built=await build({configFile:false,root,logLevel:'silent',define:{'process.env.NODE_ENV':'"development"'},build:{write:false,minify:false,rollupOptions:{external:(id:string)=>id.startsWith('node:'),treeshake:{moduleSideEffects:false}},lib:{entry:join(temp,'fixture.tsx'),name:'ApplicationResourcesFixture',formats:['iife']}}})
 const chunks=(Array.isArray(built)?built:[built]).flatMap(bundle=>'output' in bundle?bundle.output:[]),script=chunks.flatMap(file=>file.type==='chunk'?[file.code]:[]).join('\n'),styles=chunks.flatMap(file=>file.type==='asset'&&file.fileName.endsWith('.css')?[file.source]:[]).join('\n')
 const browser=await loadPlaywright().chromium.launch(launchOptions());t.after(()=>browser.close())
 const page=await browser.newPage({viewport:{width:390,height:900}});page.setDefaultTimeout(8000)
 const errors:string[]=[],calls:string[]=[];page.on('pageerror',(error:Error)=>errors.push(error.message))
 await page.route('**/*',async(route:any)=>{
  const url=new URL(route.request().url())
  if(url.pathname==='/')return route.fulfill({contentType:'text/html; charset=utf-8',body:'<!doctype html><meta charset="utf-8"><style>:root{font-size:20px;--teloa-font-caption:.85rem;--teloa-text:#ddd;--teloa-muted:#aaa;--teloa-border:#555;--teloa-background:#222;--teloa-surface:#333;--teloa-focus:#e9c56b;--teloa-leading-body:1.5}body{margin:16px;background:#222;color:#ddd;font-family:system-ui}button{font:inherit}'+styles+'</style><div id="root"></div><script src="/fixture.js"></script>'})
  if(url.pathname==='/fixture.js')return route.fulfill({contentType:'text/javascript',body:script})
  if(url.pathname==='/rpc'){
   const {endpoint,payload}=route.request().postDataJSON();calls.push(endpoint)
   try{return route.fulfill({json:{ok:true,value:await(endpoint.startsWith('market-library/')?libraryHandler(endpoint,payload):contentHandler(endpoint,payload))}})}catch(error){return route.fulfill({json:{ok:false,code:(error as any).code,message:(error as Error).message}})}
  }
  return route.abort()
 })
 await page.goto('http://127.0.0.1/')
 const apps=page.getByRole('region',{name:'应用模块',exact:true});await apps.getByText('2 项资源',{exact:true}).waitFor()
 const logs=apps.locator('[data-module]').filter({hasText:'日志搜索'});await logs.locator('summary').click()
 await logs.getByRole('button',{name:'安装此版本',exact:true}).click();await logs.getByText('已安装到资源库',{exact:false}).waitFor()
 assert.equal((await library.list(owner,{kind:'application'})).total,1);assert.equal((await library.list(owner,{kind:'skill'})).total,0)
 await logs.getByRole('button',{name:'查看来源与详情'}).click()
 const detail=page.locator('[data-detail]'),definition=detail.getByRole('region',{name:'应用定义'});await definition.getByText('读取（作者标注）',{exact:false}).waitFor()
 await definition.getByText('查看调用参数',{exact:true}).click();await definition.getByText('search · POST /search',{exact:true}).waitFor()
 await definition.getByText('Bearer 令牌',{exact:true}).waitFor();await definition.getByText('example.skills/investigate · v2.0.0',{exact:true}).waitFor()
 await definition.getByText('安装定义后仍需配置连接、调用身份和工具授权。',{exact:true}).waitFor()
 const install=detail.getByRole('region',{name:'模块安装'}),method=install.getByRole('checkbox',{name:/调查方法/})
 assert.equal(await method.isChecked(),false);assert.equal(await method.isDisabled(),false)
 await method.check();await install.getByRole('button',{name:'安装所选模块'}).click();await install.getByText('模块已安装到个人资源库。',{exact:true}).waitFor()
 assert.equal((await library.list(owner,{kind:'skill'})).total,1)
 await apps.getByRole('button',{name:'已安装',exact:true}).click();assert.equal(await apps.locator('[data-module]').count(),1)
 await page.getByRole('combobox',{name:'资源类型'}).selectOption('skill')
 await page.getByRole('region',{name:'技能',exact:true}).getByText('调查方法',{exact:true}).waitFor()
 await page.getByRole('combobox',{name:'资源类型'}).selectOption('apps');await apps.getByRole('button',{name:'目录',exact:true}).click()
 const remote=apps.locator('[data-module]').filter({hasText:'远程工具'});await remote.locator('summary').click();await remote.getByRole('button',{name:'查看来源与详情'}).click()
 await definition.getByText('连接后按调用身份发现工具；尚未发现不代表没有工具。',{exact:true}).waitFor()
 assert.equal(await definition.getByText('必需工具',{exact:true}).count(),0)
 for(const width of [390,320,1100]){await page.setViewportSize({width,height:900});assert.ok(await page.evaluate(()=>document.documentElement.scrollWidth<=innerWidth+1),'页面不横向溢出：'+width)}
 await page.setViewportSize({width:390,height:900});await definition.scrollIntoViewIfNeeded();await page.screenshot({path:'/tmp/teloa-application-definitions-acceptance.png'})
 assert.deepEqual(errors,[]);assert.ok(calls.every(endpoint=>endpoint.startsWith('market-library/')||endpoint.startsWith('market-content/')))
 assert.equal((await pool.query("select to_regclass('teloa_roles') roles,to_regclass('teloa_role_tool_grants') grants")).rows[0].roles,null)
})
