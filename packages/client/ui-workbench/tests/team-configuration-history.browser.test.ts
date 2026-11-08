import test,{before,after} from 'node:test'
import assert from 'node:assert/strict'
import {createHash} from 'node:crypto'
import {fileURLToPath} from 'node:url'
import {build} from 'vite'
import {compareTeamConfiguration,mcpToolFullName,industryUpdateCanonical,teamConfigurationSummary,type TeamConfigurationComposition,type TeamConfigurationRevision} from '@teloa/contract'
// @ts-expect-error 复用当前工作树的浏览器加载器。
import {loadPlaywright,launchOptions} from './fixtures/load-playwright.mjs'

const digest=(v:unknown)=>createHash('sha256').update(industryUpdateCanonical(v)).digest('hex')
function data(scope:string,count=1){
 const pack={loadId:'22222222-2222-4222-8222-222222222222',contentId:'33333333-3333-4333-8333-333333333333',contentHash:'a'.repeat(64),templateId:'logs',templateVersion:'1.0.0',mappingHash:'b'.repeat(64),items:[{localId:'connection',instanceId:'44444444-4444-4444-8444-444444444444',kind:'mcp' as const,version:'1.0.0',required:false,skipped:false,carriedFrom:null}],relations:[],entrypoints:[]}
 const instance={kind:'mcp' as const,loadId:pack.loadId,itemInstanceId:pack.items[0]!.instanceId,instanceId:'55555555-5555-4555-8555-555555555555',source:{loadId:pack.loadId,itemInstanceId:pack.items[0]!.instanceId,itemLocalId:'connection',contentId:pack.contentId,contentHash:pack.contentHash,itemVersion:'1.0.0'},binding:{serverName:'logs',tools:[{raw:'im.v1.message.list',fullName:mcpToolFullName('logs','im.v1.message.list')}],definitionHash:'c'.repeat(64)}}
 const snapshot=(duty:string):TeamConfigurationComposition=>({format:'teloa.team-configuration/v6',packages:[pack],skills:[],businessConfiguration:null,employees:[{roleId:'11111111-1111-4111-8111-111111111111',definition:{name:scope+'分析员'+(duty==='初版'?'':'长名称'.repeat(15)),kind:'employee',scopes:[scope],duty,dataScope:'明确资料',executionScope:'只读',skills:[],knowledge:[]}}],knowledge:{resources:[],packages:[],employees:[]},applications:{connections:[],employees:[]},packageInstances:[instance],plans:[]})
 const many=(duty:string)=>{const value=snapshot(duty);if('employees' in value)for(let index=1;index<count;index++)value.employees.push({...value.employees[0]!,roleId:'22222222-2222-4222-8222-'+String(index).padStart(12,'0'),definition:{...value.employees[0]!.definition,name:scope+'分析员 '+index}});return value}
 const records:TeamConfigurationRevision[]=[]
 for(const [index,value] of [many('初版'),{format:'teloa.team-configuration/v1',packages:[],skills:[],businessConfiguration:null},many('新版职责')].entries()){
  const body={ownerId:'owner',scope,version:index+1,parentHash:records.at(-1)?.hash??null,snapshot:value as TeamConfigurationComposition,snapshotHash:digest(value),change:{kind:'observed' as const,requestId:null},createdAt:'2026-11-08T00:00:00.000Z'};records.push({...body,hash:digest(body)})
 }
 const current=records[2]!,comparisons=records.map(target=>{const body={ownerId:'owner',scope,target,current:current.snapshot,currentRevisionHash:current.hash,matchesCurrentRevision:true,...compareTeamConfiguration(current.snapshot,target.snapshot)};return {...body,comparisonHash:digest(body)}})
 return {summaries:records.map(teamConfigurationSummary),comparisons}
}
let browser:any,script:string,styles:string
before(async()=>{
 const root=fileURLToPath(new URL('../../../../',import.meta.url)),client=fileURLToPath(new URL('../src/client/',import.meta.url)),entryId=root+'__team_configuration_history.tsx'
 const entry=`import React,{useState,useMemo} from 'react';import {createRoot} from 'react-dom/client';import {BusinessPage} from '${client}BusinessPage.tsx';import {createTeamConfigurationApi} from '${client}team-configuration-api.ts';import {emptyTaskPreview} from '${client}task-preview.ts';import {I18nProvider} from '${client}i18n/provider.tsx';import {translateMessage} from '${client}i18n/messages.ts';import {ThemePresenter} from '${client}theme-presenter.ts';import tokens from '${client}theme-tokens.module.css';document.body.classList.add(tokens.tokens);
 const theme=new ThemePresenter();theme.apply({active:{colorScheme:'light',tokens:{}},fontSizes:{text:20,code:18,terminal:18}});
 const locale={locale:'zh-CN',dshLocale:'zh-CN',revision:1},runtime={getSnapshot:()=>locale,subscribe:()=>()=>{},t:(key,params)=>translateMessage('zh-CN',key,params)},data=${JSON.stringify({SOC:data('SOC'),AppSec:data('AppSec'),Large:data('Large',90)})};
 const f=window.teamConfigurationFixture={calls:[],pending:[],fail:false,delay:false,badPage:false};
 const props={projectApi:{},openProjectItem:()=>{},backHome:()=>{},openStaff:()=>{},manageIndustryResources:()=>{},industryLoads:[],dataSources:[],visible:true,state:emptyTaskPreview(),openTask:()=>{},openWork:()=>{},openMessages:()=>{},openGroups:()=>{},openResources:()=>{},market:()=>{},capabilities:()=>null,openPlans:()=>{},businessLedgerApi:{read:async()=>({blocks:[],objects:[]})},businessCustomizationApi:{},businessShareApi:{},pageCreate:{api:{},prepare:async()=>{},openMarket:()=>{}},businessTaskApi:{pending:()=>undefined},createBusinessTask:async()=>{},recoverBusinessTask:async()=>{},businessDashboardApi:{},colorScheme:'light'};
 const workspace={groups:{list:async()=>({items:[]})},openGroup:()=>{},createGroup:()=>{},talkRole:async()=>{},attention:[],openAttention:()=>{},tasksKnown:true,tasksFailed:false,rolesKnown:true,rolesFailed:false,attentionKnown:true,attentionFailed:false,refresh:()=>{}};
 function App(){const [scope,setScope]=useState('SOC'),[host,setHost]=useState(0),[legacy,setLegacy]=useState(false),[render,setRender]=useState(0);f.scope=setScope;f.host=()=>setHost(x=>x+1);f.rerender=()=>setRender(x=>x+1);f.legacy=setLegacy;f.dark=()=>theme.apply({active:{colorScheme:'dark',tokens:{}},fontSizes:{text:20,code:18,terminal:18}});
  const api=useMemo(()=>createTeamConfigurationApi(async(endpoint,payload)=>{f.calls.push({endpoint,...payload,host});const item=data[payload.scope];if(f.fail)throw Error('private server details');if(endpoint.endsWith('/history'))return payload.before?{items:f.badPage?[item.summaries[1]]:[item.summaries[0]],nextBefore:null}:{items:[item.summaries[2],item.summaries[1]],nextBefore:2};if(endpoint.endsWith('/compare')){const result=item.comparisons[payload.version-1];if(f.delay)return new Promise(resolve=>f.pending.push(()=>resolve(result)));return result}throw Error('unexpected write')},'owner'),[host]);
  return <I18nProvider runtime={runtime}><BusinessPage {...props} workspace={legacy?undefined:workspace} teamConfigurationApi={api} target={{scope,section:'work'}} go={()=>{}}/></I18nProvider>};createRoot(document.getElementById('root')).render(<App/>);`
 const result=await build({configFile:false,root,logLevel:'error',resolve:{alias:{'@teloa/contract':root+'packages/contract/src/index.ts'}},plugins:[{name:'team-configuration-history',enforce:'pre',resolveId:id=>id.endsWith('team-configuration-history')?entryId:null,load:id=>id===entryId?entry:null}],define:{'process.env.NODE_ENV':'"development"'},build:{write:false,minify:false,rollupOptions:{external:(id:string)=>id.startsWith('node:'),treeshake:{moduleSideEffects:false}},lib:{entry:'team-configuration-history',name:'TeamConfigurationHistoryFixture',formats:['iife']}}})
 const bundle=Array.isArray(result)?result[0]:result;assert.ok(bundle&&'output'in bundle);script=bundle.output.find(item=>item.type==='chunk')!.code;styles=bundle.output.flatMap(item=>item.type==='asset'&&item.fileName.endsWith('.css')?[String(item.source)]:[]).join('\n')
 browser=await loadPlaywright().chromium.launch(launchOptions())
},{timeout:60000})
after(async()=>{await browser?.close()})
async function open(t:any){
 const page=await browser.newPage({viewport:{width:390,height:844}});t.after(()=>page.close());page.setDefaultTimeout(5000);const errors:string[]=[];page.on('pageerror',(e:Error)=>errors.push(e.message))
 await page.route('**/*',(route:any)=>route.request().url()==='http://127.0.0.1/team-configuration'?route.fulfill({contentType:'text/html',body:'<html lang="zh-CN"><meta name="viewport" content="width=device-width, initial-scale=1"><body><div id="root"></div></body></html>'}):route.abort())
 await page.goto('http://127.0.0.1/team-configuration');await page.addStyleTag({content:styles+'body{margin:0}'});await page.addScriptTag({content:script});assert.deepEqual(errors,[],'页面初始化不得抛错')
 const show=async()=>{await page.locator('summary').filter({hasText:'更多'}).first().click();await page.getByRole('button',{name:'团队配置历史',exact:true}).click();await page.getByRole('button',{name:'比较修订 3',exact:true}).waitFor()}
 return {page,show,errors,dialog:page.getByRole('dialog',{name:'团队配置历史',exact:true})}
}
test('真实业务页按需读取团队历史，分页、按层比较及旧覆盖提示；390px/20px和深色可读',async t=>{
 const {page,show,dialog,errors}=await open(t)
 assert.deepEqual(await page.evaluate(()=>(window as any).teamConfigurationFixture.calls),[])
 await show();assert.notEqual(await dialog.evaluate((el:HTMLElement)=>getComputedStyle(el).backgroundColor),'rgba(0, 0, 0, 0)','验收必须加载真实主题，抽屉背景不透明');await page.evaluate(()=>{const f=(window as any).teamConfigurationFixture;f.rerender();f.rerender()})
 assert.equal(await page.evaluate(()=>(window as any).teamConfigurationFixture.calls.length),1,'父页面重绘不重复读取历史')
 await dialog.getByRole('button',{name:'更早的修订',exact:true}).click();await dialog.getByRole('button',{name:'比较修订 1',exact:true}).click()
 await dialog.getByRole('heading',{name:'员工定义 · 1',exact:true}).waitFor();assert.equal(await dialog.locator('pre').count(),0,'未展开的差异不渲染正文')
 await dialog.locator('summary').filter({hasText:'查看配置差异'}).click();await dialog.getByText('新版职责',{exact:false}).waitFor()
 await dialog.getByText(/比较本身不会执行恢复/).waitFor();assert.doesNotMatch(await dialog.innerText(),/private server details|undefined/)
 assert.equal(await dialog.evaluate((el:HTMLElement)=>el.scrollWidth<=el.clientWidth+1),true);assert.equal(await page.evaluate(()=>document.documentElement.scrollWidth<=window.innerWidth+1),true)
 await page.evaluate(()=>(window as any).teamConfigurationFixture.dark())
 assert.equal(await dialog.getByRole('button').last().evaluate((el:HTMLElement)=>getComputedStyle(el).color),await dialog.locator('section[aria-label="团队配置历史"]').evaluate((el:HTMLElement)=>getComputedStyle(el).color))
 if(process.env.TELOA_TEAM_CONFIGURATION_SCREENSHOT)await page.screenshot({path:process.env.TELOA_TEAM_CONFIGURATION_SCREENSHOT,fullPage:true})
 await dialog.getByRole('button',{name:'比较修订 2',exact:true}).click();await dialog.getByText(/以下配置层没有完整记录/).waitFor();assert.equal(await dialog.getByRole('heading',{name:'员工定义 · 1',exact:true}).count(),0)
 await dialog.getByRole('button',{name:'比较修订 3',exact:true}).click();await dialog.getByText('已记录的配置内容相同。',{exact:true}).waitFor()
 assert.deepEqual(errors,[])
})
test('读取失败保留历史及比较事实，拒绝错页；业务或宿主切换后迟到响应不能落入新页面',async t=>{
 const {page,show,dialog,errors}=await open(t);await show()
 await page.evaluate(()=>(window as any).teamConfigurationFixture.badPage=true);await dialog.getByRole('button',{name:'更早的修订',exact:true}).click();await dialog.getByRole('alert').waitFor();assert.equal(await dialog.getByRole('button',{name:'比较修订 2',exact:true}).count(),1)
 await page.evaluate(()=>(window as any).teamConfigurationFixture.badPage=false);await dialog.getByRole('button',{name:'更早的修订',exact:true}).click();await dialog.getByRole('button',{name:'比较修订 1',exact:true}).click();await dialog.getByRole('heading',{name:'员工定义 · 1',exact:true}).waitFor()
 await page.evaluate(()=>(window as any).teamConfigurationFixture.fail=true);await dialog.getByRole('button',{name:'重新比较当前配置',exact:true}).click();await dialog.getByRole('alert').waitFor();assert.equal(await dialog.getByRole('heading',{name:'员工定义 · 1',exact:true}).count(),1)
 await dialog.getByRole('button',{name:'刷新历史',exact:true}).click();await page.waitForFunction(()=>document.querySelectorAll('[role=alert]').length===2);assert.equal(await dialog.getByRole('button',{name:'比较修订 1',exact:true}).count(),1)
 await page.evaluate(()=>{const f=(window as any).teamConfigurationFixture;f.fail=false;f.delay=true});await dialog.getByRole('button',{name:'重新比较当前配置',exact:true}).click();await page.waitForFunction(()=>(window as any).teamConfigurationFixture.pending.length===1)
 await page.evaluate(()=>{const f=(window as any).teamConfigurationFixture;f.delay=false;f.scope('AppSec')});await dialog.waitFor({state:'hidden'});await show();await dialog.getByRole('button',{name:'比较修订 3',exact:true}).click();await dialog.getByText('已记录的配置内容相同。',{exact:true}).waitFor()
 await page.evaluate(()=>(window as any).teamConfigurationFixture.pending.shift()());assert.doesNotMatch(await dialog.innerText(),/SOC分析员|与修订 1 比较/)
 await page.evaluate(()=>{const f=(window as any).teamConfigurationFixture;f.delay=true});await dialog.getByRole('button',{name:'比较修订 2',exact:true}).click();await page.waitForFunction(()=>(window as any).teamConfigurationFixture.pending.length===1)
 await page.evaluate(()=>{const f=(window as any).teamConfigurationFixture;f.delay=false;f.host()});await dialog.waitFor({state:'hidden'});await show();await page.evaluate(()=>(window as any).teamConfigurationFixture.pending.shift()());assert.doesNotMatch(await dialog.innerText(),/与修订 2 比较/)
 await page.keyboard.press('Escape');await dialog.waitFor({state:'hidden'});await page.evaluate(()=>(window as any).teamConfigurationFixture.legacy(true));await show();assert.equal(await dialog.getByRole('button',{name:'比较修订 3',exact:true}).count(),1,'旧业务页面仍可打开配置历史')
 assert.deepEqual(errors,[])
})

test('大量差异按需挂载，展开与继续显示不触发目录重读，相同在途比较不重复请求',async t=>{
 const {page,show,dialog,errors}=await open(t);await page.evaluate(()=>(window as any).teamConfigurationFixture.scope('Large'));await show()
 await dialog.getByRole('button',{name:'更早的修订',exact:true}).click();await page.evaluate(()=>(window as any).teamConfigurationFixture.delay=true)
 const compare=dialog.getByRole('button',{name:'比较修订 1',exact:true});await compare.click();await compare.click();await page.waitForFunction(()=>(window as any).teamConfigurationFixture.pending.length===1)
 await page.evaluate(()=>{const f=(window as any).teamConfigurationFixture;f.delay=false;f.pending.shift()()});await dialog.getByRole('heading',{name:'员工定义 · 90',exact:true}).waitFor()
 const details=dialog.locator('summary').filter({hasText:'查看配置差异'});assert.equal(await details.count(),30);assert.equal(await dialog.locator('pre').count(),0)
 const before=await page.evaluate(()=>(window as any).teamConfigurationFixture.calls.length)
 await dialog.getByRole('button',{name:'显示更多差异（剩余 60 项）',exact:true}).click();assert.equal(await details.count(),60)
 await dialog.getByRole('button',{name:'显示更多差异（剩余 30 项）',exact:true}).click();assert.equal(await details.count(),90)
 assert.equal(await page.evaluate(()=>(window as any).teamConfigurationFixture.calls.length),before);assert.deepEqual(errors,[])
})
