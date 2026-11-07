import test from 'node:test'
import assert from 'node:assert/strict'
import {mkdtemp,writeFile,rm} from 'node:fs/promises'
import {fileURLToPath} from 'node:url'
import {join} from 'node:path'
import {randomUUID} from 'node:crypto'
import {build} from 'vite'
import {PostgreSqlContainer} from '@testcontainers/postgresql'
import {Pool} from './postgres-test-lifecycle.ts'
import {MarketCategoryConfigurationService,initializeMarketCategoryConfiguration} from '../src/market/category-configuration.ts'
import {createMarketCategoryHandler} from '../../harness-dsh/src/market-categories.ts'
// @ts-expect-error 复用工作树内的真实浏览器驱动。
import {loadPlaywright,launchOptions} from '../../client/ui-workbench/tests/fixtures/load-playwright.mjs'

test('真实浏览器与 PostgreSQL：配置分类后原列表即时归类，改名／停用／删除／重建及刷新保持一致',{timeout:60000},async t=>{
 const root=fileURLToPath(new URL('../../../',import.meta.url)),client=fileURLToPath(new URL('../../client/ui-workbench/src/client/',import.meta.url)),temp=await mkdtemp(join(root,'.runtime-market-category-'))
 t.after(()=>rm(temp,{recursive:true,force:true}))
 const container=await new PostgreSqlContainer('postgres:17-alpine').start()
 const pool=new Pool({connectionString:container.getConnectionUri()});t.after(async()=>{await pool.end();await container.stop()})
 await initializeMarketCategoryConfiguration(pool)
 const owner=randomUUID(),service=new MarketCategoryConfigurationService(pool),handler=createMarketCategoryHandler(owner,async()=>service)
 const calls:string[]=[],errors:string[]=[]
 await writeFile(join(temp,'fixture.tsx'),`import React from 'react';import {createRoot} from 'react-dom/client';
import {MarketCategorySettings} from '${client}MarketCategorySettings.tsx';
import {createMarketCategoryApi} from '${client}market-category-api.ts';
import {MarketCategoryProvider,useMarketCategories} from '${client}market-category-context.tsx';
import {MarketFilterBar} from '${client}MarketUnifiedList.tsx';
import {filterTaxonomyRows} from '${client}market-taxonomy-filter.ts';
import {I18nProvider} from '${client}i18n/provider.tsx';import {translateMessage} from '${client}i18n/messages.ts';
const api=createMarketCategoryApi(async(endpoint,payload)=>{const result=await (await fetch('/rpc',{method:'POST',body:JSON.stringify({endpoint,payload})})).json();if(!result.ok)throw Object.assign(Error(result.message),{code:result.code,rejected:true});return result.value});
const snapshot={locale:'zh-CN',dshLocale:'zh',revision:1},runtime={t:(key,params)=>translateMessage('zh-CN',key,params),subscribe:()=>()=>{},getSnapshot:()=>snapshot};
const rows=[{id:'security',functions:['security'],industries:[]},{id:'custom',functions:['incident-review'],industries:[]},{id:'missing',functions:[],industries:[]},{id:'mixed',functions:['security','incident-review'],industries:[]}];
function Listing(){const configuration=useMarketCategories(),[filter,setFilter]=React.useState({industry:null,fn:null});const visible=filterTaxonomyRows(rows,row=>row,filter,configuration);return <section data-testid="listing"><MarketFilterBar compact simple rows={rows} tags={row=>row} filter={filter} onChange={setFilter}/><output data-testid="count">{visible.length}</output><p data-testid="ids">{visible.map(row=>row.id).join(',')}</p></section>}
createRoot(document.getElementById('root')).render(<I18nProvider runtime={runtime}><MarketCategoryProvider api={api}><Listing/><MarketCategorySettings api={api}/></MarketCategoryProvider></I18nProvider>);`)
 const output=await build({configFile:false,root,logLevel:'silent',define:{'process.env.NODE_ENV':'"development"'},build:{write:false,minify:false,rollupOptions:{external:(id:string)=>id.startsWith('node:'),treeshake:{moduleSideEffects:false}},lib:{entry:join(temp,'fixture.tsx'),name:'MarketCategoryFixture',formats:['iife']}}})
 const bundles=Array.isArray(output)?output:[output],files=bundles.flatMap(bundle=>'output' in bundle?bundle.output:[])
 const script=files.flatMap(file=>file.type==='chunk'?[file.code]:[]).join('\n'),styles=files.flatMap(file=>file.type==='asset'&&file.fileName.endsWith('.css')?[file.source]:[]).join('\n')
 const browser=await loadPlaywright().chromium.launch(launchOptions());t.after(()=>browser.close())
 const page=await browser.newPage({viewport:{width:390,height:900}});page.setDefaultTimeout(8000)
 page.on('pageerror',(error:Error)=>errors.push(error.message))
 await page.route('**/*',async(route:any)=>{
  const url=new URL(route.request().url())
  if(url.pathname==='/')return route.fulfill({contentType:'text/html; charset=utf-8',body:'<!doctype html><meta charset="utf-8"><style>:root{font-size:20px;--teloa-font-control:1rem;--teloa-font-caption:.85rem;--teloa-font-page:1.5rem;--teloa-text:#222;--teloa-muted:#555;--teloa-border:#bbb;--teloa-background:#fff;--teloa-surface:#f8f8f8;--teloa-accent:#276337;--teloa-focus:#2479dd;--teloa-leading-body:1.5}body{margin:16px}'+styles+'</style><div id="root"></div><script src="/fixture.js"></script>'})
  if(url.pathname==='/fixture.js')return route.fulfill({contentType:'text/javascript',body:script})
  if(url.pathname==='/rpc'){
   const {endpoint,payload}=route.request().postDataJSON();calls.push(endpoint)
   try{return await route.fulfill({json:{ok:true,value:await handler(endpoint,payload)}})}catch(error){return route.fulfill({json:{ok:false,code:(error as any).code,message:(error as Error).message}})}
  }
  return route.abort()
 })
 await page.goto('http://127.0.0.1/')
 const listing=page.getByTestId('listing'),settings=page.getByRole('region',{name:'市场分类'}),count=page.getByTestId('count')
 await settings.getByRole('button',{name:'新增分类',exact:true}).waitFor()
 await listing.getByRole('button',{name:/^其[他它]/}).click();assert.equal(await count.textContent(),'3')
 const add=async(label:string)=>{
  await settings.getByRole('button',{name:'新增分类',exact:true}).click()
  await settings.getByLabel('稳定标识',{exact:true}).fill('incident-review')
  await settings.getByLabel('显示名称',{exact:true}).fill(label)
  await settings.getByRole('button',{name:'保存',exact:true}).click()
  await settings.getByText('分类已保存。',{exact:true}).waitFor()
 }
 await add('事件复盘')
 await listing.getByRole('button',{name:/事件复盘/}).waitFor();assert.equal(await count.textContent(),'1')
 await listing.getByRole('button',{name:/事件复盘/}).click();assert.equal(await count.textContent(),'2')
 const row=settings.getByRole('listitem').filter({has:page.getByText('事件复盘',{exact:true})})
 await row.getByRole('button',{name:'编辑',exact:true}).click()
 assert.equal(await settings.getByLabel('稳定标识',{exact:true}).isDisabled(),true)
 await settings.getByLabel('显示名称',{exact:true}).fill('排查复盘');await settings.getByRole('button',{name:'保存',exact:true}).click()
 await listing.getByRole('button',{name:/排查复盘/}).waitFor()
 await settings.getByRole('checkbox',{name:'选择 排查复盘',exact:true}).check();await settings.getByRole('button',{name:'停用所选',exact:true}).click()
 await listing.getByRole('button',{name:/^其[他它]/,pressed:true}).waitFor();assert.equal(await count.textContent(),'3')
 await settings.getByRole('checkbox',{name:'选择 排查复盘',exact:true}).check();await settings.getByRole('button',{name:'删除所选',exact:true}).click()
 await settings.getByText('分类已保存。',{exact:true}).waitFor()
 await add('事件复盘')
 assert.equal(await count.textContent(),'2')
 assert.equal(await settings.getByRole('checkbox',{name:'选择 其它',exact:true}).isDisabled(),true)
 await page.reload();await listing.getByRole('button',{name:/事件复盘/}).waitFor()
 assert.equal((await service.read(owner)).revision,5)
 assert.equal((await service.read(randomUUID())).revision,0)
 assert.equal(await page.evaluate(()=>document.documentElement.scrollWidth<=innerWidth),true,'390px 大字号没有横向溢出')
 await page.screenshot({path:'/tmp/teloa-market-categories-acceptance.png',fullPage:true})
 assert.deepEqual(errors,[])
 assert.ok(calls.every(endpoint=>endpoint.startsWith('market-categories/')),'分类变化不重新下载资源')
})
