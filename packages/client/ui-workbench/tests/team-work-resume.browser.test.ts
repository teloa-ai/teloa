import test,{before,after} from 'node:test'
import assert from 'node:assert/strict'
import {fileURLToPath} from 'node:url'
import {build} from 'vite'
import {resumeFixture} from '../../../contract/tests/fixtures/team-work-resume.ts'
// @ts-expect-error 复用当前工作树浏览器加载器。
import {loadPlaywright,launchOptions} from './fixtures/load-playwright.mjs'
let browser:any,script:string,styles:string
before(async()=>{
 const root=fileURLToPath(new URL('../../../../',import.meta.url)),client=fileURLToPath(new URL('../src/client/',import.meta.url)),entryId=root+'__team_work_resume.tsx',data=Object.fromEntries(['SOC','AppSec'].map(scope=>{const f=resumeFixture(scope);return [scope,{...f,receipt:f.receipt(),blocked:resumeFixture(scope,41).preview}]}))
 const entry=`import React,{useMemo,useState} from 'react';import {createRoot} from 'react-dom/client';import {TeamWorkResume} from '${client}TeamWorkResume.tsx';import {createTeamWorkResumeApi} from '${client}team-work-resume-api.ts';import {BusinessSyncControls} from '${client}BusinessSyncControls.tsx';import {createBusinessDashboardApi} from '${client}business-dashboard-api.ts';import {I18nProvider} from '${client}i18n/provider.tsx';import {translateMessage} from '${client}i18n/messages.ts';import {ThemePresenter} from '${client}theme-presenter.ts';import tokens from '${client}theme-tokens.module.css';document.body.classList.add(tokens.tokens);new ThemePresenter().apply({active:{colorScheme:'dark',tokens:{}},fontSizes:{text:20,code:18,terminal:18}});
 const data=${JSON.stringify(data)},locale={locale:'zh-CN',dshLocale:'zh-CN',revision:1},runtime={getSnapshot:()=>locale,subscribe:()=>()=>{},t:(k,p)=>translateMessage('zh-CN',k,p)},f=window.resumeFixture={calls:[],syncReads:[],pending:[],changed:[],delay:false,lose:false,blocked:false,showSync:false};
 const journal={read:()=>localStorage.getItem('resume'),write:v=>localStorage.setItem('resume',v),clear:()=>localStorage.removeItem('resume')};
 const call=async(e,p)=>{f.calls.push({e,p});const value=data[p.scope];if(e.endsWith('/preview')){const result=f.blocked?value.blocked:value.preview;if(f.delay)return new Promise(resolve=>f.pending.push(()=>resolve(result)));return result}if(f.lose){f.lose=false;throw Error('reply lost')}return value.receipt};
 const syncApi=createBusinessDashboardApi(async(e,p)=>{
  f.syncReads.push({e,p});
  const result=data[p.scope].receipt,recovery={reason:'team',pausedAt:result.preview.archivedAt,resumedAt:result.resumedAt};
  if(e==='business-sync/status')return [{mappingId:'ledger',nextRunAt:'2030-01-03T00:01:00.000Z',recovery,consecutiveFailures:0,quota:{rows:1,limit:50000}}];
  if(e==='business-sync/rules')return [{scope:p.scope,mappingId:'ledger',title:'账目采集',schedule:{kind:'every',seconds:60},definitionHash:'d'.repeat(64),enabled:true,running:true,revision:2}];
  if(e==='business-sync/runtime')return {scope:p.scope,managed:true,syncEnabled:true,revision:2};
  throw Error('未明确运行同步');
 });
 function App(){const [scope,setScope]=useState('SOC'),[host,setHost]=useState(0),[n,setN]=useState(0);f.scope=setScope;f.rebuild=()=>setHost(x=>x+1);f.rerender=()=>setN(x=>x+1);const api=useMemo(()=>createTeamWorkResumeApi(call,'owner',journal,()=>data.SOC.request.requestId),[host]);return <I18nProvider runtime={runtime}><TeamWorkResume key={host} scope={scope} api={api} changed={async()=>{f.changed.push(scope);if(f.showSync)f.rerender()}}/>{f.showSync&&f.changed.includes(scope)&&<BusinessSyncControls scope={scope} api={syncApi}/>}</I18nProvider>}createRoot(document.getElementById('root')).render(<App/>);`
 const result=await build({configFile:false,root,logLevel:'error',resolve:{alias:{'@teloa/contract':root+'packages/contract/src/index.ts'}},plugins:[{name:'team-work-resume',enforce:'pre',resolveId:id=>id.endsWith('team-work-resume')?entryId:null,load:id=>id===entryId?entry:null}],define:{'process.env.NODE_ENV':'"development"'},build:{write:false,minify:false,rollupOptions:{external:(id:string)=>id.startsWith('node:'),treeshake:{moduleSideEffects:false}},lib:{entry:'team-work-resume',name:'TeamWorkResumeFixture',formats:['iife']}}})
 const bundle=Array.isArray(result)?result[0]:result;assert.ok(bundle&&'output'in bundle);script=bundle.output.find(item=>item.type==='chunk')!.code;styles=bundle.output.flatMap(item=>item.type==='asset'&&item.fileName.endsWith('.css')?[String(item.source)]:[]).join('\n');browser=await loadPlaywright().chromium.launch(launchOptions())
},{timeout:60000})
after(async()=>{await browser?.close()})
async function open(t:any){
 const page=await browser.newPage({viewport:{width:390,height:844}});t.after(()=>page.close());page.setDefaultTimeout(5000);const errors:string[]=[];page.on('pageerror',(e:Error)=>errors.push(e.message))
 await page.route('**/*',(route:any)=>route.request().url()==='http://127.0.0.1/resume'?route.fulfill({contentType:'text/html',body:'<html lang="zh-CN"><meta name="viewport" content="width=device-width,initial-scale=1"><body><div id="root"></div></body></html>'}):route.abort());await page.goto('http://127.0.0.1/resume');await page.addStyleTag({content:styles+'body{margin:16px;background:var(--teloa-main);color:var(--teloa-text)}'});await page.addScriptTag({content:script});await page.locator('summary').first().waitFor();return {page,errors}
}
test('按需检查，不因展开或重渲染请求；暂停说明可见，阻塞分页复用原结果且无法确认',async t=>{
 const {page,errors}=await open(t);await page.locator('summary').first().click();assert.equal(await page.evaluate(()=>(window as any).resumeFixture.calls.length),0)
 await page.evaluate(()=>{(window as any).resumeFixture.blocked=true;(window as any).resumeFixture.rerender()});await page.getByRole('button',{name:'检查恢复条件',exact:true}).click()
 await page.getByText('保留暂停：1 名员工、1 项自动化。',{exact:true}).waitFor();await page.getByRole('listitem').nth(19).waitFor();assert.equal(await page.getByRole('listitem').count(),20)
 await page.getByRole('button',{name:'查看更多待处理项',exact:true}).click();await page.getByRole('listitem').nth(39).waitFor();await page.getByRole('button',{name:'查看更多待处理项',exact:true}).click();await page.getByRole('listitem').nth(40).waitFor()
 assert.equal(await page.evaluate(()=>(window as any).resumeFixture.calls.length),1);assert.equal(await page.getByRole('button',{name:'恢复接单',exact:true}).count(),0);assert.equal(await page.evaluate(()=>document.documentElement.scrollWidth<=innerWidth+1),true)
 if(process.env.TELOA_TEAM_RESUME_SCREENSHOT){await page.evaluate(()=>window.scrollTo(0,0));await page.screenshot({path:process.env.TELOA_TEAM_RESUME_SCREENSHOT,fullPage:false})}
 assert.deepEqual(errors,[])
})
test('丢失响应后不重复生成请求，重建并核对原回执才刷新团队状态',async t=>{
 const {page,errors}=await open(t);await page.locator('summary').first().click();await page.getByRole('button',{name:'检查恢复条件',exact:true}).click();await page.getByText(/当前必需资源已就绪/).waitFor()
 await page.evaluate(()=>(window as any).resumeFixture.lose=true);await page.getByRole('button',{name:'恢复接单',exact:true}).click();await page.getByRole('alert').waitFor();assert.deepEqual(await page.evaluate(()=>(window as any).resumeFixture.changed),[])
 await page.evaluate(()=>(window as any).resumeFixture.rebuild());await page.locator('summary').first().click();const retry=page.getByRole('button',{name:'核对原恢复请求',exact:true});await retry.click();await page.getByRole('status').waitFor()
 assert.equal(await page.evaluate(()=>localStorage.getItem('resume')),null);assert.deepEqual(await page.evaluate(()=>(window as any).resumeFixture.changed),['SOC'])
 const calls=await page.evaluate(()=>(window as any).resumeFixture.calls.filter((v:any)=>v.e.endsWith('/confirm')));assert.equal(calls.length,2);assert.deepEqual(calls[0].p,calls[1].p);assert.deepEqual(errors,[])
})
test('切换业务后旧检查回包不显示在新业务，也不刷新新业务',async t=>{
 const {page,errors}=await open(t);await page.locator('summary').first().click();await page.evaluate(()=>(window as any).resumeFixture.delay=true);await page.getByRole('button',{name:'检查恢复条件',exact:true}).click();await page.waitForFunction(()=>(window as any).resumeFixture.pending.length===1)
 await page.evaluate(()=>{const f=(window as any).resumeFixture;f.scope('AppSec')});await page.getByRole('button',{name:'检查恢复条件',exact:true}).isEnabled()
 await page.evaluate(async()=>{const f=(window as any).resumeFixture;f.pending[0]();f.delay=false;await new Promise(resolve=>requestAnimationFrame(()=>requestAnimationFrame(resolve)))});assert.equal(await page.getByRole('button',{name:'恢复接单',exact:true}).count(),0);await page.getByRole('button',{name:'检查恢复条件',exact:true}).click();await page.getByText(/当前必需资源已就绪/).waitFor();await page.getByRole('button',{name:'恢复接单',exact:true}).click();await page.getByRole('status').waitFor()
 const calls=await page.evaluate(()=>(window as any).resumeFixture.calls);assert.deepEqual(calls.map((c:any)=>c.p.scope),['SOC','AppSec','AppSec']);assert.deepEqual(await page.evaluate(()=>(window as any).resumeFixture.changed),['AppSec']);assert.deepEqual(errors,[])
})
test('确认恢复后同步区显示暂停时间范围与下一周期，窄屏重渲染复用读取',async t=>{
 const {page,errors}=await open(t)
 await page.evaluate(()=>{(window as any).resumeFixture.showSync=true})
 await page.locator('summary').first().click()
 await page.getByRole('button',{name:'检查恢复条件',exact:true}).click()
 await page.getByText(/当前必需资源已就绪/).waitFor()
 assert.deepEqual(await page.evaluate(()=>(window as any).resumeFixture.syncReads),[])
 await page.getByRole('button',{name:'恢复接单',exact:true}).click()
 const sync=page.getByRole('region',{name:'数据同步',exact:true})
 await sync.getByText(/最近暂停时段.*2030/).waitFor()
 await sync.getByText(/下次周期同步.*2030/).waitFor()
 await page.evaluate(()=>{(window as any).resumeFixture.rerender()})
 assert.deepEqual(await page.evaluate(()=>(window as any).resumeFixture.syncReads.map((row:any)=>row.e).sort()),['business-sync/rules','business-sync/runtime','business-sync/status'])
 assert.equal(await page.evaluate(()=>document.documentElement.scrollWidth<=innerWidth+1),true)
 assert.deepEqual(errors,[])
})
