import test,{before,after} from 'node:test'
import assert from 'node:assert/strict'
import {fileURLToPath} from 'node:url'
import {build} from 'vite'
import {purgeImpactFixture,purgeHash} from '../../../contract/tests/fixtures/team-purge-impact.ts'
// @ts-expect-error 复用当前工作树浏览器加载器。
import {loadPlaywright,launchOptions} from './fixtures/load-playwright.mjs'
let browser:any,script:string,styles:string
before(async()=>{
 const root=fileURLToPath(new URL('../../../../',import.meta.url)),client=fileURLToPath(new URL('../src/client/',import.meta.url)),entryId=root+'__team_purge_impact.tsx',data=Object.fromEntries(['SOC','AppSec'].map(scope=>[scope,purgeImpactFixture(scope)]))
 const {impactHash,...body}=data.SOC!;body.native={state:'observed',direct:1,descendants:2,shared:2,unresolved:0,stored:1,attached:1,missing:1,unsupported:0,bytes:2048,unknownBytes:1,independentForks:1,evidenceHash:'c'.repeat(64)};data.SOC={...body,impactHash:purgeHash(body)}
 const withMethod={...body,retained:body.retained.map(row=>row.kind==='method-references'?{...row,count:1}:row)}
 data.withMethod={...withMethod,impactHash:purgeHash(withMethod)}
 const withSecurity={...body,affected:body.affected.map(row=>row.kind==='security-actions'?{...row,count:1}:row)}
 const openSecurity={...withSecurity,pending:{...body.pending,securityActions:1}}
 data.withSecurity={...withSecurity,impactHash:purgeHash(withSecurity)}
 data.openSecurity={...openSecurity,impactHash:purgeHash(openSecurity)}
 const entry=`import React,{useMemo,useState} from 'react';import {createRoot} from 'react-dom/client';import {TeamPurgeImpactPanel} from '${client}TeamPurgeImpact.tsx';import {BusinessHome} from '${client}BusinessHome.tsx';import {createTeamPurgeImpactApi} from '${client}team-purge-impact-api.ts';import {I18nProvider} from '${client}i18n/provider.tsx';import {translateMessage} from '${client}i18n/messages.ts';import {ThemePresenter} from '${client}theme-presenter.ts';import tokens from '${client}theme-tokens.module.css';document.body.classList.add(tokens.tokens);new ThemePresenter().apply({active:{colorScheme:'dark',tokens:{}},fontSizes:{text:20,code:18,terminal:18}});
 const data=${JSON.stringify(data)},locale={locale:'zh-CN',dshLocale:'zh-CN',revision:1},runtime={getSnapshot:()=>locale,subscribe:()=>()=>{},t:(k,p)=>translateMessage('zh-CN',k,p)},f=window.purgeFixture={calls:[],pending:[],history:[],delay:false,fail:false,executable:location.search.startsWith('?execute'),status:null,loseReply:false,receiptUnavailable:false};
 const journal={read:()=>localStorage.getItem('purge'),write:value=>localStorage.setItem('purge',value),clear:()=>localStorage.removeItem('purge')};
 const call=async(e,p)=>{f.calls.push({e,p});if(f.fail)throw Error('核对服务暂时不可用');if(e.endsWith('/status'))return f.status;
 if(e.endsWith('/confirm')){if(f.loseReply){f.loseReply=false;f.status={...p,state:'started'};throw Error('连接已断开')}const receipt=f.status={scope:p.scope,requestId:p.requestId,state:'completed',completedAt:'2030-01-01T00:00:00.000Z'};if(f.receiptUnavailable){f.fail=true;throw Error('连接已断开')}return receipt}
 const result=data[new URLSearchParams(location.search).get('fixture')||p.scope];if(f.delay)return new Promise(resolve=>f.pending.push(()=>resolve(result)));return result};
 function App(){const [scope,setScope]=useState('SOC'),[host,setHost]=useState(0),[n,setN]=useState(0);f.scope=setScope;f.rebuild=()=>setHost(x=>x+1);f.rerender=()=>setN(x=>x+1);const api=useMemo(()=>{const full=createTeamPurgeImpactApi(call,'owner',journal);return f.executable?full:{inspect:full.inspect}},[host]);const saved=api.pending?.(),panel=<TeamPurgeImpactPanel scope={scope||saved.scope} api={api} history={()=>f.history.push(scope)} recovery={!scope}/>;
 return <I18nProvider runtime={runtime}>{scope?panel:<BusinessHome labels={[]} directory={{status:'ready',retry:()=>{}}} roles={[]} dataSources={[]} attention={[]} tasks={[]} open={()=>{}} openStaff={()=>{}} connect={()=>{}} addBusiness={()=>{}} lifecycleRecovery={saved&&panel}/>}</I18nProvider>}createRoot(document.getElementById('root')).render(<App/>);`
 const result=await build({configFile:false,root,logLevel:'error',resolve:{alias:{'@teloa/contract':root+'packages/contract/src/index.ts'}},plugins:[{name:'team-purge-impact',enforce:'pre',resolveId:id=>id.endsWith('team-purge-impact')?entryId:null,load:id=>id===entryId?entry:null}],define:{'process.env.NODE_ENV':'"development"'},build:{write:false,minify:false,rollupOptions:{external:(id:string)=>id.startsWith('node:'),treeshake:{moduleSideEffects:false}},lib:{entry:'team-purge-impact',name:'TeamPurgeImpactFixture',formats:['iife']}}})
 const bundle=Array.isArray(result)?result[0]:result;assert.ok(bundle&&'output'in bundle);script=bundle.output.find(item=>item.type==='chunk')!.code;styles=bundle.output.flatMap(item=>item.type==='asset'&&item.fileName.endsWith('.css')?[String(item.source)]:[]).join('\n');browser=await loadPlaywright().chromium.launch(launchOptions())
},{timeout:60000})
after(async()=>{await browser?.close()})
async function open(t:any,search=''){
 const page=await browser.newPage({viewport:{width:390,height:844}});t.after(()=>page.close());page.setDefaultTimeout(5000);const errors:string[]=[];page.on('pageerror',(e:Error)=>errors.push(e.message))
 const url='http://127.0.0.1/purge'+search
 await page.route('**/*',(route:any)=>route.request().url()===url?route.fulfill({contentType:'text/html',body:'<html lang="zh-CN"><meta name="viewport" content="width=device-width,initial-scale=1"><body><div id="root"></div></body></html>'}):route.abort());await page.goto(url);await page.addStyleTag({content:styles+'body{margin:16px;background:var(--teloa-main);color:var(--teloa-text)}'});await page.addScriptTag({content:script});await page.locator('summary').first().waitFor();return {page,errors}
}
test('本人核对后明确确认，页面重建后沿宿主保存的原清除请求继续',async t=>{
 const {page,errors}=await open(t,'?execute')
 await page.locator('summary').first().click()
 await page.getByRole('button',{name:'核对清除影响',exact:true}).click()
 const confirm=page.getByRole('button',{name:'永久清除团队',exact:true})
 await confirm.waitFor();assert.equal(await confirm.isDisabled(),true)
 await page.getByRole('checkbox',{name:/我确认永久清除/}).check()
 await page.evaluate(()=>(window as any).purgeFixture.loseReply=true)
 await confirm.click();await page.getByText('原清除请求仍待核对。',{exact:true}).waitFor()
 await page.evaluate(()=>(window as any).purgeFixture.rebuild())
 await page.getByRole('button',{name:'核对清除影响',exact:true}).click()
 await page.getByRole('button',{name:'核对并继续原清除请求',exact:true}).click()
 await page.getByText('团队和所列恢复点已永久清除。',{exact:true}).waitFor()
 const requests=await page.evaluate(()=>(window as any).purgeFixture.calls.filter((call:any)=>call.e.endsWith('/confirm')).map((call:any)=>call.p))
 assert.equal(requests.length,2);assert.deepEqual(requests[0],requests[1]);assert.equal(requests[0].scope,'SOC')
 assert.deepEqual(errors,[])
})
test('提交后断线且团队卡片消失，从业务首页只读核对原回执',async t=>{
 const {page,errors}=await open(t,'?execute')
 await page.locator('summary').first().click()
 await page.getByRole('button',{name:'核对清除影响',exact:true}).click()
 await page.getByRole('checkbox',{name:/我确认永久清除/}).check()
 await page.evaluate(()=>(window as any).purgeFixture.receiptUnavailable=true)
 await page.getByRole('button',{name:'永久清除团队',exact:true}).click()
 await page.getByRole('alert').waitFor()
 await page.evaluate(()=>{const fixture=(window as any).purgeFixture;fixture.fail=false;fixture.scope(null)})
 await page.getByText('团队清除回执',{exact:true}).waitFor()
 await page.getByRole('button',{name:'核对清除结果',exact:true}).click()
 await page.getByText('团队和所列恢复点已永久清除。',{exact:true}).waitFor()
 const confirmations=await page.evaluate(()=>(window as any).purgeFixture.calls.filter((call:any)=>call.e.endsWith('/confirm')).length)
 assert.equal(confirmations,1);assert.equal(await page.evaluate(()=>localStorage.getItem('purge')),null);assert.deepEqual(errors,[])
})
test('展开与重绘不读取；主动盘点分列记录和共享资源，恢复点最多显示二十条且不重新请求',async t=>{
 const {page,errors}=await open(t);await page.locator('summary').first().click();assert.equal(await page.evaluate(()=>(window as any).purgeFixture.calls.length),0)
 await page.getByRole('button',{name:'核对清除影响',exact:true}).click();await page.getByText('永久清除将使本团队的 23 个配置恢复点不可用。',{exact:true}).waitFor()
 await page.getByRole('region',{name:'独立资源与共享身份'}).getByText('应用连接：1',{exact:true}).waitFor();await page.getByText(/附件仓中的图片和文件原件会保留/).waitFor()
 const native=page.getByRole('region',{name:'原生会话核对'});await native.getByText('跨范围共享或其父会话：2',{exact:true}).waitFor();await native.getByText('仍在内存中装载：1',{exact:true}).waitFor();await native.getByText('未在存储或内存中发现：1',{exact:true}).waitFor()
 await page.getByText('查看最近 20 个恢复点',{exact:true}).click();const recoveries=page.getByRole('region',{name:'会失效的团队恢复点'});assert.equal(await recoveries.getByRole('listitem').count(),20)
 await page.evaluate(()=>(window as any).purgeFixture.rerender());await page.locator('summary').first().click();await page.locator('summary').first().click();assert.equal(await page.evaluate(()=>(window as any).purgeFixture.calls.length),1)
 await recoveries.getByRole('button').click();assert.deepEqual(await page.evaluate(()=>(window as any).purgeFixture.history),['SOC'])
 assert.equal(await page.getByRole('button',{name:/确认清除|永久删除/}).count(),0);assert.equal(await page.evaluate(()=>document.documentElement.scrollWidth<=innerWidth+1),true)
 if(process.env.TELOA_TEAM_PURGE_SCREENSHOT){await native.scrollIntoViewIfNeeded();await page.screenshot({path:process.env.TELOA_TEAM_PURGE_SCREENSHOT,fullPage:false})}
 assert.deepEqual(errors,[])
})
test('跨业务或更换连接后丢弃迟到结果，不能将旧团队影响显示在当前团队',async t=>{
 const {page,errors}=await open(t);await page.locator('summary').first().click();await page.evaluate(()=>(window as any).purgeFixture.delay=true);await page.getByRole('button',{name:'核对清除影响',exact:true}).click();await page.waitForFunction(()=>(window as any).purgeFixture.pending.length===1)
 await page.evaluate(()=>(window as any).purgeFixture.scope('AppSec'));await page.waitForFunction(()=>!document.querySelector('button')!.disabled)
 await page.getByRole('button',{name:'核对清除影响',exact:true}).click();await page.waitForFunction(()=>(window as any).purgeFixture.pending.length===2)
 await page.evaluate(()=>(window as any).purgeFixture.rebuild());await page.waitForFunction(()=>!document.querySelector('button')!.disabled)
 await page.evaluate(async()=>{const f=(window as any).purgeFixture;f.pending.forEach((done:any)=>done());f.delay=false;await new Promise(resolve=>requestAnimationFrame(()=>requestAnimationFrame(resolve)))});assert.equal(await page.getByRole('region').count(),0)
 await page.getByRole('button',{name:'核对清除影响',exact:true}).click();await page.getByText(/永久清除将使本团队的 23 个/).waitFor()
 await page.getByText('原生存储核对尚未接通，不能据此判断会话可以清除。',{exact:true}).waitFor();assert.equal(await page.getByText('跨范围共享或其父会话：2',{exact:true}).count(),0)
 assert.deepEqual(await page.evaluate(()=>(window as any).purgeFixture.calls.map((c:any)=>c.p.scope)),['SOC','AppSec','AppSec']);assert.deepEqual(errors,[])
})
test('重新核对失败即隐藏过期结果，不自动重试或显示删除成功',async t=>{
 const {page,errors}=await open(t);await page.locator('summary').first().click();await page.getByRole('button',{name:'核对清除影响',exact:true}).click();await page.getByText(/永久清除将使本团队的 23 个/).waitFor()
 await page.evaluate(()=>(window as any).purgeFixture.fail=true);await page.getByRole('button',{name:'核对清除影响',exact:true}).click();await page.getByRole('alert').waitFor();assert.equal(await page.getByRole('region').count(),0)
 await page.evaluate(()=>(window as any).purgeFixture.rerender());assert.equal(await page.evaluate(()=>(window as any).purgeFixture.calls.length),2);assert.equal(await page.getByRole('status').count(),0);assert.deepEqual(errors,[])
})
test('其他范围仍引用原成果时展示方法来源限制，团队保持归档',async t=>{
 const {page,errors}=await open(t,'?execute&fixture=withMethod');await page.locator('summary').first().click()
 await page.getByRole('button',{name:'核对清除影响',exact:true}).click()
 await page.getByText('其他范围仍需引用原成果，团队保留归档。',{exact:true}).waitFor()
 await page.getByText('跨范围的方法草稿和计划：1',{exact:true}).waitFor()
 assert.equal(await page.getByRole('button',{name:'永久清除团队',exact:true}).count(),0)
 assert.deepEqual(errors,[])
})
test('明确展示安全处置清除范围，外部结果待核对时禁止提交',async t=>{
 const openImpact=async(fixture:string)=>{
  const {page,errors}=await open(t,'?execute&fixture='+fixture);await page.locator('summary').first().click()
  await page.getByRole('button',{name:'核对清除影响',exact:true}).click()
  await page.getByText('安全处置及审批记录：1',{exact:true}).waitFor()
  assert.deepEqual(errors,[])
  return page
 }
 const awaiting=await openImpact('openSecurity')
 await awaiting.getByText('外部结果待核对的安全处置：1',{exact:true}).waitFor()
 assert.equal(await awaiting.getByRole('button',{name:'永久清除团队',exact:true}).count(),0)
 const ready=await openImpact('withSecurity')
 await ready.getByText(/已经发生的外部处置仍然有效/).waitFor()
 assert.equal(await ready.getByRole('button',{name:'永久清除团队',exact:true}).isDisabled(),true)
})
