import test from 'node:test'
import assert from 'node:assert/strict'
import {mkdtemp,writeFile,rm} from 'node:fs/promises'
import {fileURLToPath} from 'node:url'
import {join} from 'node:path'
import {build} from 'vite'
// @ts-expect-error 复用项目浏览器测试加载器。
import {loadPlaywright,launchOptions} from './fixtures/load-playwright.mjs'

test('已安装技能页面的团队采用：批量选择、恢复、原请求重试与迟到响应隔离',{timeout:90000},async t=>{
 const root=fileURLToPath(new URL('../../../../',import.meta.url)),client=fileURLToPath(new URL('../src/client/',import.meta.url)),fixture=fileURLToPath(new URL('./fixtures/skill-adoption-fixture.ts',import.meta.url)),temp=await mkdtemp(join(root,'.runtime-skill-adoption-'))
 t.after(()=>rm(temp,{recursive:true,force:true}))
 await writeFile(join(temp,'fixture.tsx'),`import React,{useMemo,useState} from 'react';import {createRoot} from 'react-dom/client';import {RealSkillInstallations} from ${JSON.stringify(join(client,'RealSkillInstallations.tsx'))};import {createSkillAdoptionApi} from ${JSON.stringify(join(client,'skill-adoption-api.ts'))};import {createSkillInstallApi} from ${JSON.stringify(join(client,'skill-install-api.ts'))};import {I18nProvider} from ${JSON.stringify(join(client,'i18n/provider.tsx'))};import {translateMessage} from ${JSON.stringify(join(client,'i18n/messages.ts'))};import {skillAdoptionFixture} from ${JSON.stringify(fixture)};
const f=skillAdoptionFixture(window.count||2),records=[f.current,f.target,f.third],state=window.fixture=f.fixture;
const call=async(endpoint,payload)=>{if(endpoint==='skill-installations/get')return records.find(r=>r.id===payload.installationId);if(endpoint==='skill-installations/list')return {items:records,usages:state.rows.map(r=>({loadId:r.loadId,itemInstanceId:r.itemInstanceId,installationId:r.current.installationId}))};return f.call(endpoint,payload)};
const journal={read:()=>localStorage.getItem('adoption-journal'),write:value=>localStorage.setItem('adoption-journal',value),clear:()=>localStorage.removeItem('adoption-journal')},snapshot={locale:'zh-CN',dshLocale:'zh-CN',revision:1},i18n={t:(key,params)=>translateMessage('zh-CN',key,params),getSnapshot:()=>snapshot,subscribe:()=>()=>{}};
function App(){const [epoch,setEpoch]=useState(0),[selected,setSelected]=useState(f.target.id),adoptions=useMemo(()=>createSkillAdoptionApi(call,journal),[epoch]),api=useMemo(()=>createSkillInstallApi(call,undefined,undefined,adoptions),[adoptions]);state.remount=()=>setEpoch(n=>n+1);state.switchTarget=()=>setSelected(f.third.id);return <I18nProvider runtime={i18n}><RealSkillInstallations key={epoch} api={api} selected={selected} select={setSelected}/></I18nProvider>};createRoot(document.getElementById('root')).render(<App/>);`)
 const built=await build({configFile:false,root,logLevel:'error',define:{'process.env.NODE_ENV':'"development"'},build:{write:false,minify:false,rollupOptions:{external:(id:string)=>id.startsWith('node:')},lib:{entry:join(temp,'fixture.tsx'),name:'SkillAdoptionFixture',formats:['iife']}}}),bundle=Array.isArray(built)?built[0]:built;assert.ok(bundle&&'output'in bundle)
 const script=bundle.output.find(item=>item.type==='chunk')!.code,styles=bundle.output.flatMap(item=>item.type==='asset'&&item.fileName.endsWith('.css')?[String(item.source)]:[]).join('\n'),browser=await loadPlaywright().chromium.launch(launchOptions());t.after(()=>browser.close())
 const mount=async(count=2)=>{const page=await browser.newPage({viewport:{width:1100,height:960}}),errors:string[]=[];page.setDefaultTimeout(6000);page.on('pageerror',(error:Error)=>errors.push(error.message));await page.route('**/*',(route:any)=>route.request().url()==='http://127.0.0.1/skill-adoption'?route.fulfill({contentType:'text/html',body:'<!doctype html><html lang="zh-CN"><body><div id="root"></div></body></html>'}):route.abort());await page.goto('http://127.0.0.1/skill-adoption');await page.evaluate((n:number)=>{(window as any).count=n},count);await page.addStyleTag({content:':root{--teloa-text:#e7e4dd;--teloa-muted:#aaa69e;--teloa-border:#49463f;--teloa-surface:#25231f;--teloa-font-body:1rem;--teloa-font-control:.9rem;--teloa-font-caption:.85rem;--teloa-font-page:1.5rem}*{box-sizing:border-box}html,body,#root{height:100%;margin:0;background:#1c1b18;color:#e7e4dd;font-family:system-ui}button{font:inherit;color:inherit;background:#39362f;border:1px solid #575247}'+styles});await page.addScriptTag({content:script});const panel=page.getByRole('region',{name:'团队采用',exact:true});await panel.getByRole('button',{name:'选择所有可切换项',exact:true}).waitFor();return {page,panel,errors}}
 const chooseAll=async(panel:any)=>{await panel.getByRole('button',{name:'选择所有可切换项',exact:true}).click();await panel.getByRole('button',{name:'查看采用差异',exact:true}).click();await panel.getByRole('region',{name:'采用变更预览',exact:true}).waitFor()}
 await t.test('52项分批展示，选择不重读目录，预览明确范围；窄屏和大字号不溢出',async()=>{
  const {page,panel,errors}=await mount(52);try{
   assert.equal(await panel.getByRole('checkbox').count(),20)
   await panel.getByRole('button',{name:'刷新采用状态',exact:true}).waitFor()
   assert.doesNotMatch(await panel.innerText(),/common\.[a-z]|market\.skill\.adoption\./)
   assert.equal(await page.evaluate(()=>(window as any).fixture.calls.filter((c:any)=>c.endpoint.endsWith('/history')).length),0)
   await panel.getByRole('checkbox').first().check();await panel.getByRole('checkbox').nth(1).check()
   assert.equal(await page.evaluate(()=>(window as any).fixture.calls.filter((c:any)=>c.endpoint.endsWith('/directory')).length),1)
   for(const width of [320,390,1100]){await page.setViewportSize({width,height:960});await page.evaluate(()=>{document.documentElement.style.fontSize='20px'});assert.ok(await panel.evaluate((element:HTMLElement)=>element.scrollWidth<=element.clientWidth+1));assert.ok(await page.locator('main').evaluate((element:HTMLElement)=>element.scrollWidth<=element.clientWidth+1))}
   await page.screenshot({path:'/tmp/teloa-skill-adoption-panel.png'})
   await chooseAll(panel);await panel.getByRole('button',{name:'取消预览',exact:true}).waitFor();await panel.getByText('涉及 52 项团队采用',{exact:true}).waitFor();assert.equal(await page.evaluate(()=>(window as any).fixture.commands.length),0)
   await panel.getByRole('button',{name:'应用这些变更',exact:true}).click();await panel.getByText(/采用操作已完成/).waitFor()
   assert.equal(await page.evaluate(()=>(window as any).fixture.commands[0].source.changes.length),52)
   assert.equal(await panel.getByRole('checkbox').first().isDisabled(),true);assert.deepEqual(errors,[])
  }finally{await page.close()}
 })
 await t.test('提交丢回包后重建API仍核对原批次，历史恢复继续走预览与采用',async()=>{
  const {page,panel,errors}=await mount();try{
   await page.evaluate(()=>(window as any).fixture.loseOnce=true);await chooseAll(panel);await panel.getByRole('button',{name:'应用这些变更',exact:true}).click();await panel.getByRole('button',{name:'核对原采用请求',exact:true}).waitFor()
   const original=await page.evaluate(()=>(window as any).fixture.commands[0]);await page.evaluate(()=>(window as any).fixture.remount());await panel.getByRole('button',{name:'核对原采用请求',exact:true}).click();await panel.getByText(/采用操作已完成/).waitFor()
   const commands=await page.evaluate(()=>(window as any).fixture.commands);assert.equal(commands.length,2);assert.deepEqual(commands[1],original);assert.equal(await page.evaluate(()=>localStorage.getItem('adoption-journal')),null)
   await panel.getByRole('button',{name:'最近 20 次采用记录',exact:true}).click();await panel.getByRole('button',{name:'预览恢复此前版本',exact:true}).click();await panel.getByRole('region',{name:'采用变更预览',exact:true}).getByText('2.0.0 1.0.0',{exact:true}).first().getByRole('img',{name:'改为',exact:true}).waitFor()
   await panel.getByRole('button',{name:'应用这些变更',exact:true}).click();await page.waitForFunction(()=>(window as any).fixture.rows.every((r:any)=>r.current.resourceVersion==='1.0.0'))
   assert.equal(await page.evaluate(()=>(window as any).fixture.commands[2].source.kind),'restore');assert.deepEqual(errors,[])
  }finally{await page.close()}
 })
 await t.test('切换安装后迟到的预览不能覆盖新目标或触发写入',async()=>{
  const {page,panel,errors}=await mount();try{
   await page.evaluate(()=>(window as any).fixture.holdPreview=true);await panel.getByRole('button',{name:'选择所有可切换项',exact:true}).click();await panel.getByRole('button',{name:'查看采用差异',exact:true}).click();await page.waitForFunction(()=>typeof (window as any).fixture.release==='function')
   await page.evaluate(()=>(window as any).fixture.switchTarget());await panel.getByRole('button',{name:'选择所有可切换项',exact:true}).waitFor();await page.evaluate(()=>(window as any).fixture.release())
   await chooseAll(panel);await panel.getByText('1.0.0 3.0.0',{exact:true}).first().getByRole('img',{name:'改为',exact:true}).waitFor();assert.equal(await panel.getByText('1.0.0 2.0.0',{exact:true}).count(),0);assert.equal(await page.evaluate(()=>(window as any).fixture.commands.length),0);assert.deepEqual(errors,[])
  }finally{await page.close()}
 })
})
