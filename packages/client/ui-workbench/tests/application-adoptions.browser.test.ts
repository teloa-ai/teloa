import test,{before,after} from 'node:test'
import assert from 'node:assert/strict'
import {fileURLToPath} from 'node:url'
import {build} from 'vite'
import {applicationAdoptionFixture} from '../../../contract/tests/fixtures/application-adoptions.ts'
// @ts-expect-error 复用仓库浏览器测试加载器。
import {loadPlaywright,launchOptions} from './fixtures/load-playwright.mjs'
let browser:any,script:string,styles:string
before(async()=>{
 const root=fileURLToPath(new URL('../../../../',import.meta.url)),client=fileURLToPath(new URL('../src/client/',import.meta.url)),entryId=root+'__application_adoptions.tsx'
 const entry=`import React,{useMemo,useState} from 'react';import {createRoot} from 'react-dom/client';import {ApplicationAdoptionPanel} from '${client}ApplicationAdoptionPanel.tsx';import {createApplicationAdoptionApi} from '${client}application-adoption-api.ts';import {I18nProvider} from '${client}i18n/provider.tsx';import {translateMessage} from '${client}i18n/messages.ts';import {ThemePresenter} from '${client}theme-presenter.ts';import tokens from '${client}theme-tokens.module.css';document.body.classList.add(tokens.tokens);const theme=new ThemePresenter();theme.apply({active:{colorScheme:'light',tokens:{}},fontSizes:{text:20,code:18,terminal:18}});
 const data=${JSON.stringify(applicationAdoptionFixture(25))},locale={locale:'zh-CN',dshLocale:'zh-CN',revision:1},runtime={getSnapshot:()=>locale,subscribe:()=>()=>{},t:(key,params)=>translateMessage('zh-CN',key,params)};
 const f=window.adoptionFixture={calls:[],pending:[],lose:false,delay:false,applied:0,changed:0},journal={read:()=>localStorage.getItem('adoption'),write:v=>localStorage.setItem('adoption',v),clear:()=>localStorage.removeItem('adoption')};
 const call=async(endpoint,payload)=>{f.calls.push({endpoint,payload});if(endpoint.endsWith('/directory')){if(f.failDirectory)throw Error('directory failed');const original=f.applied?data.latest:data.directory,result=payload.loadId===data.loadId?original:{items:original.items.map(s=>({...s,loadId:payload.loadId,title:s.title+' 新业务'}))};if(f.delay)return new Promise(resolve=>f.pending.push(()=>resolve(result)));return result}if(endpoint.endsWith('/candidates')){const i=data.directory.items.findIndex(s=>s.itemInstanceId===payload.itemInstanceId);return payload.cursor?{items:[data.candidates[i]],nextCursor:null}:{items:[],nextCursor:'00000000-0000-4000-8000-000000009999'}}if(endpoint.endsWith('/preview'))return data.preview;if(endpoint.endsWith('/history'))return {items:f.applied?[data.receipt]:[],nextBefore:null};if(endpoint.endsWith('/change')){f.applied=1;if(f.lose){f.lose=false;throw Error('response lost')}return data.receipt}throw Error('unexpected endpoint')};
 function App(){const [host,setHost]=useState(0),[loadId,setLoad]=useState(data.loadId);f.rebuild=()=>setHost(v=>v+1);f.switch=()=>setLoad('00000000-0000-4000-8000-000000000099');f.returnOriginal=()=>setLoad(data.loadId);f.dark=()=>theme.apply({active:{colorScheme:'dark',tokens:{}},fontSizes:{text:20,code:18,terminal:18}});const api=useMemo(()=>createApplicationAdoptionApi(call,data.owner,journal,()=>data.command.requestId),[host]);return <I18nProvider runtime={runtime}><ApplicationAdoptionPanel key={host} api={api} loadId={loadId} onChanged={()=>{f.changed++}}/></I18nProvider>};createRoot(document.getElementById('root')).render(<App/>);`
 const result=await build({configFile:false,root,logLevel:'error',resolve:{alias:{'@teloa/contract':root+'packages/contract/src/index.ts'}},plugins:[{name:'application-adoptions',enforce:'pre',resolveId:id=>id.endsWith('application-adoptions')?entryId:null,load:id=>id===entryId?entry:null}],define:{'process.env.NODE_ENV':'"development"'},build:{write:false,minify:false,rollupOptions:{external:(id:string)=>id.startsWith('node:'),treeshake:{moduleSideEffects:false}},lib:{entry:'application-adoptions',name:'ApplicationAdoptionsFixture',formats:['iife']}}})
 const bundle=Array.isArray(result)?result[0]:result;assert.ok(bundle&&'output'in bundle);script=bundle.output.find(item=>item.type==='chunk')!.code;styles=bundle.output.flatMap(item=>item.type==='asset'&&item.fileName.endsWith('.css')?[String(item.source)]:[]).join('\n');browser=await loadPlaywright().chromium.launch(launchOptions())
},{timeout:60000})
after(async()=>{await browser?.close()})
async function open(t:any){
 const page=await browser.newPage({viewport:{width:390,height:844}});t.after(()=>page.close());page.setDefaultTimeout(5000);const errors:string[]=[];page.on('pageerror',(e:Error)=>errors.push(e.message))
 await page.route('**/*',(route:any)=>route.request().url()==='http://127.0.0.1/applications'?route.fulfill({contentType:'text/html',body:'<html lang="zh-CN"><meta name="viewport" content="width=device-width,initial-scale=1"><body><div id="root"></div></body></html>'}):route.abort());await page.goto('http://127.0.0.1/applications');await page.addStyleTag({content:styles+'body{margin:16px;background:var(--teloa-main);color:var(--teloa-text)}'});await page.addScriptTag({content:script});await page.getByText('应用采用版本',{exact:true}).waitFor()
 const choose=async(i:number)=>{await page.getByText('查找已安装版本',{exact:true}).nth(i).click();await page.getByRole('button',{name:'继续查找已安装版本',exact:true}).click();await page.getByRole('combobox').nth(i).selectOption({label:'日志应用 '+(i+1)+' · 2.0.0'})}
 const prepare=async()=>{await choose(0);await choose(1);await page.getByRole('button',{name:'预览所选变更（2）',exact:true}).click();await page.getByRole('region',{name:'应用版本变更'}).waitFor()}
 return {page,errors,prepare,choose}
}
test('首次展开才读取目录，候选空页仍可继续查找；折叠保留选择，变更只刷新本包',async t=>{
 const {page,errors,prepare}=await open(t);assert.equal(await page.evaluate(()=>(window as any).adoptionFixture.calls.length),0)
 await page.getByText('应用采用版本',{exact:true}).click();await page.getByRole('combobox').nth(19).waitFor();assert.equal(await page.getByRole('combobox').count(),20);assert.equal(await page.evaluate(()=>(window as any).adoptionFixture.calls.length),1)
 await prepare();assert.equal(await page.evaluate(()=>(window as any).adoptionFixture.calls.filter((c:any)=>c.endpoint.endsWith('/candidates')).length),4);assert.equal(await page.getByText('没有匹配的已安装版本。请先在市场安装所需版本。',{exact:true}).count(),0)
 await page.getByText('应用采用版本',{exact:true}).click();await page.getByText('应用采用版本',{exact:true}).click();assert.match(await page.getByRole('combobox').first().inputValue(),/000000001000$/);assert.equal(await page.evaluate(()=>(window as any).adoptionFixture.calls.filter((c:any)=>c.endpoint.endsWith('/directory')).length),1)
 const button=page.getByRole('button',{name:'确认采用',exact:true});assert.equal(await button.isDisabled(),true);await page.getByText('查看 2 项版本变化',{exact:true}).click();await page.evaluate(()=>(window as any).adoptionFixture.dark());await page.getByRole('region',{name:'应用版本变更'}).scrollIntoViewIfNeeded();assert.equal(await page.evaluate(()=>document.documentElement.scrollWidth<=window.innerWidth+1),true)
 if(process.env.TELOA_APPLICATION_ADOPTION_SCREENSHOT)await page.screenshot({path:process.env.TELOA_APPLICATION_ADOPTION_SCREENSHOT,fullPage:false})
 await page.getByRole('checkbox').check();await button.click();await page.getByText('原应用版本请求已完成。这里显示重新读取的当前采用。',{exact:true}).waitFor();await page.waitForFunction(()=>(window as any).adoptionFixture.calls.filter((c:any)=>c.endpoint.endsWith('/directory')).length===2)
 await page.getByText('应用版本切换历史',{exact:true}).click();await page.getByRole('button',{name:'预览恢复此批次'}).waitFor();await page.getByText('应用版本切换历史',{exact:true}).click();await page.getByText('应用版本切换历史',{exact:true}).click();assert.equal(await page.evaluate(()=>(window as any).adoptionFixture.calls.filter((c:any)=>c.endpoint.endsWith('/history')).length),1);assert.equal(await page.evaluate(()=>(window as any).adoptionFixture.changed),1);assert.deepEqual(errors,[])
})
test('丢回包后重建页面，重新确认同一个请求并清除本地重试记录',async t=>{
 const {page,errors,prepare}=await open(t);await page.getByText('应用采用版本',{exact:true}).click();await page.getByRole('combobox').nth(1).waitFor();await prepare();await page.evaluate(()=>(window as any).adoptionFixture.lose=true)
 const compatibility=page.getByText('远端服务使用当前部署。所选应用版本的兼容性待核验。',{exact:true});await compatibility.waitFor()
 await page.getByRole('checkbox').check();await page.getByRole('button',{name:'确认采用',exact:true}).click();await page.getByRole('alert').waitFor();assert.ok(await page.evaluate(()=>localStorage.getItem('adoption')))
 await page.evaluate(()=>(window as any).adoptionFixture.rebuild());await page.getByText('应用采用版本',{exact:true}).click();await page.getByRole('button',{name:'核对原恢复请求',exact:true}).click();await page.getByText('原应用版本请求已完成。这里显示重新读取的当前采用。',{exact:true}).waitFor()
 await compatibility.waitFor()
 const sent=await page.evaluate(()=>(window as any).adoptionFixture.calls.filter((c:any)=>c.endpoint.endsWith('/change')).map((c:any)=>c.payload));assert.equal(sent.length,2);assert.deepEqual(sent[0],sent[1]);assert.equal(await page.evaluate(()=>localStorage.getItem('adoption')),null);assert.deepEqual(errors,[])
})
test('跨团队迟到目录不能覆盖新团队，刷新失败保留当前事实',async t=>{
 const {page,errors}=await open(t);await page.evaluate(()=>(window as any).adoptionFixture.delay=true);await page.getByText('应用采用版本',{exact:true}).click();await page.waitForFunction(()=>(window as any).adoptionFixture.pending.length===1)
 await page.evaluate(()=>{const f=(window as any).adoptionFixture;f.delay=false;f.switch()});await page.getByText('应用条目 1 新业务',{exact:true}).waitFor();await page.evaluate(()=>(window as any).adoptionFixture.pending.shift()());assert.equal(await page.getByText('应用条目 1',{exact:true}).count(),0)
 await page.evaluate(()=>(window as any).adoptionFixture.failDirectory=true);await page.getByRole('button',{name:'刷新应用版本',exact:true}).click();await page.getByRole('alert').waitFor();assert.equal(await page.getByText('应用条目 1 新业务',{exact:true}).count(),1);assert.deepEqual(errors,[])
})

test('另一个团队只提示原采用请求，返回原团队后才允许恢复且沿用同一请求',async t=>{
 const {page,errors,prepare}=await open(t);await page.getByText('应用采用版本',{exact:true}).click();await page.getByRole('combobox').nth(1).waitFor();await prepare()
 await page.evaluate(()=>(window as any).adoptionFixture.lose=true);await page.getByRole('checkbox').check();await page.getByRole('button',{name:'确认采用',exact:true}).click();await page.getByRole('alert').waitFor()
 const original=await page.evaluate(()=>localStorage.getItem('adoption'));assert.ok(original)
 await page.evaluate(()=>(window as any).adoptionFixture.switch());await page.getByText('另一个团队有待核对的版本采用请求，请返回原团队处理。',{exact:true}).waitFor()
 assert.equal(await page.getByRole('button',{name:'核对原恢复请求',exact:true}).count(),0);assert.equal(await page.evaluate(()=>localStorage.getItem('adoption')),original)
 assert.equal(await page.evaluate(()=>(window as any).adoptionFixture.calls.filter((c:any)=>c.endpoint.endsWith('/change')).length),1)
 await page.evaluate(()=>(window as any).adoptionFixture.returnOriginal());await page.getByRole('button',{name:'核对原恢复请求',exact:true}).click();await page.getByText('原应用版本请求已完成。这里显示重新读取的当前采用。',{exact:true}).waitFor()
 const calls=await page.evaluate(()=>(window as any).adoptionFixture.calls.filter((c:any)=>c.endpoint.endsWith('/change')).map((c:any)=>c.payload));assert.equal(calls.length,2);assert.deepEqual(calls[0],calls[1]);assert.equal(await page.evaluate(()=>localStorage.getItem('adoption')),null);assert.deepEqual(errors,[])
})
