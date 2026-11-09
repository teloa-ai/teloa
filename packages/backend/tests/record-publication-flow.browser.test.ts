import test from 'node:test'
import assert from 'node:assert/strict'
import {randomUUID} from 'node:crypto'
import {mkdtemp,writeFile,rm} from 'node:fs/promises'
import {fileURLToPath} from 'node:url'
import {join} from 'node:path'
import {createServer} from 'node:http'
import {build} from 'vite'
import {PostgreSqlContainer} from '@testcontainers/postgresql'
import {Pool,stopTestContainer} from './postgres-test-lifecycle.ts'
import {initializeTeloaDatabase} from '../src/work/initialize-database.ts'
import {recordPublicationFixture,recordReference} from './record-publication-fixture.ts'
import {createArtifactHandler} from '../../harness-dsh/src/artifacts.ts'
// @ts-expect-error 工作台浏览器加载器。
import {launchOptions,loadPlaywright} from '../../client/ui-workbench/tests/fixtures/load-playwright.mjs'

test('真实业务记录页：按需发布固定版本，刷新恢复原请求，完整 JSON 独立读取和撤回',{timeout:120000},async t=>{
 const cleanup:Array<()=>Promise<unknown>>=[];t.after(async()=>{for(const close of cleanup.reverse())await close()})
 const root=fileURLToPath(new URL('../../../',import.meta.url)),client=join(root,'packages/client/ui-workbench/src/client/'),temp=await mkdtemp(join(root,'.runtime-record-publication-'));cleanup.push(()=>rm(temp,{recursive:true,force:true}))
 const container=await new PostgreSqlContainer('postgres:17-alpine').start();cleanup.push(()=>stopTestContainer(container));const pool=new Pool({connectionString:container.getConnectionUri()});cleanup.push(()=>pool.end());await initializeTeloaDatabase(pool)
 const f=await recordPublicationFixture(pool,t),projection=await f.pages.read(f.actor,{scope:f.scope,pageId:'records'}),unavailable=async():Promise<never>=>{throw Error('不能读取原生会话文件')}
 const handler=createArtifactHandler(f.owner,{pool:async()=>pool,conversation:unavailable,readFile:unavailable,readRecord:f.readRecord,...f.identity}),calls:{endpoint:string;input:any}[]=[];let losePublication=true
 await writeFile(join(temp,'fixture.tsx'),`import React,{useState}from'react';import{createRoot}from'react-dom/client';import{BusinessConfigurationPage}from'${client}BusinessConfigurationPage.tsx';import{BusinessRecordFlow}from'${client}business-record-flow.ts';import{createBusinessRecordApi}from'${client}business-record-api.ts';import{ArtifactPanel}from'${client}ArtifactPanel.tsx';import{createArtifactApi}from'${client}artifact-api.ts';import{createArtifactPublicationJournal,createArtifactSaveJournal}from'${client}artifact-save-journal.ts';import{createProjectApi}from'${client}project-api.ts';import{emptyTaskPreview}from'${client}task-preview.ts';import{I18nProvider}from'${client}i18n/provider.tsx';import{translateMessage}from'${client}i18n/messages.ts';import tokens from'${client}theme-tokens.module.css';import{ThemePresenter}from'${client}theme-presenter.ts';new ThemePresenter().apply({active:{colorScheme:'dark',tokens:{}},fontSizes:{text:20}});
 const snapshot={locale:'zh-CN',dshLocale:'zh-CN',revision:1},runtime={t:(key,params)=>translateMessage('zh-CN',key,params),subscribe:()=>()=>{},getSnapshot:()=>snapshot};
 const call=async(endpoint,input,signal)=>{const response=await fetch('/rpc',{method:'POST',headers:{'Content-Type':'application/json'},body:JSON.stringify({endpoint,input}),signal});const result=await response.json();if(!response.ok)throw Object.assign(Error(result.message),{code:result.code,details:result.details,rejected:result.rejected});return result};
 const api=createArtifactApi(call,createArtifactSaveJournal(localStorage,navigator.locks),createArtifactPublicationJournal(localStorage,navigator.locks)),projects=createProjectApi(call),flow=new BusinessRecordFlow(createBusinessRecordApi(call)),scopes=[{scope:${JSON.stringify(f.scope)},title:'记录发布验收'}],projection=${JSON.stringify(projection)};
 function App(){const[state,setState]=useState(emptyTaskPreview()),[target,setTarget]=useState(null),[tick,setTick]=useState(0);const show=async(id,current=()=>true)=>{const artifact=await api.get(id);if(!current())return;setState(old=>({...old,artifacts:[...old.artifacts.filter(row=>row.id!==id),artifact]}));setTarget({source:artifact.source,artifact:{id,version:artifact.versions.at(-1).number}})};const publication={api:api.publications,projects,scopes,withdrawal:api,open:show};window.__recordPublication={rerender:()=>setTick(value=>value+1),records:()=>setTarget(null)};return <main className={tokens.tokens} data-tick={tick}>{target?<ArtifactPanel inline publication={publication} target={target} state={state} artifactAvailability={api} conversation={undefined} taskSources={{list:async()=>[]}} nativeArtifacts={{}} artifactFileApi={{}} close={()=>setTarget(null)} change={async()=>{throw Error('发布版不可修改')}} openSource={()=>{}} openTask={()=>{}}/>:<BusinessConfigurationPage projection={projection} recordFlow={flow} publication={publication} colorScheme='dark'/>}</main>};createRoot(document.getElementById('root')).render(<I18nProvider runtime={runtime}><App/></I18nProvider>);`)
 const built=await build({configFile:false,plugins:[{name:'browser-crypto-guard',enforce:'pre',resolveId(id){if(id==='node:crypto')return '\0browser-crypto-guard'},load(id){if(id==='\0browser-crypto-guard')return "function blocked(){throw Error('host crypto called in browser')} export {blocked as createHash,blocked as createPublicKey,blocked as verify}"}}],root,logLevel:'error',define:{'process.env.NODE_ENV':'"development"'},build:{write:false,minify:false,lib:{entry:join(temp,'fixture.tsx'),name:'RecordPublicationFlowTest',formats:['iife']}}})
 const bundle=Array.isArray(built)?built[0]:built;assert.ok(bundle&&'output'in bundle);const script=bundle.output.find(item=>item.type==='chunk')!.code,styles=bundle.output.flatMap(item=>item.type==='asset'&&item.fileName.endsWith('.css')?[String(item.source)]:[]).join('\n')
 const server=createServer(async(req,res)=>{
  if(req.url==='/rpc')try{
   let body='';for await(const chunk of req)body+=chunk;const {endpoint,input}=JSON.parse(body);calls.push({endpoint,input})
   const result=endpoint==='projects/list'?await f.projects.list(f.owner,input):endpoint==='business-records/list'?await f.records.list(f.actor,input):endpoint==='business-records/get'?await f.records.get(f.actor,input):await handler(endpoint,input,AbortSignal.timeout(10000))
   if(endpoint==='artifacts/publication/publish'&&losePublication){losePublication=false;throw Object.assign(Error('response lost after commit'),{code:'teloa/host-unavailable'})}
   res.setHeader('Content-Type','application/json');res.end(JSON.stringify(result))
  }catch(error:any){res.statusCode=503;res.end(JSON.stringify({code:error.code??'teloa/host-unavailable',message:error.message,details:error.details,rejected:error.code&&error.code!=='teloa/host-unavailable'}))}
  else{res.setHeader('Content-Type','text/html; charset=utf-8');res.end('<html lang="zh-CN"><head><style>*{box-sizing:border-box}body{margin:0}'+styles+'</style></head><body><div id="root"></div><script>'+script+'</script></body></html>')}
 });await new Promise<void>(resolve=>server.listen(0,'127.0.0.1',resolve));cleanup.push(()=>new Promise<void>(resolve=>server.close(()=>resolve())))
 const address=server.address();assert.ok(address&&typeof address!=='string');const browser=await loadPlaywright().chromium.launch(launchOptions());cleanup.push(()=>browser.close());const page=await browser.newPage({viewport:{width:390,height:844}}),errors:string[]=[];page.on('pageerror',(error:Error)=>errors.push(error.message));page.setDefaultTimeout(10000)
 await page.goto('http://127.0.0.1:'+address.port);await page.getByRole('button',{name:new RegExp(f.record.title)}).click();let detail=page.getByRole('dialog',{name:f.record.title,exact:true});await detail.getByRole('button',{name:'发布这份记录',exact:true}).waitFor()
 assert.equal(calls.filter(row=>row.endpoint.startsWith('artifacts/publication/')).length,0,'打开记录不预取发布内容、目录或项目')
 await detail.getByRole('button',{name:'发布这份记录',exact:true}).click();await detail.getByText('还没有发布记录。',{exact:true}).waitFor();assert.equal(calls.filter(row=>row.endpoint==='projects/list').length,0)
 await detail.getByLabel('发布到',{exact:true}).selectOption('project');await detail.getByLabel('业务范围',{exact:true}).selectOption(f.scope);await detail.getByLabel('目标项目',{exact:true}).selectOption(f.target.id)
 await detail.getByRole('button',{name:'核对发布内容',exact:true}).click();const review=detail.getByRole('region',{name:'核对本次发布',exact:true});await review.getByText(f.record.summary,{exact:true}).waitFor();await review.getByText('false',{exact:true}).waitFor();await review.getByText('12',{exact:true}).waitFor()
 assert.equal(calls.filter(row=>row.endpoint==='artifacts/publication/publish').length,0);const before=calls.length;await page.evaluate(()=>(window as any).__recordPublication.rerender());assert.equal(calls.length,before,'普通渲染不重复刷新业务记录、发布目录和项目')
 assert.equal(await page.evaluate(()=>document.documentElement.scrollWidth<=innerWidth),true)
 if(process.env.TELOA_RECORD_PUBLICATION_REVIEW_SCREENSHOT)await page.screenshot({path:process.env.TELOA_RECORD_PUBLICATION_REVIEW_SCREENSHOT,fullPage:true})
 const revised=await f.records.edit(f.actor,{requestId:randomUUID(),scope:f.scope,type:'ticket',id:f.record.id,expectedVersion:1,title:'调查工单第二版',summary:'这个新内容不得进入已核对的发布',fields:[{name:'status',value:'已完成'},{name:'count',value:99}]})
 await detail.getByRole('button',{name:'确认发布',exact:true}).click();await detail.getByRole('button',{name:'核对原发布请求',exact:true}).waitFor()
 const first=calls.filter(row=>row.endpoint==='artifacts/publication/publish');assert.equal(first.length,1);assert.deepEqual(first[0]!.input.source,{kind:'business-record',record:recordReference(f.record)});assert.deepEqual(first[0]!.input.target,{kind:'project',scope:f.scope,projectId:f.target.id})
 assert.equal(await page.evaluate((text:string)=>JSON.stringify(localStorage).includes(text),f.record.summary),false)
 const previewCount=calls.filter(row=>row.endpoint==='artifacts/publication/record-preview').length;await page.reload();await page.getByRole('button',{name:new RegExp(revised.title)}).click();detail=page.getByRole('dialog',{name:revised.title,exact:true})
 await detail.getByRole('button',{name:'发布这份记录',exact:true}).click();await detail.getByRole('button',{name:'核对原发布请求',exact:true}).click();await detail.getByText(/^已发布 ·/).waitFor();await detail.getByText(/原记录 v1/).waitFor()
 assert.equal(calls.filter(row=>row.endpoint==='artifacts/publication/record-preview').length,previewCount);assert.deepEqual(calls.filter(row=>row.endpoint==='artifacts/publication/publish')[1]!.input,first[0]!.input)
 const history=await f.publications.list(f.owner,{record:recordReference(revised)});assert.equal(history.length,1);const published=history[0]!
 const withdrawal=detail.getByRole('button',{name:'撤回这份发布副本',exact:true});await withdrawal.click();await detail.getByRole('button',{name:'取消',exact:true}).click();assert.equal(calls.filter(row=>row.endpoint==='artifacts/withdraw').length,0)
 await withdrawal.click();await detail.getByRole('button',{name:'确认撤回发布副本',exact:true}).click();await detail.getByText('已撤回',{exact:true}).waitFor()
 await detail.getByRole('button',{name:'打开发布副本',exact:true}).click();const reader=page.locator('[data-artifact-reader]');await reader.getByRole('heading',{name:f.record.title,exact:true}).waitFor();assert.equal(await reader.getByRole('button',{name:'修改',exact:true}).isDisabled(),true)
 const download=await reader.getByRole('link',{name:'下载原件',exact:true}).getAttribute('href');assert.ok(download)
 await reader.getByRole('article',{name:f.record.title,exact:true}).getByText('待核对',{exact:true}).waitFor();await reader.getByRole('article',{name:f.record.title,exact:true}).getByText('否',{exact:true}).waitFor();assert.equal(await reader.locator('pre').count(),0)
 const file=await page.evaluate(async(url:string)=>await(await fetch(url)).json(),download);assert.deepEqual(file,{schema:'teloa.business-record-publication/v1',record:f.record})
 if(process.env.TELOA_RECORD_PUBLICATION_COPY_SCREENSHOT)await page.screenshot({path:process.env.TELOA_RECORD_PUBLICATION_COPY_SCREENSHOT,fullPage:true})
 assert.equal((await f.records.get(f.actor,{scope:f.scope,type:'ticket',id:f.record.id})).version,2);assert.equal((await f.artifacts.availability(f.owner,{artifactId:published.artifactId})).state,'withdrawn');assert.deepEqual(errors,[])
})
