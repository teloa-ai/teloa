import test from 'node:test'
import assert from 'node:assert/strict'
import {randomUUID} from 'node:crypto'
import {mkdtemp,readFile,writeFile,rm,realpath} from 'node:fs/promises'
import {join} from 'node:path'
import {fileURLToPath} from 'node:url'
import {build} from 'vite'
import {PostgreSqlContainer} from '@testcontainers/postgresql'
import {Pool} from './postgres-test-lifecycle.ts'
import {useLocalContainerRuntime} from './testcontainers-env.ts'
import {initializeMarketContents,MarketContentStore} from '../src/market/content-store.ts'
import {createMarketContentHandler} from '../../harness-dsh/src/market-content.ts'
import {readIndustryArchive} from '../../client/ui-workbench/src/client/industry-archive.ts'
// @ts-expect-error 仓库内实际浏览器驱动。
import {loadPlaywright,launchOptions} from '../../client/ui-workbench/tests/fixtures/load-playwright.mjs'

test('真实固定包原件导出：凭据无下载、静态字节往返、切包及关闭后的迟到结果不下载',{timeout:90000},async t=>{
 useLocalContainerRuntime()
 const root=fileURLToPath(new URL('../../../',import.meta.url)),client=fileURLToPath(new URL('../../client/ui-workbench/src/client/',import.meta.url)),temp=await realpath(await mkdtemp(join(root,'.runtime-package-export-')))
 t.after(()=>rm(temp,{recursive:true,force:true}))
 const container=await new PostgreSqlContainer('postgres@sha256:18cfe3ef5e6815560c98237d6216d1e5119702fb0f3894c8785dd58b8bbe5d73').start(),pool=new Pool({connectionString:container.getConnectionUri()})
 t.after(async()=>{await pool.end();await container.stop()});await initializeMarketContents(pool)
 const owner=randomUUID(),store=new MarketContentStore(pool,{id:randomUUID,now:()=>new Date().toISOString()}),encode=(text:string)=>new TextEncoder().encode(text),secret='gh'+'p_'+'Ab1Cd2Ef3Gh4Ij5Kl6Mn7Op8Qr9St0Uv1Wx2'
 const sources=[]
 for(const id of ['clean','credential']){
  const manifest={format:'teloa.business-package/v5',id,identity:{namespace:'export-test',name:id},title:id,description:'固定方法模板',version:'1.0.0',domain:'soc',scope:'soc',resources:[{id:'guide',identity:{namespace:'export-test',name:id+'-guide'},kind:'knowledge',title:'方法说明',version:'1.0.0',required:true,source:{kind:'local',path:'guide.md'}}],relations:[],entrypoints:[]}
  const files=[{path:'teloa.json',bytes:encode(JSON.stringify(manifest))},{path:'guide.md',bytes:encode('# 固定工作方法')},{path:'assets/diagram.png',bytes:new Uint8Array([137,80,78,71,255,0,...(id==='credential'?encode(secret):[])])}]
  sources.push((await store.import({ownerId:owner,kind:'human'},{requestId:randomUUID(),kind:'industry-template',source:{kind:'upload',name:id},manifestPath:'teloa.json',files})).content)
 }
 const handler=createMarketContentHandler(owner,async()=>({import:(actor,input)=>store.import(actor,input),get:(actor,input)=>store.get(actor,input),getImport:(actor,input)=>store.getImport(actor,input),list:(actor,input)=>store.list(actor,input),importGithub:async()=>assert.fail('不访问外网'),importGithubSkill:async()=>assert.fail('不访问外网')}))
 await writeFile(join(temp,'fixture.tsx'),`import React from 'react';import {createRoot} from 'react-dom/client';import {IndustryExport} from '${client}IndustryExport.tsx';import {createMarketContentApi} from '${client}market-content-api.ts';import {I18nProvider} from '${client}i18n/provider.tsx';import {translateMessage} from '${client}i18n/messages.ts';
const api=createMarketContentApi(async(endpoint,payload)=>{const response=await fetch('/rpc',{method:'POST',body:JSON.stringify({endpoint,payload})});const result=await response.json();if(!result.ok)throw Error(result.message);return result.value}),snapshot={locale:'zh-CN',dshLocale:'zh',revision:1},i18n={t:(key,params)=>translateMessage('zh-CN',key,params),subscribe:()=>()=>{},getSnapshot:()=>snapshot};
const originalDigest=crypto.subtle.digest.bind(crypto.subtle);let hold=false,release,settled=0;crypto.subtle.digest=async(...args)=>{if(hold){hold=false;await new Promise(resolve=>{release=()=>{release=undefined;resolve()}})}const result=await originalDigest(...args);settled++;return result};
function App(){const [items,setItems]=React.useState([]),[selected,setSelected]=React.useState('clean'),[visible,setVisible]=React.useState(true);React.useEffect(()=>{void api.list().then(rows=>Promise.all(rows.map(row=>api.hydrate(row)))).then(setItems)},[]);Object.assign(window,{exportFixture:{choose:setSelected,visible:setVisible,hold:()=>{hold=true},held:()=>!!release,release:()=>release?.(),settled:()=>settled}});const item=items.find(row=>row.manifest.id===selected);return <I18nProvider runtime={i18n}><main><h1>{selected}</h1>{item&&visible&&<IndustryExport item={item}/>}</main></I18nProvider>};createRoot(document.getElementById('root')).render(<App/>);`)
 await writeFile(join(temp,'observed-export.ts'),`import {exportIndustryArchive as original} from '${client}industry-export.ts';export async function exportIndustryArchive(...args){try{return await original(...args)}finally{window.exportCompletions=(window.exportCompletions??0)+1}}`)
 const built=await build({configFile:false,root,logLevel:'silent',plugins:[{name:'observe-export-completion',enforce:'pre',resolveId(id,importer){if(importer===client+'IndustryExport.tsx'&&id==='./industry-export.js')return join(temp,'observed-export.ts')}}],define:{'process.env.NODE_ENV':'"development"'},build:{write:false,minify:false,rollupOptions:{external:(id:string)=>id.startsWith('node:'),treeshake:{moduleSideEffects:false}},lib:{entry:join(temp,'fixture.tsx'),name:'PackageExportFixture',formats:['iife']}}})
 const chunks=(Array.isArray(built)?built:[built]).flatMap(bundle=>'output'in bundle?bundle.output:[]),script=chunks.flatMap(row=>row.type==='chunk'?[row.code]:[]).join('\n'),styles=chunks.flatMap(row=>row.type==='asset'&&row.fileName.endsWith('.css')?[row.source]:[]).join('\n')
 const browser=await loadPlaywright().chromium.launch(launchOptions());t.after(()=>browser.close())
 const page=await browser.newPage({viewport:{width:390,height:844},acceptDownloads:true});page.setDefaultTimeout(8000)
 const calls:string[]=[],downloads:any[]=[],errors:string[]=[];page.on('download',(download:any)=>downloads.push(download));page.on('pageerror',(error:Error)=>errors.push(error.message))
 await page.route('**/*',async(route:any)=>{
  const path=new URL(route.request().url()).pathname
  if(path==='/')return route.fulfill({contentType:'text/html; charset=utf-8',body:'<!doctype html><meta charset="utf-8"><style>:root{font-size:20px;--teloa-text:#ddd;--teloa-muted:#aaa;--teloa-border:#555;--teloa-background:#222;--teloa-surface:#333}body{margin:16px;color:#ddd;background:#222;font-family:system-ui}button{font:inherit}'+styles+'</style><div id="root"></div><script src="/fixture.js"></script>'})
  if(path==='/fixture.js')return route.fulfill({contentType:'text/javascript',body:script})
  if(path==='/rpc'){const {endpoint,payload}=route.request().postDataJSON();calls.push(endpoint);try{return route.fulfill({json:{ok:true,value:await handler(endpoint,payload)}})}catch(error){return route.fulfill({json:{ok:false,message:(error as Error).message}})}}
  return route.abort()
 })
 await page.goto('http://127.0.0.1/');const button=page.getByRole('button',{name:'下载 ZIP',exact:true});await button.waitFor()
 await page.evaluate(()=>(window as any).exportFixture.choose('credential'));await page.getByRole('heading',{name:'credential',exact:true}).waitFor();await button.click()
 const warning=page.getByRole('alert');await warning.filter({hasText:'未生成下载'}).waitFor();assert.equal(downloads.length,0);assert.ok(!(await page.locator('body').innerText()).includes(secret));assert.equal(await button.isEnabled(),true)
 assert.equal(await page.evaluate(()=>document.documentElement.scrollWidth<=innerWidth),true);await page.screenshot({path:'/tmp/teloa-package-export-blocked.png'})
 await page.evaluate(()=>(window as any).exportFixture.choose('clean'));await page.getByRole('heading',{name:'clean',exact:true}).waitFor();assert.equal(await warning.count(),0)
 const event=page.waitForEvent('download');await button.click();const download=await event,output=join(temp,'clean.zip');await download.saveAs(output)
 const restored=(await readIndustryArchive(new Uint8Array(await readFile(output)),download.suggestedFilename()))[0]!.item!
 assert.equal(download.suggestedFilename(),'clean-1.0.0.zip');assert.equal(restored.packageContent!.hash,sources[0]!.hash);assert.equal(restored.packageContent!.files.length,3)
 await page.getByText('ZIP 已生成，下载已开始。',{exact:true}).waitFor()
 for(const mode of ['switch','close']){
  await page.evaluate(()=>{(window as any).exportFixture.choose('clean');(window as any).exportFixture.visible(true)});await button.waitFor();await page.evaluate(()=>(window as any).exportFixture.hold());await button.click();await page.waitForFunction(()=>(window as any).exportFixture.held())
  const count:number=downloads.length,completed:number=await page.evaluate(()=>(window as any).exportCompletions??0)
  await page.evaluate((value:string)=>{if(value==='switch')(window as any).exportFixture.choose('credential');else (window as any).exportFixture.visible(false)},mode)
  if(mode==='switch')await page.getByRole('heading',{name:'credential',exact:true}).waitFor();else await page.getByRole('region',{name:'导出模板',exact:true}).waitFor({state:'detached'})
  await page.evaluate(()=>(window as any).exportFixture.release())
  // 仅观察真实导出 Promise 的完成；不以固定等待推断压缩流已经收口。
  await page.waitForFunction((value:number)=>((window as any).exportCompletions??0)>value,completed);await page.evaluate(()=>new Promise<void>(resolve=>requestAnimationFrame(()=>requestAnimationFrame(()=>resolve()))))
  assert.equal(downloads.length,count,mode+'后的旧结果不下载');assert.equal(await page.getByText('ZIP 已生成，下载已开始。',{exact:true}).count(),0);assert.equal(await warning.count(),0)
 }
 assert.deepEqual(errors,[]);assert.ok(calls.every(endpoint=>['market-content/list','market-content/get'].includes(endpoint)),'导出不读取工作记录、密钥或账号')
 const persisted=await store.get({ownerId:owner,kind:'human'},{contentId:sources[1]!.id});assert.equal(persisted.hash,sources[1]!.hash);assert.ok(persisted.files.some(row=>new TextDecoder().decode(row.bytes).includes(secret)),'拒绝下载不删改来源')
})
