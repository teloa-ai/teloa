import test,{before,after} from 'node:test'
import assert from 'node:assert/strict'
import {fileURLToPath} from 'node:url'
import {build} from 'vite'
import {knowledgeAdoptionFixture} from '../../../contract/tests/fixtures/knowledge-adoptions.ts'
// @ts-expect-error 复用仓库浏览器测试加载器。
import {loadPlaywright,launchOptions} from './fixtures/load-playwright.mjs'
let browser:any,script:string,styles:string
before(async()=>{
 const root=fileURLToPath(new URL('../../../../',import.meta.url)),client=fileURLToPath(new URL('../src/client/',import.meta.url)),entryId=root+'__knowledge_adoptions.tsx'
 const entry=`import React,{useMemo,useState} from 'react';import {createRoot} from 'react-dom/client';import {KnowledgeAdoptionPanel} from '${client}KnowledgeAdoptionPanel.tsx';import {createKnowledgeAdoptionApi} from '${client}knowledge-adoption-api.ts';import {I18nProvider} from '${client}i18n/provider.tsx';import {translateMessage} from '${client}i18n/messages.ts';import {ThemePresenter} from '${client}theme-presenter.ts';import tokens from '${client}theme-tokens.module.css';document.body.classList.add(tokens.tokens);const theme=new ThemePresenter();theme.apply({active:{colorScheme:'light',tokens:{}},fontSizes:{text:20,code:18,terminal:18}});
 const data=${JSON.stringify(knowledgeAdoptionFixture(25))},locale={locale:'zh-CN',dshLocale:'zh-CN',revision:1},runtime={getSnapshot:()=>locale,subscribe:()=>()=>{},t:(key,params)=>translateMessage('zh-CN',key,params)};
 const f=window.adoptionFixture={calls:[],pending:[],lose:false,delay:false,applied:0,changed:0},journal={read:()=>localStorage.getItem('adoption'),write:v=>localStorage.setItem('adoption',v),clear:()=>localStorage.removeItem('adoption')};
 const call=async(endpoint,payload)=>{f.calls.push({endpoint,payload});if(endpoint.endsWith('/directory')){if(f.failDirectory)throw Error('directory failed');const original=f.applied?data.latest:data.directory,result=payload.loadId===data.loadId?original:{...original,items:original.items.map(s=>({...s,loadId:payload.loadId,title:s.title+' 新业务'})),targets:original.targets.map(s=>({...s,loadId:payload.loadId}))};if(f.delay)return new Promise(resolve=>f.pending.push(()=>resolve(result)));return result}if(endpoint.endsWith('/preview'))return data.preview;if(endpoint.endsWith('/history'))return {items:f.applied?[data.receipt]:[]};if(endpoint.endsWith('/change')){f.applied=1;if(f.lose){f.lose=false;throw Error('response lost')}return data.receipt}throw Error('unexpected endpoint')};
 function App(){const [host,setHost]=useState(0),[loadId,setLoad]=useState(data.loadId);f.rebuild=()=>setHost(v=>v+1);f.switch=()=>setLoad('00000000-0000-4000-8000-000000000099');f.returnOriginal=()=>setLoad(data.loadId);f.dark=()=>theme.apply({active:{colorScheme:'dark',tokens:{}},fontSizes:{text:20,code:18,terminal:18}});const api=useMemo(()=>createKnowledgeAdoptionApi(call,data.owner,journal,()=>data.command.requestId),[host]);return <I18nProvider runtime={runtime}><KnowledgeAdoptionPanel key={host} api={api} loadId={loadId} onChanged={()=>{f.changed++}}/></I18nProvider>};createRoot(document.getElementById('root')).render(<App/>);`
 const result=await build({configFile:false,root,logLevel:'error',resolve:{alias:{'@teloa/contract':root+'packages/contract/src/index.ts'}},plugins:[{name:'knowledge-adoptions',enforce:'pre',resolveId:id=>id.endsWith('knowledge-adoptions')?entryId:null,load:id=>id===entryId?entry:null}],define:{'process.env.NODE_ENV':'"development"'},build:{write:false,minify:false,rollupOptions:{external:(id:string)=>id.startsWith('node:'),treeshake:{moduleSideEffects:false}},lib:{entry:'knowledge-adoptions',name:'KnowledgeAdoptionsFixture',formats:['iife']}}})
 const bundle=Array.isArray(result)?result[0]:result;assert.ok(bundle&&'output'in bundle);script=bundle.output.find(item=>item.type==='chunk')!.code;styles=bundle.output.flatMap(item=>item.type==='asset'&&item.fileName.endsWith('.css')?[String(item.source)]:[]).join('\n');browser=await loadPlaywright().chromium.launch(launchOptions())
},{timeout:60000})
after(async()=>{await browser?.close()})
async function open(t:any){
 const page=await browser.newPage({viewport:{width:390,height:844}});t.after(()=>page.close());page.setDefaultTimeout(5000);const errors:string[]=[];page.on('pageerror',(e:Error)=>errors.push(e.message))
 await page.route('**/*',(route:any)=>route.request().url()==='http://127.0.0.1/knowledge'?route.fulfill({contentType:'text/html',body:'<html lang="zh-CN"><meta name="viewport" content="width=device-width,initial-scale=1"><body><div id="root"></div></body></html>'}):route.abort());await page.goto('http://127.0.0.1/knowledge');await page.addStyleTag({content:styles+'body{margin:16px;background:var(--teloa-main);color:var(--teloa-text)}'});await page.addScriptTag({content:script});await page.getByText('知识采用版本',{exact:true}).waitFor()
 const prepare=async()=>{await page.getByRole('combobox').nth(0).selectOption({label:'知识 1 · 2.0.0'});await page.getByRole('combobox').nth(1).selectOption({label:'知识 2 · 2.0.0'});await page.getByRole('button',{name:'预览所选变更（2）',exact:true}).click();await page.getByRole('region',{name:'知识切换影响'}).waitFor()}
 return {page,errors,prepare}
}
test('候选与历史按需读取，分批挂载、折叠和重开保留选择，不重复刷新；明确确认后才切换',async t=>{
 const {page,errors,prepare}=await open(t);assert.equal(await page.evaluate(()=>(window as any).adoptionFixture.calls.length),0)
 await page.getByText('知识采用版本',{exact:true}).click();await page.getByRole('combobox').nth(19).waitFor();assert.equal(await page.getByRole('combobox').count(),20)
 await page.getByRole('combobox').first().selectOption({label:'知识 1 · 2.0.0'});await page.getByText('知识采用版本',{exact:true}).click();await page.getByText('知识采用版本',{exact:true}).click();assert.match(await page.getByRole('combobox').first().inputValue(),/000000000101$/)
 await page.getByRole('button',{name:'查看更多差异'}).click();assert.equal(await page.getByRole('combobox').count(),25);assert.equal(await page.evaluate(()=>(window as any).adoptionFixture.calls.length),1)
 await prepare();assert.equal(await page.evaluate(()=>(window as any).adoptionFixture.applied),0);const impact=page.getByRole('region',{name:'知识切换影响'});assert.equal(await impact.getByRole('button',{name:'确认采用',exact:true}).isDisabled(),true)
 await page.evaluate(()=>(window as any).adoptionFixture.dark());await impact.scrollIntoViewIfNeeded();assert.equal(await page.evaluate(()=>document.documentElement.scrollWidth<=window.innerWidth+1),true)
 if(process.env.TELOA_PACKAGE_KNOWLEDGE_SCREENSHOT)await page.screenshot({path:process.env.TELOA_PACKAGE_KNOWLEDGE_SCREENSHOT,fullPage:false})
 await impact.getByRole('checkbox').check();await impact.getByRole('button',{name:'确认采用',exact:true}).click();await page.getByText('原知识采用请求已完成。',{exact:true}).waitFor();await page.waitForFunction(()=>(window as any).adoptionFixture.calls.filter((c:any)=>c.endpoint.endsWith('/directory')).length===2)
 await page.getByText('知识切换历史',{exact:true}).click();await page.getByRole('button',{name:'预览恢复此批次'}).waitFor();await page.getByText('知识切换历史',{exact:true}).click();await page.getByText('知识切换历史',{exact:true}).click();assert.equal(await page.evaluate(()=>(window as any).adoptionFixture.calls.filter((c:any)=>c.endpoint.endsWith('/history')).length),1);assert.equal(await page.evaluate(()=>(window as any).adoptionFixture.changed),1);assert.deepEqual(errors,[])
})
test('提交回包丢失后重建页面，继续核对同一个请求，不生成第二次变更',async t=>{
 const {page,errors,prepare}=await open(t);await page.getByText('知识采用版本',{exact:true}).click();await page.getByRole('combobox').nth(1).waitFor();await prepare();await page.evaluate(()=>(window as any).adoptionFixture.lose=true)
 await page.getByRole('checkbox').check();await page.getByRole('button',{name:'确认采用',exact:true}).click();await page.getByRole('alert').waitFor();assert.ok(await page.evaluate(()=>localStorage.getItem('adoption')))
 await page.evaluate(()=>(window as any).adoptionFixture.rebuild());await page.getByText('知识采用版本',{exact:true}).click();await page.getByRole('button',{name:'核对原恢复请求',exact:true}).click();await page.getByText('原知识采用请求已完成。',{exact:true}).waitFor()
 const sent=await page.evaluate(()=>(window as any).adoptionFixture.calls.filter((c:any)=>c.endpoint.endsWith('/change')).map((c:any)=>c.payload));assert.equal(sent.length,2);assert.deepEqual(sent[0],sent[1]);assert.equal(await page.evaluate(()=>localStorage.getItem('adoption')),null);assert.deepEqual(errors,[])
})
test('切换团队后迟到目录不覆盖当前团队，读取失败也不清除已显示的事实',async t=>{
 const {page,errors}=await open(t);await page.evaluate(()=>(window as any).adoptionFixture.delay=true);await page.getByText('知识采用版本',{exact:true}).click();await page.waitForFunction(()=>(window as any).adoptionFixture.pending.length===1)
 await page.evaluate(()=>{const f=(window as any).adoptionFixture;f.delay=false;f.switch()});await page.getByText('运营知识条目 1 新业务',{exact:true}).waitFor();await page.evaluate(()=>(window as any).adoptionFixture.pending.shift()());assert.equal(await page.getByText('运营知识条目 1',{exact:true}).count(),0);await page.evaluate(()=>(window as any).adoptionFixture.failDirectory=true);await page.getByRole('button',{name:'刷新知识版本',exact:true}).click();await page.getByRole('alert').waitFor();assert.equal(await page.getByText('运营知识条目 1 新业务',{exact:true}).count(),1);assert.deepEqual(errors,[])
})

test('另一个团队只提示原采用请求，返回原团队后才允许恢复且沿用同一请求',async t=>{
 const {page,errors,prepare}=await open(t);await page.getByText('知识采用版本',{exact:true}).click();await page.getByRole('combobox').nth(1).waitFor();await prepare()
 await page.evaluate(()=>(window as any).adoptionFixture.lose=true);await page.getByRole('checkbox').check();await page.getByRole('button',{name:'确认采用',exact:true}).click();await page.getByRole('alert').waitFor()
 const original=await page.evaluate(()=>localStorage.getItem('adoption'));assert.ok(original)
 await page.evaluate(()=>(window as any).adoptionFixture.switch());await page.getByText('另一个团队有待核对的版本采用请求，请返回原团队处理。',{exact:true}).waitFor()
 assert.equal(await page.getByRole('button',{name:'核对原恢复请求',exact:true}).count(),0);assert.equal(await page.evaluate(()=>localStorage.getItem('adoption')),original)
 assert.equal(await page.evaluate(()=>(window as any).adoptionFixture.calls.filter((c:any)=>c.endpoint.endsWith('/change')).length),1)
 await page.evaluate(()=>(window as any).adoptionFixture.returnOriginal());await page.getByRole('button',{name:'核对原恢复请求',exact:true}).click();await page.getByText('原知识采用请求已完成。',{exact:true}).waitFor()
 const calls=await page.evaluate(()=>(window as any).adoptionFixture.calls.filter((c:any)=>c.endpoint.endsWith('/change')).map((c:any)=>c.payload));assert.equal(calls.length,2);assert.deepEqual(calls[0],calls[1]);assert.equal(await page.evaluate(()=>localStorage.getItem('adoption')),null);assert.deepEqual(errors,[])
})
