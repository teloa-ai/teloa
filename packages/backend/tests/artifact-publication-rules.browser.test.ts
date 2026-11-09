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
import {ArtifactService} from '../src/work/artifacts.ts'
import {ArtifactPublicationRuleService} from '../src/work/artifact-publication-rules.ts'
import {ProjectService} from '../src/work/projects.ts'
import {ProjectRuntimeService} from '../src/work/project-runtime.ts'
import {registerProjectArtifactAccess} from '../src/work/project-artifact-access.ts'
import {ResourceService} from '../src/capabilities/resources.ts'
import {createArtifactHandler} from '../../harness-dsh/src/artifacts.ts'
import {startPlanScheduler} from '../../harness-dsh/src/plan-scheduler.ts'
// @ts-expect-error 浏览器测试共用加载器。
import {launchOptions,loadPlaywright} from '../../client/ui-workbench/tests/fixtures/load-playwright.mjs'

test('规则真实流程：明确确认、丢回包恢复、后台自动发布、分页与停用',{timeout:120000},async t=>{
 const cleanup:Array<()=>Promise<unknown>>=[];t.after(async()=>{for(const close of cleanup.reverse())await close()})
 const root=fileURLToPath(new URL('../../../',import.meta.url)),client=join(root,'packages/client/ui-workbench/src/client/'),temp=await mkdtemp(join(root,'.runtime-publication-rules-'));cleanup.push(()=>rm(temp,{recursive:true,force:true}))
 const container=await new PostgreSqlContainer('postgres:17-alpine').start();cleanup.push(()=>stopTestContainer(container));const pool=new Pool({connectionString:container.getConnectionUri()});cleanup.push(()=>pool.end());await initializeTeloaDatabase(pool)
 const owner=randomUUID(),identity={id:randomUUID,now:()=>new Date().toISOString()},projects=new ProjectService(pool,identity),project=await projects.create(owner,{requestId:randomUUID(),fields:{scope:'SOC',title:'规则来源项目',goal:'核对自动发布',state:'planning',dueDate:null,links:[],references:[]}})
 const source={kind:'session' as const,id:randomUUID(),scope:'SOC',version:'fixed-session',title:'项目工作'},runtime=new ProjectRuntimeService(pool,identity,{inspect:async(_owner,id)=>{assert.equal(_owner,owner);assert.equal(id,source.id);return {sessionId:id,title:source.title,scope:'SOC',scopes:['SOC'],kind:'ordinary',submitted:false,running:false}}})
 const forbidden=async():Promise<never>=>{throw Error('不能读取原生会话或附件')},resources=new ResourceService(pool,{list:async()=>({schema:'teloa.reference-list/v1',references:[]}),current:forbidden,read:forbidden},identity)
 cleanup.push(async()=>runtime.dispose());cleanup.push(async()=>stopAuthority());const stopAuthority=registerProjectArtifactAccess(owner,runtime,resources)
 await runtime.bind(owner,{requestId:randomUUID(),sessionId:source.id,projectId:project.id,expectedVersion:0,memoryMode:'off'})
 const prepared=await runtime.prepare(owner,{sessionId:source.id,messageId:randomUUID(),query:'项目成果'});assert.ok(prepared);await runtime.recordUsed(owner,{manifestId:prepared.manifestId,generation:prepared.binding.generation,promptHash:'a'.repeat(64),stage:'dispatched'})
 const artifacts=new ArtifactService(pool,identity,async()=>({source,sessionIds:[source.id]})),rules=new ArtifactPublicationRuleService(pool,identity),content={title:'规则生成成果',sections:[{id:'body',title:'结论',text:'固定版本的结论'}],snapshotIds:[],note:'保存'}
 await artifacts.create(owner,{requestId:randomUUID(),source,content})
 const handler=createArtifactHandler(owner,{pool:async()=>pool,conversation:forbidden,readFile:forbidden,...identity}),calls:{endpoint:string;input:any}[]=[];let loseSave=true
 await writeFile(join(temp,'fixture.tsx'),`import React,{useState}from'react';import{createRoot}from'react-dom/client';import{ArtifactPublicationRules}from'${client}ArtifactPublicationRules.tsx';import{createArtifactApi}from'${client}artifact-api.ts';import{createArtifactPublicationRuleJournal}from'${client}artifact-save-journal.ts';import{createProjectApi}from'${client}project-api.ts';import{I18nProvider}from'${client}i18n/provider.tsx';import{translateMessage}from'${client}i18n/messages.ts';import tokens from'${client}theme-tokens.module.css';import css from'${client}ArtifactPublicationPanel.module.css';import{ThemePresenter}from'${client}theme-presenter.ts';new ThemePresenter().apply({active:{colorScheme:'dark',tokens:{}},fontSizes:{text:20}});
 const snapshot={locale:'zh-CN',dshLocale:'zh-CN',revision:1},runtime={t:(key,params)=>translateMessage('zh-CN',key,params),subscribe:()=>()=>{},getSnapshot:()=>snapshot};
 const call=async(endpoint,input)=>{const response=await fetch('/rpc',{method:'POST',headers:{'Content-Type':'application/json'},body:JSON.stringify({endpoint,input})});const result=await response.json();if(!response.ok)throw Object.assign(Error(result.message),{code:result.code,rejected:result.rejected});return result};
 const api=createArtifactApi(call,undefined,undefined,createArtifactPublicationRuleJournal(localStorage,navigator.locks)),port={api:api.publications,projects:createProjectApi(call),scopes:[{scope:'SOC',title:'安全运营'}],withdrawal:api,open:async(id,current)=>{const value=await api.get(id);if(!current())return;window.__rules.opened=value;document.getElementById('opened').textContent=value.versions.at(-1).title}};
 function App(){const[tick,setTick]=useState(0);window.__rules={...window.__rules,rerender:()=>setTick(value=>value+1)};return <main className={tokens.tokens} data-tick={tick}><div className={css.panel}><ArtifactPublicationRules port={port} scope="SOC"/><output id="opened"/></div></main>};createRoot(document.getElementById('root')).render(<I18nProvider runtime={runtime}><App/></I18nProvider>);`)
 const built=await build({configFile:false,plugins:[{name:'browser-crypto-guard',enforce:'pre',resolveId(id){if(id==='node:crypto')return '\0browser-crypto-guard'},load(id){if(id==='\0browser-crypto-guard')return "function blocked(){throw Error('host crypto called in browser')} export {blocked as createHash,blocked as createPublicKey,blocked as verify}"}}],root,logLevel:'error',define:{'process.env.NODE_ENV':'"development"'},build:{write:false,minify:false,lib:{entry:join(temp,'fixture.tsx'),name:'PublicationRulesTest',formats:['iife']}}})
 const bundle=Array.isArray(built)?built[0]:built;assert.ok(bundle&&'output'in bundle);const script=bundle.output.find(item=>item.type==='chunk')!.code,styles=bundle.output.flatMap(item=>item.type==='asset'&&item.fileName.endsWith('.css')?[String(item.source)]:[]).join('\n')
 const server=createServer(async(req,res)=>{
  if(req.url==='/rpc')try{let body='';for await(const chunk of req)body+=chunk;const {endpoint,input}=JSON.parse(body);calls.push({endpoint,input});const result=endpoint==='projects/list'?await projects.list(owner,input):await handler(endpoint,input,AbortSignal.timeout(10000));if(endpoint==='artifacts/publication/rules/save'&&loseSave){loseSave=false;throw Object.assign(Error('回包丢失'),{code:'teloa/host-unavailable'})}res.setHeader('Content-Type','application/json');res.end(JSON.stringify(result))}
  catch(error:any){res.statusCode=503;res.end(JSON.stringify({code:error.code??'teloa/host-unavailable',message:error.message,rejected:error.code&&error.code!=='teloa/host-unavailable'}))}
  else{res.setHeader('Content-Type','text/html; charset=utf-8');res.end('<html lang="zh-CN"><head><style>*{box-sizing:border-box}body{margin:0}main{padding:16px}'+styles+'</style></head><body><div id="root"></div><script>'+script+'</script></body></html>')}
 });await new Promise<void>(resolve=>server.listen(0,'127.0.0.1',resolve));cleanup.push(()=>new Promise<void>(resolve=>server.close(()=>resolve())))
 const address=server.address();assert.ok(address&&typeof address!=='string');const browser=await loadPlaywright().chromium.launch(launchOptions());cleanup.push(()=>browser.close());const page=await browser.newPage({viewport:{width:390,height:844}}),errors:string[]=[];page.on('pageerror',(error:Error)=>errors.push(error.message));page.setDefaultTimeout(10000)
 await page.goto('http://127.0.0.1:'+address.port);assert.equal(calls.length,0)
 await page.getByRole('button',{name:'发布规则',exact:true}).click();await page.getByText('还没有发布规则。',{exact:true}).waitFor()
 await page.getByLabel('规则名称',{exact:true}).fill('项目报告自动发布');await page.getByLabel('来源项目',{exact:true}).selectOption(project.id)
 await page.getByRole('button',{name:'核对发布规则',exact:true}).click();assert.equal(await page.getByRole('button',{name:'确认保存规则',exact:true}).isDisabled(),true)
 await page.getByLabel('允许按此规则自动发布今后保存的成果',{exact:true}).check();await page.screenshot({path:'/tmp/teloa-publication-rules-review.png',fullPage:true})
 await page.getByRole('button',{name:'确认保存规则',exact:true}).click();await page.getByRole('button',{name:'核对原规则请求',exact:true}).waitFor()
 await page.reload();await page.getByRole('button',{name:'发布规则',exact:true}).click();await page.getByRole('button',{name:'核对原规则请求',exact:true}).click();await page.getByRole('button',{name:'核对原规则请求',exact:true}).waitFor({state:'hidden'});await page.getByRole('heading',{name:'项目报告自动发布',exact:true}).waitFor()
 await page.waitForFunction(()=>[...document.querySelectorAll('button')].some(button=>button.textContent==='刷新记录'&&!button.disabled))
 assert.deepEqual(calls.filter(row=>row.endpoint==='artifacts/publication/rules/save').map(row=>row.input.requestId),[calls.find(row=>row.endpoint==='artifacts/publication/rules/save')!.input.requestId,calls.find(row=>row.endpoint==='artifacts/publication/rules/save')!.input.requestId])
 const before=calls.length;await page.evaluate(()=>(window as any).__rules.rerender());assert.equal(calls.length,before)
 assert.equal((await rules.jobs(owner,{})).items.length,0,'配置规则不补发旧成果')
 for(let index=0;index<21;index++)await artifacts.create(owner,{requestId:randomUUID(),source,content:{...content,title:'自动成果 '+index}})
 let nextTick:(()=>void)|undefined;const stop=startPlanScheduler({recover:async()=>{},tick:(_now,signal)=>rules.pump(owner,signal),report:()=>assert.fail('后台规则处理不应失败')},()=>new Date().toISOString(),work=>{nextTick=work;return()=>{nextTick=undefined}});cleanup.push(async()=>stop())
 const deadline=Date.now()+15000
 while(Date.now()<deadline){if(nextTick){const work=nextTick;nextTick=undefined;work()}if((await rules.jobs(owner,{limit:50})).items.every(job=>job.state==='completed'))break;await new Promise(resolve=>setTimeout(resolve,25))}
 assert.equal((await rules.jobs(owner,{limit:50})).items.filter(job=>job.state==='completed').length,21)
 await page.getByRole('button',{name:'刷新记录',exact:true}).first().click();const history=page.getByRole('region',{name:'规则执行记录',exact:true});await history.getByRole('button',{name:'打开发布副本',exact:true}).first().waitFor()
 assert.equal(await history.getByRole('button',{name:'打开发布副本',exact:true}).count(),20)
 await history.getByRole('button',{name:'显示更多',exact:true}).click();await page.waitForFunction(()=>document.querySelectorAll('section[aria-label="规则执行记录"] article').length===21)
 await history.getByRole('button',{name:'打开发布副本',exact:true}).first().click();await page.waitForFunction(()=>(window as any).__rules.opened?.source.kind==='publication')
 await page.getByRole('button',{name:'停用规则',exact:true}).click();await page.getByText('已停用 · 修订 2',{exact:true}).waitFor()
 await artifacts.create(owner,{requestId:randomUUID(),source,content:{...content,title:'停用后的成果'}});await rules.pump(owner);assert.equal((await rules.jobs(owner,{limit:50})).items.length,21)
 await history.scrollIntoViewIfNeeded();await page.screenshot({path:'/tmp/teloa-publication-rules-history.png'});assert.equal(await page.evaluate(()=>document.documentElement.scrollWidth>window.innerWidth),false);assert.deepEqual(errors,[])
})
