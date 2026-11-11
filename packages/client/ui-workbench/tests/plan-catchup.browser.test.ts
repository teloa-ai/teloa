import test from 'node:test'
import assert from 'node:assert/strict'
import {fileURLToPath} from 'node:url'
import {build} from 'vite'
// @ts-expect-error 当前工作树的浏览器加载器。
import {loadPlaywright,launchOptions} from './fixtures/load-playwright.mjs'

test('真实补跑面板按需加载、明确选择、原确认恢复和部分进度，窄屏大字号不溢出',{timeout:40000},async t=>{
 const root=fileURLToPath(new URL('../../../../',import.meta.url)),client=fileURLToPath(new URL('../src/client/',import.meta.url)),entryId=root+'__plan_catchup.tsx'
 const entry=`import React from 'react';import shell from '${client}TaskPage.module.css';import {createRoot} from 'react-dom/client';import {PlanCatchupPanel} from '${client}PlanCatchupPanel.tsx';import {createPlanCatchupApi} from '${client}plan-catchup-api.ts';import {I18nProvider} from '${client}i18n/provider.tsx';import {translateMessage} from '${client}i18n/messages.ts';import {ThemePresenter} from '${client}theme-presenter.ts';
 new ThemePresenter().apply({active:{colorScheme:'light',tokens:{}},fontSizes:{text:20,code:18,terminal:18}});
 const id=n=>String(n).repeat(8)+'-'+String(n).repeat(4)+'-4'+String(n).repeat(3)+'-8'+String(n).repeat(3)+'-'+String(n).repeat(12),planId=id(1),ownerId='owner',at='2026-10-09T01:00:00.000Z';
 const f=window.catchupFixture={calls:[],commands:[],saved:null,changes:0,failRead:false,opened:[]};let receipt;
 const api=createPlanCatchupApi(async(method,payload)=>{f.calls.push(method);
  if(method.endsWith('/history'))return {items:receipt?[{id:receipt.id,createdAt:receipt.createdAt,count:receipt.items.length}]:[],cursor:null};
  if(method.endsWith('/preview'))return {planId,planTitle:'原资料核对',planVersion:3,configVersion:2,request:payload,items:[1,2,3].map((n)=>({key:String(n).repeat(64),boundaryId:id(2),configVersion:2,occurrenceId:'2026-10-'+String(8+n).padStart(2,'0')+'T09:00[Asia/Singapore]',scheduledAt:'2026-10-'+String(8+n).padStart(2,'0')+'T01:00:00.000Z',eventId:null,state:n===3?'source-unavailable':'available',claimId:null})),hasMore:false,previewHash:'f'.repeat(64)};
  if(method.endsWith('/confirm')){f.commands.push(payload);receipt??={id:id(4),ownerId,planId,planVersion:3,configVersion:2,requestId:payload.requestId,createdAt:'2026-10-12T00:00:00.000Z',limits:payload.request.limits,items:payload.selectedKeys.map((key,index)=>({key,boundaryId:id(2),configVersion:2,occurrenceId:'2026-10-'+String(9+index).padStart(2,'0')+'T09:00[Asia/Singapore]',scheduledAt:'2026-10-'+String(9+index).padStart(2,'0')+'T01:00:00.000Z',eventId:null,claimId:id(5+index)}))};if(f.commands.length===1)throw Error('模拟响应丢失');return receipt;}
  if(method.endsWith('/progress')){if(f.failRead)throw Error('刷新失败');return {receipt,items:receipt.items.map((item,index)=>({claimId:item.claimId,task:index===0?{id:id(7),state:'completed'}:null,run:null,invalidated:false,failure:index===0?null:{phase:'dispatch',at,code:'teloa/forbidden'}}))};}
  throw Error(method);
 },{read:()=>f.saved,write:v=>{f.saved=v},clear:()=>{f.saved=null}},()=>id(3));
 const locale={locale:'zh-CN',dshLocale:'zh-CN',revision:1},runtime={getSnapshot:()=>locale,subscribe:()=>()=>{},t:(key,params)=>translateMessage('zh-CN',key,params)};
 createRoot(document.getElementById('root')).render(<I18nProvider runtime={runtime}><div className={shell.page}><PlanCatchupPanel plan={{id:planId,ownerId,version:3,configVersion:2,state:'active'}} api={api} missed={{schedule:{fromAt:at,throughAt:'2026-10-11T01:00:00.000Z',windows:1},events:null}} enabled={true} changed={()=>{f.changes++}} openTask={id=>f.opened.push(id)}/></div></I18nProvider>);`
 const result=await build({configFile:false,root,logLevel:'error',resolve:{alias:{'@teloa/contract':root+'packages/contract/src/index.ts'}},plugins:[{name:'plan-catchup-browser',enforce:'pre',resolveId:id=>id.endsWith('plan-catchup-browser')?entryId:null,load:id=>id===entryId?entry:null}],define:{'process.env.NODE_ENV':'"development"'},build:{write:false,minify:false,rollupOptions:{external:(id:string)=>id.startsWith('node:')},lib:{entry:'plan-catchup-browser',name:'PlanCatchup',formats:['iife']}}})
 const bundle=Array.isArray(result)?result[0]:result;assert.ok(bundle&&'output'in bundle)
 const browser=await loadPlaywright().chromium.launch(launchOptions());t.after(()=>browser.close())
 const page=await browser.newPage({viewport:{width:390,height:844}}),errors:string[]=[];page.setDefaultTimeout(4000);page.on('pageerror',(e:Error)=>errors.push(e.message))
 await page.route('**/*',(route:any)=>route.request().url()==='http://127.0.0.1/plan-catchup'?route.fulfill({contentType:'text/html',body:'<html lang="zh-CN"><meta name="viewport" content="width=device-width, initial-scale=1"><body><div id="root"></div></body></html>'}):route.abort())
 await page.goto('http://127.0.0.1/plan-catchup');await page.addStyleTag({content:bundle.output.flatMap(i=>i.type==='asset'&&i.fileName.endsWith('.css')?[String(i.source)]:[]).join('\n')});await page.addScriptTag({content:bundle.output.find(i=>i.type==='chunk')!.code})
 await page.getByText('遗漏与补跑',{exact:true}).waitFor();assert.deepEqual(await page.evaluate(()=>(window as any).catchupFixture.calls),[])
 await page.locator('summary').click();await page.getByText('还没有补跑批次。').waitFor()
 await page.getByLabel('最多预览次数（1–100）').fill('10');assert.deepEqual(await page.evaluate(()=>(window as any).catchupFixture.calls),['plans/catchup/history'])
 await page.getByRole('button',{name:'预览可补跑项',exact:true}).click();await page.getByText('来源不可用或已有业务任务').waitFor()
 assert.equal(await page.getByRole('checkbox').nth(2).isDisabled(),true);assert.equal(await page.getByRole('button',{name:'确认补跑 0 项'}).isDisabled(),true)
 await page.getByRole('checkbox').nth(0).check();await page.getByRole('checkbox').nth(1).check();await page.getByRole('button',{name:'确认补跑 2 项'}).click()
 await page.getByText(/原确认尚未核对/).waitFor();await page.getByRole('button',{name:'核对原确认'}).click();await page.getByText('已完成 1 / 2 项',{exact:true}).waitFor()
 await page.getByText(/本项暂未完成/).waitFor()
 assert.equal(await page.getByText('等待创建原任务',{exact:true}).count(),0)
 const commands=await page.evaluate(()=>(window as any).catchupFixture.commands);assert.equal(commands.length,2);assert.deepEqual(commands[0],commands[1]);assert.equal(await page.evaluate(()=>(window as any).catchupFixture.saved),null)
 assert.equal(await page.evaluate(()=>document.documentElement.scrollWidth<=window.innerWidth+1),true)
 if(process.env.TELOA_CATCHUP_SCREENSHOT)await page.screenshot({path:process.env.TELOA_CATCHUP_SCREENSHOT,fullPage:true})
 await page.evaluate(()=>{(window as any).catchupFixture.failRead=true});await page.getByRole('region',{name:'补跑实际进度'}).getByRole('button',{name:'读取当前状态'}).click()
 await page.getByRole('alert').waitFor();assert.equal(await page.getByText('已完成 1 / 2 项',{exact:true}).count(),1)
 await page.getByRole('region',{name:'补跑实际进度'}).getByRole('button',{name:'打开本次任务'}).first().click();assert.equal((await page.evaluate(()=>(window as any).catchupFixture.opened)).length,1)
 assert.deepEqual(errors,[])
})
