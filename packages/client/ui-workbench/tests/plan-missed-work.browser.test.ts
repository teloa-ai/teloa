import test from 'node:test'
import assert from 'node:assert/strict'
import {fileURLToPath} from 'node:url'
import {build} from 'vite'
// @ts-expect-error 复用当前工作树的浏览器加载器。
import {loadPlaywright,launchOptions} from './fixtures/load-playwright.mjs'

test('真实调度摘要展示遗漏日程与事件，窄屏大字号无溢出，刷新失败保留事实且旧响应不冒充已补齐',{timeout:40000},async t=>{
 const root=fileURLToPath(new URL('../../../../',import.meta.url)),client=fileURLToPath(new URL('../src/client/',import.meta.url)),entryId=root+'__plan_missed_work.tsx'
 const entry=`import React from 'react';import {createRoot} from 'react-dom/client';import {PlanScheduleSummary} from '${client}PlanScheduleSummary.tsx';import {readPlanScheduleSummary} from '${client}plan-schedule-summary.ts';import {I18nProvider} from '${client}i18n/provider.tsx';import {translateMessage} from '${client}i18n/messages.ts';import {ThemePresenter} from '${client}theme-presenter.ts';
 new ThemePresenter().apply({active:{colorScheme:'light',tokens:{}},fontSizes:{text:20,code:18,terminal:18}});
 const planId='11111111-1111-4111-8111-111111111111',overview={planId,planVersion:5,state:'active',nextAt:'2026-11-12T01:00:00.000Z',latest:null,latestSkip:null,missed:{schedule:{fromAt:'2025-12-01T01:00:00.000Z',throughAt:'2026-11-11T00:00:00.000Z',windows:3},events:{fromAt:'2026-11-01T01:00:00.000Z',throughAt:'2026-11-10T00:00:00.000Z',count:8}}};
 const locale={locale:'zh-CN',dshLocale:'zh-CN',revision:1},runtime={getSnapshot:()=>locale,subscribe:()=>()=>{},t:(key,params)=>translateMessage('zh-CN',key,params)},f=window.planRecoveryFixture={set:()=>{},retries:0,opened:[]};
 function App(){const [mode,setMode]=React.useState('ready');f.set=setMode;const {missed,...legacy}=overview;const value=readPlanScheduleSummary(mode==='unavailable'?{available:false,overview:null,health:null}:{available:true,overview:mode==='legacy'?legacy:overview,health:null},planId);return <I18nProvider runtime={runtime}><PlanScheduleSummary value={value} error={mode==='failed'?'刷新失败，已保留先前读取的记录':undefined} retry={()=>{f.retries++;setMode('ready')}} openTask={id=>f.opened.push(id)}/></I18nProvider>};createRoot(document.getElementById('root')).render(<App/>);`
 const result=await build({configFile:false,root,logLevel:'error',resolve:{alias:{'@teloa/contract':root+'packages/contract/src/index.ts'}},plugins:[{name:'plan-missed-work',enforce:'pre',resolveId:id=>id.endsWith('plan-missed-work')?entryId:null,load:id=>id===entryId?entry:null}],define:{'process.env.NODE_ENV':'"development"'},build:{write:false,minify:false,rollupOptions:{external:(id:string)=>id.startsWith('node:')},lib:{entry:'plan-missed-work',name:'PlanMissedWork',formats:['iife']}}})
 const bundle=Array.isArray(result)?result[0]:result;assert.ok(bundle&&'output' in bundle)
 const browser=await loadPlaywright().chromium.launch(launchOptions());t.after(()=>browser.close())
 const page=await browser.newPage({viewport:{width:390,height:844}});page.setDefaultTimeout(3000);const errors:string[]=[];page.on('pageerror',(e:Error)=>errors.push(e.message))
 await page.route('**/*',(route:any)=>route.request().url()==='http://127.0.0.1/plan-missed'?route.fulfill({contentType:'text/html',body:'<html lang="zh-CN"><meta name="viewport" content="width=device-width, initial-scale=1"><body><div id="root"></div></body></html>'}):route.abort())
 await page.goto('http://127.0.0.1/plan-missed');await page.addStyleTag({content:bundle.output.flatMap(item=>item.type==='asset'&&item.fileName.endsWith('.css')?[String(item.source)]:[]).join('\n')});await page.addScriptTag({content:bundle.output.find(item=>item.type==='chunk')!.code})
 const title=page.getByText('恢复时保留的遗漏记录',{exact:true});await title.waitFor()
 await page.getByText(/日程遗漏共 3 段/).waitFor();await page.getByText(/尚未领取的历史事件 8 条/).waitFor()
 const text=await page.locator('body').innerText();assert.match(text,/2025/);assert.match(text,/2026/);assert.match(text,/补跑需明确确认/)
 assert.equal(await page.evaluate(()=>document.documentElement.scrollWidth<=window.innerWidth+1),true)
 if(process.env.TELOA_PLAN_RECOVERY_SCREENSHOT)await page.screenshot({path:process.env.TELOA_PLAN_RECOVERY_SCREENSHOT,fullPage:true})
 await page.evaluate(()=>(window as any).planRecoveryFixture.set('failed'));await page.getByRole('alert').waitFor();assert.equal(await title.count(),1)
 await page.getByRole('alert').getByRole('button').click();await page.waitForFunction(()=>(window as any).planRecoveryFixture.retries===1);assert.equal(await title.count(),1)
 await page.evaluate(()=>(window as any).planRecoveryFixture.set('legacy'));await title.waitFor({state:'hidden'});assert.doesNotMatch(await page.locator('body').innerText(),/全部补齐|没有遗漏/)
 await page.evaluate(()=>(window as any).planRecoveryFixture.set('unavailable'));await page.getByText(/未启用|不可用|未连接|未装配|没有连接/).first().waitFor();assert.equal(await title.count(),0)
 assert.deepEqual(await page.evaluate(()=>(window as any).planRecoveryFixture.opened),[]);assert.deepEqual(errors,[])
})
