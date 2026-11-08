import assert from 'node:assert/strict'
import {test,before,after} from 'node:test'
import {mkdtemp,writeFile,rm,mkdir} from 'node:fs/promises'
import {fileURLToPath} from 'node:url'
import {join} from 'node:path'
import {build} from 'vite'
// @ts-expect-error 既有浏览器夹具为无声明的 MJS 模块。
import {launchOptions,loadPlaywright} from './fixtures/load-playwright.mjs'
const root=fileURLToPath(new URL('../../../../',import.meta.url)),client=fileURLToPath(new URL('../src/client/',import.meta.url))
const {chromium}=loadPlaywright()
let browser:any,script:string,styles:string,temp:string
const entry=`
import React from 'react';import {createRoot} from 'react-dom/client';
import {BusinessRecordPage} from '${client}BusinessRecordPage.tsx';
import {BusinessRecordFlow} from '${client}business-record-flow.ts';
import {createBusinessRecordApi} from '${client}business-record-api.ts';
import {I18nProvider} from '${client}i18n/provider.tsx';import {translateMessage} from '${client}i18n/messages.ts';
const locale=document.documentElement.lang,snapshot={locale,dshLocale:locale.startsWith('zh')?'zh':'en',revision:1},runtime={t:(key,params)=>translateMessage(locale,key,params),subscribe:()=>()=>{},getSnapshot:()=>snapshot};
const f=window.collectionsFixture={calls:[],sent:[],hold:null,pending:[],conflict:false,ignore:false},stamp='2026-11-08T00:00:00.000Z',hash='a'.repeat(64);
const rows=['current','previous','local','unclassified'].flatMap((status,i)=>Array.from({length:status==='current'?23:2},(_,n)=>({scope:'SOC',type:'alert',id:status+'-'+n,version:2,snapshotHash:hash,title:status+' record '+n,summary:'历史资料与任务仍保留。',source:status==='local'?'本地记录':'splunk/search',observedAt:stamp,receivedAt:stamp,quality:'complete',fields:[],...(n===1&&i>0?{deletedAt:stamp}:{})})));
const classify=row=>row.id.split('-')[0];
const api=createBusinessRecordApi(async(method,input,signal)=>{
 f.calls.push({method,input});
 if(method==='business-records/get'){const row=rows.find(row=>row.id===input.id);const {deletedAt,...previous}=row;return input.version?{...previous,version:input.version}:row}
 if(method!=='business-records/list')throw Error('Unexpected write');
 const matching=rows.filter(row=>(f.ignore||input.collection==='all'||classify(row)===input.collection)&&!!row.deletedAt===!!input.archived),offset=input.cursor?20:0,items=matching.slice(offset,offset+20);
 const result={schema:'teloa.business-data-page/v1',sourceId:'records',capturedAt:stamp,items,collection:{basis:hash,items:items.map(row=>({id:row.id,status:classify(row)}))},...(offset+20<matching.length?{nextCursor:'next-page'}:{})};
 if(f.hold===input.collection)await new Promise(resolve=>f.pending.push(resolve));
 if(input.cursor&&f.conflict)throw Object.assign(Error('changed'),{code:'teloa/conflict'});
 return result;
});
const objectType={format:'teloa.business-object-type/v1',id:'alert',version:'1.0.0',domain:'SOC',title:'告警',unit:'条',lead:'采集记录',sourceId:'records',fields:[]},definition={id:'alerts',title:'Records',kind:'records',objectType:'alert',fields:[],allowCreate:false,allowEdit:false,allowArchive:false};
const projection={mode:'saved',scope:'SOC',configurationHash:hash,configurationVersion:1,page:{kind:'records',definition,objectType,emptyState:'no-records'}};
const app=createRoot(document.getElementById('root')),flow=new BusinessRecordFlow(api,()=>{throw Error('Read-only fixture')});
f.release=()=>{f.hold=null;f.pending.splice(0).forEach(done=>done())};
app.render(<I18nProvider runtime={runtime}><BusinessRecordPage projection={projection} flow={flow} onDispatch={reference=>f.sent.push(reference)}/></I18nProvider>);
`
before(async()=>{
 temp=await mkdtemp(join(root,'.record-collections-'));await mkdir(join(temp,'out'));await writeFile(join(temp,'entry.tsx'),entry)
 const result=await build({root,configFile:false,logLevel:'error',define:{'process.env.NODE_ENV':'"development"'},build:{write:false,minify:false,outDir:join(temp,'out'),lib:{entry:join(temp,'entry.tsx'),formats:['iife'],name:'RecordCollectionsFixture'},rollupOptions:{external:(id:string)=>id.startsWith('node:'),treeshake:{moduleSideEffects:false},output:{inlineDynamicImports:true}}}})
 const bundle=Array.isArray(result)?result[0]:result;assert.ok(bundle&&'output'in bundle)
 script=bundle.output.find(item=>item.type==='chunk')!.code
 styles=':root{--teloa-font-body:20px;--teloa-font-control:18px;--teloa-font-caption:16px;--teloa-font-section:24px;--teloa-font-list:20px;--teloa-font-touch-input:20px;--teloa-border:#4a4a45;--teloa-control-border:#666;--teloa-surface:#22221f;--teloa-subtle:#2c2c28;--teloa-text:#eee;--teloa-muted:#bbb;--teloa-accent:#e4ac77;--teloa-focus:#e4ac77}body{font-family:system-ui;margin:16px;background:#181815;color:#eee}'+bundle.output.flatMap(item=>item.type==='asset'&&item.fileName.endsWith('.css')?[String(item.source)]:[]).join('\n')
 browser=await chromium.launch(launchOptions())
})
after(async()=>{await browser?.close();if(temp)await rm(temp,{recursive:true,force:true})})
async function open(locale='zh-CN',width=1280){
 const context=await browser.newContext({viewport:{width,height:900}}),page=await context.newPage();page.setDefaultTimeout(7000)
 await context.route('**/*',(route:any)=>route.request().url()==='http://127.0.0.1:46352/records'?route.fulfill({contentType:'text/html',body:'<!doctype html><html lang="'+locale+'"><meta charset="utf-8"><style>'+styles+'</style><div id="root"></div><script>'+script.replace(/<\/script/gi,'<\\/script')+'</script></html>'}):route.abort())
 await page.goto('http://127.0.0.1:46352/records');await page.getByText('current record 0',{exact:true}).waitFor()
 return {context,page,recordButtons:page.locator('button[aria-pressed]')}
}
const lists=(page:any)=>page.evaluate(()=>(window as any).collectionsFixture.calls.filter((row:any)=>row.method==='business-records/list').map((row:any)=>row.input))
test('真实记录页单次分页、来源与归档筛选；旧记录仍可读取固定历史并交办',async()=>{
 const {context,page,recordButtons}=await open()
 try{
  assert.equal((await lists(page)).length,1);assert.equal(await recordButtons.count(),20)
  await page.getByLabel('采集归属',{exact:true}).selectOption('current');await page.waitForFunction(()=>(window as any).collectionsFixture.calls.filter((row:any)=>row.method==='business-records/list').length===2);await recordButtons.nth(19).waitFor()
  await page.getByRole('button',{name:'加载更多',exact:true}).click();await recordButtons.nth(22).waitFor();assert.equal(await recordButtons.count(),23);assert.equal((await lists(page)).length,3)
  await page.getByLabel('采集归属',{exact:true}).selectOption('previous');await page.getByText('previous record 0',{exact:true}).waitFor();assert.equal(await recordButtons.count(),1);assert.equal((await lists(page)).at(-1).cursor,undefined)
  await recordButtons.first().click();await page.getByRole('button',{name:'交办此记录',exact:true}).click();assert.equal((await page.evaluate(()=>(window as any).collectionsFixture.sent))[0].id,'previous-0')
  const history=page.locator('form').filter({has:page.locator('input[type="number"]')});await history.locator('input').fill('1');await history.locator('button[type="submit"]').click();await page.waitForFunction(()=>(window as any).collectionsFixture.calls.some((row:any)=>row.method==='business-records/get'&&row.input.version===1))
  await page.keyboard.press('Escape')
  await page.getByLabel('记录状态',{exact:true}).selectOption('archived');await page.getByText('previous record 1',{exact:true}).waitFor();assert.equal(await recordButtons.count(),1)
  await page.getByLabel('采集归属',{exact:true}).selectOption('current');await page.getByText('没有符合当前筛选的记录',{exact:true}).waitFor();assert.equal(await recordButtons.count(),0)
  assert.equal((await lists(page)).length,6);assert.ok((await page.evaluate(()=>(window as any).collectionsFixture.calls)).every((row:any)=>['business-records/list','business-records/get'].includes(row.method)))
 }finally{await context.close()}
})
test('切换筛选忽略迟到响应，不保留上一个筛选的游标或重复刷新',async()=>{
 const {context,page,recordButtons}=await open()
 try{
  await page.evaluate(()=>(window as any).collectionsFixture.hold='current');await page.getByLabel('采集归属',{exact:true}).selectOption('current')
  await page.waitForFunction(()=>(window as any).collectionsFixture.pending.length===1)
  await page.getByLabel('采集归属',{exact:true}).selectOption('previous');await page.getByText('previous record 0',{exact:true}).waitFor()
  await page.evaluate(()=>(window as any).collectionsFixture.release());await page.evaluate(()=>new Promise(requestAnimationFrame))
  assert.equal(await recordButtons.count(),1);assert.equal(await page.getByText('current record 0',{exact:true}).count(),0);assert.equal((await lists(page)).length,3)
 }finally{await context.close()}
})
test('来源在翻页时改变提示刷新；宿主忽略筛选不能展示为成功',async()=>{
 const {context,page,recordButtons}=await open()
 try{
  await page.evaluate(()=>(window as any).collectionsFixture.conflict=true);await page.getByRole('button',{name:'加载更多',exact:true}).click();await page.getByText('采集来源已变化，请刷新列表后继续。',{exact:false}).waitFor()
  assert.equal(await page.getByRole('button',{name:'加载更多',exact:true}).count(),0);assert.equal(await recordButtons.count(),20);assert.equal((await lists(page)).length,2)
  await page.evaluate(()=>{const f=(window as any).collectionsFixture;f.conflict=false;f.ignore=true});await page.getByLabel('采集归属',{exact:true}).selectOption('previous');await page.getByRole('alert').waitFor();assert.equal(await recordButtons.count(),0)
  await page.evaluate(()=>(window as any).collectionsFixture.ignore=false);await page.getByRole('alert').getByRole('button').click();await page.getByText('previous record 0',{exact:true}).waitFor();assert.equal((await lists(page)).at(-1).cursor,undefined)
 }finally{await context.close()}
})
test('390px 深色大字号和英文筛选可读，无横向溢出',async()=>{
 for(const locale of ['zh-CN','en']){
  const {context,page}=await open(locale,390)
  try{
   await page.getByRole('combobox').first().selectOption('unclassified');await page.getByText('unclassified record 0',{exact:true}).waitFor()
   const dimensions=await page.evaluate(()=>({client:document.documentElement.clientWidth,scroll:document.documentElement.scrollWidth}));assert.ok(dimensions.scroll<=dimensions.client+1,JSON.stringify(dimensions))
   if(locale==='zh-CN')await page.screenshot({path:'/tmp/teloa-record-collections.png',fullPage:true})
  }finally{await context.close()}
 }
})
