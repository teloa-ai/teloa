import test,{before,after} from 'node:test'
import assert from 'node:assert/strict'
import {fileURLToPath} from 'node:url'
import {build} from 'vite'
import {compareTeamConfiguration,teamConfigurationSummary} from '@teloa/contract'
import {restoreFixture,restoreBusinessFixture,restoreSkillsFixture,restoreKnowledgeFixture,restorePackageKnowledgeFixture,restoreApplicationsFixture,restoreApplicationAdoptionsFixture,restoreHash} from '../../../contract/tests/fixtures/team-configuration-restore.ts'
import {restorePackagesFixture} from '../../../contract/tests/fixtures/team-configuration-packages.ts'
// @ts-expect-error 复用当前工作树浏览器加载器。
import {loadPlaywright,launchOptions} from './fixtures/load-playwright.mjs'
let browser:any,script:string,styles:string
function data(scope:string,business=false,skills=false,knowledge=false,packageKnowledge=false,applications=false,selections=false,adoptions=false){
 const f=adoptions?restoreApplicationAdoptionsFixture():applications?restoreApplicationsFixture(25,selections):packageKnowledge?restorePackageKnowledgeFixture():knowledge?restoreKnowledgeFixture(scope,23,true):skills?restoreSkillsFixture(scope,41):business?restoreBusinessFixture(scope):restoreFixture(scope,true)
 if(business){f.preview.businessConfiguration!.synchronization={hash:'a'.repeat(64),changes:Array.from({length:32},(_,i)=>({mappingId:'source-'+i,action:'restart',generation:2,nextGeneration:3,observedRecords:100+i,hasCursor:true,automatic:'pause',ruleRevision:5}))};f.preview.businessConfiguration!.changes.rows=Array.from({length:41},(_,i)=>({path:'$.pages['+i+'].title',before:'新版记录页'+i,after:'原记录页'+i}));const {previewHash:_,...body}=f.preview;f.preview.previewHash=restoreHash(body);f.request.previewHash=f.preview.previewHash}
 const {previewHash:_,...blockedBody}=f.preview,blocked=business?{...blockedBody,businessConfiguration:{...f.preview.businessConfiguration!,impact:{blocked:true,affectedRecords:1,fields:Array.from({length:41},(_,i)=>({objectType:'ticket',field:'state'+i,reason:'changed-rule',affectedRecords:1})),newSourceRequirements:[]}},blockers:[{layer:'business-configuration',key:'business-configuration:configuration',code:'business-data-incompatible'}]}:{...blockedBody,employees:[],blockers:[{layer:'employee-definitions',key:'employee-definitions:'+f.roleId,code:'employee-work-outstanding'}]},changed={...f.comparison,matchesCurrentRevision:false},staleBody={...blockedBody,comparison:{...changed,comparisonHash:restoreHash((({comparisonHash:_,...b})=>b)(changed))}}
 return {...f,receipt:f.receipt(f.request),summaries:[f.current,f.target].map(teamConfigurationSummary),blocked:{...blocked,previewHash:restoreHash(blocked)},stale:{...staleBody,previewHash:restoreHash(staleBody)}}
}
function packageData(ready=false,applications=false,skills=false,knowledge=false){const f=restorePackagesFixture(applications||skills||knowledge?1:13,ready,applications?23:0,skills?23:0,knowledge?23:0);return {...f,receipt:f.receipt(f.request),summaries:[f.current,f.target].map(teamConfigurationSummary)}}
function packageDataConflict(){const f=restorePackagesFixture(1,false,0,0,0,true);return {...f,summaries:[f.current,f.target].map(teamConfigurationSummary)}}
const chatSession='restore-team-history-'+'a'.repeat(120)
function conversationData(){
 const f=data('SOC'),{hash:_,...result}=f.receipt.result
 const body={...result,change:{...result.change,conversation:{sessionId:chatSession,instructionId:'restore-message',instructionSeq:15}}}
 const revision={...body,hash:restoreHash(body)},{comparisonHash:__,...prior}=f.comparison
 const comparison={...prior,target:revision,current:revision.snapshot,currentRevisionHash:revision.hash,...compareTeamConfiguration(revision.snapshot,revision.snapshot)}
 return {...f,summaries:[teamConfigurationSummary(revision),...f.summaries],comparison:{...comparison,comparisonHash:restoreHash(comparison)}}
}
before(async()=>{
 const root=fileURLToPath(new URL('../../../../',import.meta.url)),client=fileURLToPath(new URL('../src/client/',import.meta.url)),entryId=root+'__team_configuration_restore.tsx'
 const entry=`import React,{useMemo,useState} from 'react';import {createRoot} from 'react-dom/client';import {TeamConfigurationHistory} from '${client}TeamConfigurationHistory.tsx';import {createTeamConfigurationApi} from '${client}team-configuration-api.ts';import {createTeamConfigurationRestoreApi} from '${client}team-configuration-restore-api.ts';import {I18nProvider} from '${client}i18n/provider.tsx';import {translateMessage} from '${client}i18n/messages.ts';import {ThemePresenter} from '${client}theme-presenter.ts';import tokens from '${client}theme-tokens.module.css';document.body.classList.add(tokens.tokens);const theme=new ThemePresenter();theme.apply({active:{colorScheme:'light',tokens:{}},fontSizes:{text:20,code:18,terminal:18}});
 const locale={locale:'zh-CN',dshLocale:'zh-CN',revision:1},runtime={getSnapshot:()=>locale,subscribe:()=>()=>{},t:(key,params)=>translateMessage('zh-CN',key,params)},data=${JSON.stringify({conversation:conversationData(),packageDataConflict:packageDataConflict(),packageKnowledgeVersions:packageData(true,false,false,true),packageSkills:packageData(true,false,true),packageApplications:packageData(true,true),packagesReady:packageData(true),packages:packageData(),SOC:data('SOC'),AppSec:data('AppSec'),business:data('SOC',true),skills:data('SOC',false,true),knowledge:data('SOC',false,false,true),packageKnowledge:data('SOC',false,false,false,true),applications:data('SOC',false,false,false,false,true),applicationSelections:data('SOC',false,false,false,false,true,true),applicationAdoptions:data('SOC',false,false,false,false,false,false,true)})};
 const f=window.restoreFixture={calls:[],pending:[],lose:false,stale:false,blocked:false,delay:false,applied:0};
 const journal={read:()=>localStorage.getItem('restore'),write:v=>localStorage.setItem('restore',v),clear:()=>localStorage.removeItem('restore')};
 const call=async(endpoint,payload)=>{f.calls.push({endpoint,payload});const value=f.conversation?data.conversation:f.packageDataConflict?data.packageDataConflict:f.packageKnowledgeVersions?data.packageKnowledgeVersions:f.packageSkills?data.packageSkills:f.packageApplications?data.packageApplications:f.packagesReady?data.packagesReady:f.packages?data.packages:f.applicationAdoptions?data.applicationAdoptions:f.applicationSelections?data.applicationSelections:f.applications?data.applications:f.packageKnowledge?data.packageKnowledge:f.knowledge?data.knowledge:f.skills?data.skills:f.business?data.business:data[payload.scope];if(endpoint.endsWith('/history'))return {items:value.summaries,nextBefore:null};if(endpoint.endsWith('/compare'))return value.comparison;if(endpoint.endsWith('/preview')){const result=f.blocked?value.blocked:f.stale?value.stale:value.preview;if(f.delay)return new Promise(resolve=>f.pending.push(()=>resolve(result)));return result}if(endpoint.endsWith('/confirm')){f.applied=1;if(f.lose){f.lose=false;throw Error('response lost')}return value.receipt}throw Error('unexpected endpoint')};
 function App(){const [scope,setScope]=useState('SOC'),[host,setHost]=useState(0),[render,setRender]=useState(0);f.scope=setScope;f.rebuild=()=>setHost(x=>x+1);f.rerender=()=>setRender(x=>x+1);f.dark=()=>theme.apply({active:{colorScheme:'dark',tokens:{}},fontSizes:{text:20,code:18,terminal:18}});
 const api=useMemo(()=>createTeamConfigurationApi(call,'owner'),[host]),restore=useMemo(()=>createTeamConfigurationRestoreApi(call,'owner',journal,()=>data[scope].request.requestId),[host]);return <I18nProvider runtime={runtime}><TeamConfigurationHistory key={host} api={api} restoreApi={restore} scope={scope}/></I18nProvider>};createRoot(document.getElementById('root')).render(<App/>);`
 const result=await build({configFile:false,root,logLevel:'error',resolve:{alias:{'@teloa/contract':root+'packages/contract/src/index.ts'}},plugins:[{name:'team-configuration-restore',enforce:'pre',resolveId:id=>id.endsWith('team-configuration-restore')?entryId:null,load:id=>id===entryId?entry:null}],define:{'process.env.NODE_ENV':'"development"'},build:{write:false,minify:false,rollupOptions:{external:(id:string)=>id.startsWith('node:'),treeshake:{moduleSideEffects:false}},lib:{entry:'team-configuration-restore',name:'TeamRestoreFixture',formats:['iife']}}})
 const bundle=Array.isArray(result)?result[0]:result;assert.ok(bundle&&'output'in bundle);script=bundle.output.find(item=>item.type==='chunk')!.code;styles=bundle.output.flatMap(item=>item.type==='asset'&&item.fileName.endsWith('.css')?[String(item.source)]:[]).join('\n');browser=await loadPlaywright().chromium.launch(launchOptions())
},{timeout:60000})
after(async()=>{await browser?.close()})
test('跨布局资料恢复显示撤回状态和员工关联，分页复用预览后正式确认',async t=>{
 const {page,region,select,errors}=await open(t);await page.evaluate(()=>{const f=(window as any).restoreFixture;f.packageKnowledgeVersions=true;f.rebuild();f.dark()});await select();await region.getByRole('button',{name:'核对恢复条件',exact:true}).click()
 const materials=region.getByRole('region',{name:'资料版本变更',exact:true});await materials.getByText(/部分资料已撤回/).waitFor();assert.equal(await materials.getByRole('listitem').count(),0)
 const calls=await page.evaluate(()=>(window as any).restoreFixture.calls.length),summary=materials.getByText('查看 46 项版本变化',{exact:true});await summary.click()
 const items=materials.locator('ul').first().locator(':scope > li');await items.nth(19).waitFor();assert.equal(await items.count(),20);assert.equal(await materials.getByText('恢复采用资料版本 1.0.0',{exact:true}).count(),20)
 await items.first().locator('summary').click();await items.first().getByText('分析员',{exact:true}).waitFor();await items.first().locator('summary').click()
 await materials.getByRole('button',{name:'查看更多差异',exact:true}).click();await items.nth(39).waitFor();assert.equal(await items.count(),40);await materials.getByRole('button',{name:'查看更多差异',exact:true}).click();await items.nth(45).waitFor();assert.equal(await items.count(),46)
 assert.equal(await materials.getByText(/移出资料版本 2.0.0/).count(),23);assert.equal(await page.evaluate(()=>(window as any).restoreFixture.calls.length),calls);assert.equal(await page.evaluate(()=>document.documentElement.scrollWidth<=innerWidth+1),true)
 if(process.env.TELOA_PACKAGE_KNOWLEDGE_SCREENSHOT){await materials.evaluate((e:HTMLElement)=>e.scrollIntoView({block:'start'}));await page.screenshot({path:process.env.TELOA_PACKAGE_KNOWLEDGE_SCREENSHOT,fullPage:false})}
 await summary.click();assert.equal(await materials.getByRole('listitem').count(),0);await summary.click();await items.nth(45).waitFor();assert.equal(await page.evaluate(()=>(window as any).restoreFixture.calls.length),calls)
 await region.getByRole('checkbox').check();await region.getByRole('button',{name:'确认恢复配置',exact:true}).click();await region.getByText(/保存为修订 3/).waitFor();assert.equal(await page.evaluate(()=>(window as any).restoreFixture.calls.filter((c:any)=>c.endpoint.endsWith('/confirm')).length),1);assert.deepEqual(errors,[])
})
test('跨布局技能恢复保留未就绪和员工关联，按需分页不重新请求',async t=>{
 const {page,region,select,errors}=await open(t);await page.evaluate(()=>{const f=(window as any).restoreFixture;f.packageSkills=true;f.rebuild();f.dark()});await select();await region.getByRole('button',{name:'核对恢复条件',exact:true}).click()
 const skills=region.getByRole('region',{name:'技能版本变更',exact:true});await skills.getByText(/部分技能已停用/).waitFor();assert.equal(await skills.getByRole('listitem').count(),0)
 const calls=await page.evaluate(()=>(window as any).restoreFixture.calls.length),summary=skills.getByText('查看 46 项版本变化',{exact:true});await summary.click()
 const items=skills.locator('ul').first().locator(':scope > li');await items.nth(19).waitFor();assert.equal(await items.count(),20);assert.equal(await skills.getByText('恢复采用技能版本 1.0.0',{exact:true}).count(),20)
 await items.first().locator('summary').click();await items.first().getByText('分析员',{exact:true}).waitFor();await items.first().locator('summary').click()
 await skills.getByRole('button',{name:'查看更多差异',exact:true}).click();await items.nth(39).waitFor();assert.equal(await items.count(),40);await skills.getByRole('button',{name:'查看更多差异',exact:true}).click();await items.nth(45).waitFor();assert.equal(await items.count(),46)
 assert.equal(await skills.getByText(/移出技能版本 2.0.0/).count(),23);assert.equal(await page.evaluate(()=>(window as any).restoreFixture.calls.length),calls);assert.equal(await page.evaluate(()=>document.documentElement.scrollWidth<=innerWidth+1),true)
 if(process.env.TELOA_PACKAGE_SKILL_SCREENSHOT){await skills.evaluate((e:HTMLElement)=>e.scrollIntoView({block:'start'}));await page.screenshot({path:process.env.TELOA_PACKAGE_SKILL_SCREENSHOT,fullPage:false})}
 await summary.click();assert.equal(await skills.getByRole('listitem').count(),0);await summary.click();await items.nth(45).waitFor();assert.equal(await page.evaluate(()=>(window as any).restoreFixture.calls.length),calls)
 await region.getByRole('checkbox').check();await region.getByRole('button',{name:'确认恢复配置',exact:true}).click();await region.getByText(/保存为修订 3/).waitFor();assert.equal(await page.evaluate(()=>(window as any).restoreFixture.calls.filter((c:any)=>c.endpoint.endsWith('/confirm')).length),1);assert.deepEqual(errors,[])
})
test('跨布局应用恢复展示真实历史版本与员工待配置，分批展开不重复读取并完成确认',async t=>{
 const {page,region,select,errors}=await open(t);await page.evaluate(()=>{const f=(window as any).restoreFixture;f.packageApplications=true;f.rebuild();f.dark()});await select();await region.getByRole('button',{name:'核对恢复条件',exact:true}).click()
 const applications=region.getByRole('region',{name:'应用版本变更',exact:true});await applications.getByText(/部分员工尚缺少匹配/).waitFor();assert.equal(await applications.getByRole('listitem').count(),0)
 const calls=await page.evaluate(()=>(window as any).restoreFixture.calls.length),summary=applications.getByText('查看 46 项版本变化',{exact:true});await summary.click()
 const items=applications.locator('ul').first().locator(':scope > li');await items.nth(19).waitFor();assert.equal(await items.count(),20);assert.equal(await applications.getByText('恢复采用应用版本 2.0.0',{exact:true}).count(),20)
 await items.first().locator('summary').click();await items.first().getByText('分析员 · 待配置',{exact:true}).waitFor();await items.first().locator('summary').click()
 await applications.getByRole('button',{name:'查看更多差异',exact:true}).click();await items.nth(39).waitFor();assert.equal(await items.count(),40);await applications.getByRole('button',{name:'查看更多差异',exact:true}).click();await items.nth(45).waitFor();assert.equal(await items.count(),46)
 assert.equal(await applications.getByText(/移出应用版本 1.0.0/).count(),23);assert.equal(await page.evaluate(()=>(window as any).restoreFixture.calls.length),calls);assert.equal(await page.evaluate(()=>document.documentElement.scrollWidth<=innerWidth+1),true)
 if(process.env.TELOA_PACKAGE_APPLICATION_SCREENSHOT){await applications.evaluate((e:HTMLElement)=>e.scrollIntoView({block:'start'}));await page.screenshot({path:process.env.TELOA_PACKAGE_APPLICATION_SCREENSHOT,fullPage:false})}
 await summary.click();assert.equal(await applications.getByRole('listitem').count(),0);await summary.click();await items.nth(45).waitFor();assert.equal(await page.evaluate(()=>(window as any).restoreFixture.calls.length),calls)
 await region.getByRole('checkbox').check();await region.getByRole('button',{name:'确认恢复配置',exact:true}).click();await region.getByText(/保存为修订 3/).waitFor();assert.equal(await page.evaluate(()=>(window as any).restoreFixture.calls.filter((c:any)=>c.endpoint.endsWith('/confirm')).length),1);assert.deepEqual(errors,[])
})
test('包内对象回滚显示实际受影响字段并禁止确认',async t=>{
 const {page,region,select,errors}=await open(t)
 await page.evaluate(()=>{const f=(window as any).restoreFixture;f.packageDataConflict=true;f.rebuild();f.dark()})
 await select()
 await region.getByRole('button',{name:'核对恢复条件',exact:true}).click()
 const impact=region.getByRole('region',{name:'配置对记录的影响',exact:true})
 await impact.getByText('alert / severity · 删除字段 · 1 条记录',{exact:true}).waitFor()
 assert.equal(await region.getByRole('button',{name:'确认恢复配置',exact:true}).count(),0)
 assert.equal(await page.evaluate(()=>document.documentElement.scrollWidth<=innerWidth+1),true)
 assert.deepEqual(errors,[])
})
test('已接通的包布局恢复由本人核对后提交，成功回执保留新加载映射并刷新历史',async t=>{
 const {page,region,select,errors}=await open(t);await page.evaluate(()=>{const f=(window as any).restoreFixture;f.packagesReady=true;f.rebuild()});await select();await region.getByRole('button',{name:'核对恢复条件',exact:true}).click()
 await region.getByRole('region',{name:'业务包版本与关联',exact:true}).waitFor();const apply=region.getByRole('button',{name:'确认恢复配置',exact:true});assert.equal(await apply.isDisabled(),true);await region.getByRole('checkbox').check();await apply.click();await region.getByText(/保存为修订 3/).waitFor()
 assert.equal(await page.evaluate(()=>(window as any).restoreFixture.calls.filter((c:any)=>c.endpoint.endsWith('/confirm')).length),1);assert.equal(await page.evaluate(()=>localStorage.getItem('restore')),null);assert.deepEqual(errors,[])
})
test('跨升级恢复展示历史包版本及原资源沿用，26 项按需分批显示，阻塞时没有提交入口',async t=>{
 const {page,region,select,errors}=await open(t);await page.evaluate(()=>{const f=(window as any).restoreFixture;f.packages=true;f.rebuild();f.dark()});await select();await region.getByRole('button',{name:'核对恢复条件',exact:true}).click()
 const packages=region.getByRole('region',{name:'业务包版本与关联',exact:true});await packages.getByText(/全部恢复条件满足后才能应用/).waitFor();assert.equal(await packages.getByRole('listitem').count(),0)
 const calls=await page.evaluate(()=>(window as any).restoreFixture.calls.length);await packages.locator('summary').click();await packages.getByRole('listitem').nth(19).waitFor();assert.equal(await packages.getByRole('listitem').count(),20);await packages.getByText('恢复团队-1 · 1.0.0',{exact:true}).waitFor();await packages.getByText('沿用 1 项已有资源及其历史',{exact:true}).first().waitFor()
 await packages.getByRole('button',{name:'查看更多差异',exact:true}).click();await packages.getByRole('listitem').nth(25).waitFor();assert.equal(await packages.getByRole('listitem').count(),26);await packages.getByText('恢复团队-13 · 2.0.0',{exact:true}).waitFor();assert.equal(await page.evaluate(()=>(window as any).restoreFixture.calls.length),calls)
 assert.equal(await region.getByRole('button',{name:'确认恢复配置',exact:true}).count(),0);assert.equal(await region.getByRole('checkbox').count(),0);assert.equal(await page.evaluate(()=>document.documentElement.scrollWidth<=window.innerWidth+1),true)
 if(process.env.TELOA_TEAM_PACKAGES_SCREENSHOT){await packages.evaluate((e:HTMLElement)=>e.scrollIntoView({block:'start'}));await page.screenshot({path:process.env.TELOA_TEAM_PACKAGES_SCREENSHOT,fullPage:false})}
 await packages.locator('summary').click();await page.waitForFunction(()=>document.querySelectorAll('section[aria-label="业务包版本与关联"] li').length===0);assert.equal(await page.evaluate(()=>(window as any).restoreFixture.calls.length),calls);assert.equal(await page.evaluate(()=>(window as any).restoreFixture.applied),0);assert.deepEqual(errors,[])
})
test('应用恢复显示待配置及暂停影响，26 项差异分批展开不重新请求，成功后仍说明授权未恢复',async t=>{
 const {page,region,select,errors}=await open(t);await page.evaluate(()=>{const f=(window as any).restoreFixture;f.applications=true;f.rebuild()});await select();await region.getByRole('button',{name:'核对恢复条件',exact:true}).click()
 const applications=region.getByRole('region',{name:'应用连接与默认选择',exact:true});await applications.getByText(/账号、连接或操作权限仍需配置/).waitFor();assert.equal(await applications.locator('li').count(),0);await region.getByText(/以下员工将暂停/).waitFor()
 const calls=await page.evaluate(()=>(window as any).restoreFixture.calls.length);await applications.locator('summary').click();await applications.locator('li').nth(19).waitFor();assert.equal(await applications.locator('li').count(),20);await applications.getByText('生产日志新名称 生产日志',{exact:true}).getByRole('img',{name:'改为',exact:true}).waitFor();await applications.getByRole('button',{name:'查看更多差异',exact:true}).click();await applications.locator('li').nth(25).waitFor();assert.equal(await applications.locator('li').count(),26);assert.equal(await page.evaluate(()=>(window as any).restoreFixture.calls.length),calls)
 await page.evaluate(()=>(window as any).restoreFixture.dark());assert.equal(await page.evaluate(()=>document.documentElement.scrollWidth<=window.innerWidth+1),true)
 if(process.env.TELOA_TEAM_APPLICATION_SCREENSHOT){await applications.evaluate((e:HTMLElement)=>e.scrollIntoView({block:'start'}));await page.screenshot({path:process.env.TELOA_TEAM_APPLICATION_SCREENSHOT,fullPage:false})}
 assert.equal(await region.getByRole('button',{name:'确认恢复配置',exact:true}).isDisabled(),true);await region.getByRole('checkbox').check();await region.getByRole('button',{name:'确认恢复配置',exact:true}).click();await region.getByText(/已完成原恢复请求/).waitFor();await region.getByText(/配置恢复后仍须核对运行条件/).waitFor();assert.deepEqual(errors,[])
})

test('整包恢复按需展示包知识发布版本与撤回影响，展开更多不重读，确认后才恢复',async t=>{
 const {page,region,select,errors}=await open(t);await page.evaluate(()=>{const f=(window as any).restoreFixture;f.packageKnowledge=true;f.rebuild()});await select();await region.getByRole('button',{name:'核对恢复条件',exact:true}).click()
 const knowledge=region.getByRole('region',{name:'包内知识版本',exact:true});await knowledge.getByText(/恢复 25 项包内知识采用/).waitFor();await knowledge.getByText(/部分资料已撤回或停止采用/).waitFor();assert.equal(await knowledge.locator('li').count(),0)
 const calls=await page.evaluate(()=>(window as any).restoreFixture.calls.length);await knowledge.getByText('查看知识变化',{exact:true}).click();await knowledge.locator('li').nth(19).waitFor();assert.equal(await knowledge.locator('li').count(),20);assert.equal(await knowledge.getByText('2.0.0 1.0.0',{exact:true}).count(),20);await knowledge.getByRole('button',{name:'查看更多差异'}).click();await knowledge.locator('li').nth(24).waitFor();assert.equal(await knowledge.locator('li').count(),25);assert.equal(await page.evaluate(()=>(window as any).restoreFixture.calls.length),calls)
 await page.evaluate(()=>(window as any).restoreFixture.dark());assert.equal(await page.evaluate(()=>document.documentElement.scrollWidth<=window.innerWidth+1),true)
 if(process.env.TELOA_TEAM_PACKAGE_KNOWLEDGE_SCREENSHOT){await knowledge.evaluate((element:HTMLElement)=>element.scrollIntoView({block:'start'}));await page.screenshot({path:process.env.TELOA_TEAM_PACKAGE_KNOWLEDGE_SCREENSHOT,fullPage:false})}
 assert.equal(await region.getByRole('button',{name:'确认恢复配置',exact:true}).isDisabled(),true);await region.getByRole('checkbox').check();await region.getByRole('button',{name:'确认恢复配置',exact:true}).click();await region.getByText(/已完成原恢复请求/).waitFor();assert.equal(await page.evaluate(()=>(window as any).restoreFixture.calls.filter((c:any)=>c.endpoint.endsWith('/confirm')).length),1);assert.deepEqual(errors,[])
})
test('知识恢复列出真实采用与不可用状态，按需展开二十项，不额外刷新目录',async t=>{
 const {page,region,select,errors}=await open(t);await page.evaluate(()=>{const f=(window as any).restoreFixture;f.knowledge=true;f.rebuild()});await select();await region.getByRole('button',{name:'核对恢复条件',exact:true}).click()
 const knowledge=region.getByRole('region',{name:'知识采用版本',exact:true});await knowledge.getByText(/将恢复 25 项知识采用/).waitFor();await knowledge.getByText(/部分资料已撤回或停止采用/).waitFor();assert.equal(await knowledge.locator('li').count(),0)
 const calls=await page.evaluate(()=>(window as any).restoreFixture.calls.length);await knowledge.getByText('查看知识变化',{exact:true}).click();await knowledge.locator('li').nth(19).waitFor();assert.equal(await knowledge.locator('li').count(),20);await knowledge.getByRole('button',{name:'查看更多差异'}).click();await knowledge.locator('li').nth(24).waitFor();assert.equal(await knowledge.locator('li').count(),25);assert.equal(await page.evaluate(()=>(window as any).restoreFixture.calls.length),calls)
 await knowledge.getByText('加入 历史手册',{exact:true}).waitFor();const removed=knowledge.getByRole('listitem').filter({hasText:'移出 当前手册'});assert.equal(await removed.count(),1);assert.equal(await removed.getByText(/部分资料已撤回/).count(),0)
 await page.evaluate(()=>(window as any).restoreFixture.dark());assert.equal(await page.evaluate(()=>document.documentElement.scrollWidth<=window.innerWidth+1),true)
 if(process.env.TELOA_TEAM_KNOWLEDGE_SCREENSHOT)await page.screenshot({path:process.env.TELOA_TEAM_KNOWLEDGE_SCREENSHOT,fullPage:true})
 await region.getByRole('checkbox').check();await region.getByRole('button',{name:'确认恢复配置',exact:true}).click();await region.getByText(/已完成原恢复请求/).waitFor();assert.deepEqual(errors,[])
})
async function open(t:any){const page=await browser.newPage({viewport:{width:390,height:844}});t.after(()=>page.close());page.setDefaultTimeout(5000);const errors:string[]=[];page.on('pageerror',(e:Error)=>errors.push(e.message));await page.route('**/*',(route:any)=>route.request().url()==='http://127.0.0.1/restore'?route.fulfill({contentType:'text/html',body:'<html lang="zh-CN"><meta name="viewport" content="width=device-width,initial-scale=1"><body><div id="root"></div></body></html>'}):route.abort());await page.goto('http://127.0.0.1/restore');await page.addStyleTag({content:styles+'body{margin:16px;background:var(--teloa-main);color:var(--teloa-text)}'});await page.addScriptTag({content:script});const select=async()=>{await page.getByRole('button',{name:'比较修订 1',exact:true}).click();await page.getByRole('region',{name:'恢复配置',exact:true}).waitFor()};await select();return {page,select,errors,region:page.getByRole('region',{name:'恢复配置',exact:true})}}
test('对话提交的修订显示原会话和消息，展开来源沿用当前历史读取',async t=>{
 const {page,errors}=await open(t)
 await page.evaluate(()=>{const f=(window as any).restoreFixture;f.conversation=true;f.rebuild()})
 const revision=page.getByRole('button',{name:'比较修订 3',exact:true})
 await revision.waitFor();assert.match(await revision.innerText(),/本人业务对话/);await revision.click()
 const origin=page.locator('summary').filter({hasText:/^本人业务对话$/})
 await origin.waitFor()
 const calls=await page.evaluate(()=>(window as any).restoreFixture.calls.length)
 await origin.click();await page.getByText(chatSession,{exact:true}).waitFor();await page.getByText('restore-message',{exact:true}).waitFor()
 assert.equal(await page.evaluate(()=>(window as any).restoreFixture.calls.length),calls)
 assert.equal(await page.evaluate(()=>document.documentElement.scrollWidth<=window.innerWidth+1),true)
 assert.deepEqual(errors,[])
})
test('恢复页面先预览暂停影响再明确确认，渲染不重读目录，390px大字号和深色无溢出',async t=>{
 const {page,region,errors}=await open(t);const calls=await page.evaluate(()=>(window as any).restoreFixture.calls.length);await page.evaluate(()=>{(window as any).restoreFixture.rerender();(window as any).restoreFixture.rerender()});assert.equal(await page.evaluate(()=>(window as any).restoreFixture.calls.length),calls)
 assert.equal(await region.getByRole('checkbox').count(),0);await region.getByRole('button',{name:'核对恢复条件',exact:true}).click();await region.getByText(/以下员工将暂停/).waitFor();const apply=region.getByRole('button',{name:'确认恢复配置',exact:true});assert.equal(await apply.isDisabled(),true);assert.equal(await page.evaluate(()=>(window as any).restoreFixture.applied),0)
 await region.getByRole('checkbox').check();assert.equal(await apply.isEnabled(),true);await page.evaluate(()=>(window as any).restoreFixture.dark());assert.equal(await page.evaluate(()=>document.documentElement.scrollWidth<=window.innerWidth+1),true)
 if(process.env.TELOA_TEAM_RESTORE_SCREENSHOT)await page.screenshot({path:process.env.TELOA_TEAM_RESTORE_SCREENSHOT,fullPage:true})
 await apply.click();await region.getByText(/已完成原恢复请求，保存为修订 3/).waitFor();assert.equal(await page.evaluate(()=>(window as any).restoreFixture.calls.filter((c:any)=>c.endpoint.endsWith('/confirm')).length),1);assert.equal(await region.getByRole('checkbox').count(),0);assert.deepEqual(errors,[])
})
test('响应丢失后重建页面保留原请求，其他业务不能确认该请求，核对成功清除记录',async t=>{
 const {page,region,select,errors}=await open(t);await page.evaluate(()=>(window as any).restoreFixture.lose=true);await region.getByRole('button',{name:'核对恢复条件',exact:true}).click();await region.getByRole('checkbox').check();await region.getByRole('button',{name:'确认恢复配置',exact:true}).click();await region.getByRole('button',{name:'核对原恢复请求',exact:true}).waitFor();assert.ok(await page.evaluate(()=>localStorage.getItem('restore')))
 await page.evaluate(()=>(window as any).restoreFixture.rebuild());await select();await region.getByRole('button',{name:'核对原恢复请求',exact:true}).waitFor()
 await page.evaluate(()=>(window as any).restoreFixture.scope('AppSec'));await select();assert.equal(await region.getByRole('button',{name:'核对原恢复请求',exact:true}).count(),0);await region.getByText(/业务 SOC 的修订 1/).waitFor()
 await page.evaluate(()=>(window as any).restoreFixture.scope('SOC'));await select();await region.getByRole('button',{name:'核对原恢复请求',exact:true}).click();await region.getByText(/已完成原恢复请求/).waitFor();const requests=await page.evaluate(()=>(window as any).restoreFixture.calls.filter((c:any)=>c.endpoint.endsWith('/confirm')).map((c:any)=>c.payload));assert.equal(requests.length,2);assert.deepEqual(requests[0],requests[1]);assert.equal(await page.evaluate(()=>localStorage.getItem('restore')),null);assert.deepEqual(errors,[])
})
test('条件变化与未结束工作禁止确认；切换业务后迟到预览不能带入新业务',async t=>{
 const {page,region,select,errors}=await open(t);await page.evaluate(()=>(window as any).restoreFixture.stale=true);await region.getByRole('button',{name:'核对恢复条件',exact:true}).click();await region.getByText(/当前配置已变化/).waitFor();assert.equal(await region.getByRole('checkbox').count(),0)
 await page.evaluate(()=>{const f=(window as any).restoreFixture;f.stale=false;f.blocked=true});await region.getByRole('button',{name:'核对恢复条件',exact:true}).click();await region.getByText(/关联任务、委托或计划尚未收口/).waitFor();assert.equal(await region.getByRole('button',{name:'确认恢复配置',exact:true}).count(),0)
 await page.evaluate(()=>{const f=(window as any).restoreFixture;f.blocked=false;f.delay=true});await region.getByRole('button',{name:'核对恢复条件',exact:true}).click();await page.waitForFunction(()=>(window as any).restoreFixture.pending.length===1)
 await page.evaluate(()=>{const f=(window as any).restoreFixture;f.delay=false;f.scope('AppSec')});await select();await page.evaluate(()=>(window as any).restoreFixture.pending.shift()());assert.equal(await region.getByRole('checkbox').count(),0);assert.equal(await page.evaluate(()=>(window as any).restoreFixture.applied),0);assert.deepEqual(errors,[])
})
test('业务定义恢复展示真实字段差异和记录影响，按需展开与分批显示不触发重复请求，兼容阻塞隐藏确认',async t=>{
 const {page,region,select,errors}=await open(t);await page.evaluate(()=>{const f=(window as any).restoreFixture;f.business=true;f.rebuild()});await select();await region.getByRole('button',{name:'核对恢复条件',exact:true}).click()
 await region.getByText(/将配置 2 的内容恢复为配置 1/).waitFor();assert.equal(await region.locator('pre').count(),0);const calls=await page.evaluate(()=>(window as any).restoreFixture.calls.length)
 await region.getByText('查看字段差异',{exact:true}).click();await page.waitForFunction(()=>document.querySelectorAll('section[aria-label="业务定义与页面"] pre').length===40)
 await region.getByRole('button',{name:'查看更多差异',exact:true}).click();assert.equal(await region.locator('pre').count(),80);assert.equal(await page.evaluate(()=>(window as any).restoreFixture.calls.length),calls)
 await page.evaluate(()=>(window as any).restoreFixture.dark());assert.equal(await page.evaluate(()=>document.documentElement.scrollWidth<=window.innerWidth+1),true)
 if(process.env.TELOA_TEAM_BUSINESS_SCREENSHOT){await region.getByText('查看字段差异',{exact:true}).click();await page.waitForFunction(()=>document.querySelectorAll('section[aria-label="业务定义与页面"] pre').length===0);await page.screenshot({path:process.env.TELOA_TEAM_BUSINESS_SCREENSHOT,fullPage:true})}
 await region.getByRole('checkbox').check();await region.getByRole('button',{name:'确认恢复配置',exact:true}).click();await region.getByText(/保存为修订 3/).waitFor()
 await page.evaluate(()=>{const f=(window as any).restoreFixture;f.blocked=true;f.rebuild()});await select();await region.getByRole('button',{name:'核对恢复条件',exact:true}).click();await region.getByText(/历史配置与现有记录不兼容/).waitFor()
 const impact=region.getByRole('region',{name:'配置对记录的影响',exact:true});assert.equal(await impact.getByRole('listitem').count(),20);await impact.getByRole('button',{name:'查看更多记录影响',exact:true}).click();assert.equal(await impact.getByRole('listitem').count(),40);assert.equal(await region.getByRole('checkbox').count(),0);assert.equal(await region.getByRole('button',{name:'确认恢复配置',exact:true}).count(),0);assert.deepEqual(errors,[])
})
test('来源恢复预览说明旧记录与暂停状态，32 条采集变化按需显示，展开不重读并适配窄屏',async t=>{
 const {page,region,select,errors}=await open(t);await page.evaluate(()=>{const f=(window as any).restoreFixture;f.business=true;f.rebuild();f.dark()});await select();await region.getByRole('button',{name:'核对恢复条件',exact:true}).click()
 const sources=region.getByRole('region',{name:'数据采集变化',exact:true});await sources.getByText(/新来源没有返回的旧记录不会因此归档/).waitFor();assert.equal(await sources.getByRole('listitem').count(),0)
 const calls=await page.evaluate(()=>(window as any).restoreFixture.calls.length);await sources.locator('summary').click();await sources.getByRole('listitem').first().waitFor();assert.equal(await sources.getByRole('listitem').count(),20);await sources.getByRole('button',{name:'查看更多采集变化',exact:true}).click();await sources.getByRole('listitem').nth(31).waitFor();assert.equal(await sources.getByRole('listitem').count(),32)
 assert.equal(await page.evaluate(()=>(window as any).restoreFixture.calls.length),calls);assert.equal(await page.evaluate(()=>document.documentElement.scrollWidth<=window.innerWidth+1),true)
 if(process.env.TELOA_SYNC_BASELINE_SCREENSHOT){await sources.evaluate((element:HTMLElement)=>element.scrollIntoView({block:'start'}));await page.screenshot({path:process.env.TELOA_SYNC_BASELINE_SCREENSHOT,fullPage:false})}
 assert.equal(await region.getByRole('button',{name:'确认恢复配置',exact:true}).isDisabled(),true);assert.deepEqual(errors,[])
})

test('技能恢复展示当前与目标版本及停用边界，按需分批展开不重复查询，明确确认才应用',async t=>{
 const {page,region,select,errors}=await open(t);await page.evaluate(()=>{const f=(window as any).restoreFixture;f.skills=true;f.rebuild();f.dark()});await select();await region.getByRole('button',{name:'核对恢复条件',exact:true}).click()
 const skills=region.getByRole('region',{name:'技能采用版本',exact:true});await skills.getByText(/将恢复 41 项技能采用/).waitFor();await skills.getByText(/部分目标技能已停用/).waitFor();assert.equal(await skills.getByRole('listitem').count(),0)
 const calls=await page.evaluate(()=>(window as any).restoreFixture.calls.length);await skills.locator('summary').click();await skills.getByRole('listitem').first().waitFor();assert.equal(await skills.getByRole('listitem').count(),20);await skills.getByText('2.0.0 1.0.0',{exact:true}).first().getByRole('img',{name:'改为',exact:true}).waitFor();await skills.getByRole('button',{name:'查看更多差异',exact:true}).click();assert.equal(await skills.getByRole('listitem').count(),40)
 assert.equal(await page.evaluate(()=>(window as any).restoreFixture.calls.length),calls);assert.equal(await page.evaluate(()=>document.documentElement.scrollWidth<=window.innerWidth+1),true)
 if(process.env.TELOA_TEAM_SKILLS_SCREENSHOT){await skills.evaluate((element:HTMLElement)=>element.scrollIntoView({block:'start'}));await page.screenshot({path:process.env.TELOA_TEAM_SKILLS_SCREENSHOT,fullPage:false})}
 const apply=region.getByRole('button',{name:'确认恢复配置',exact:true});assert.equal(await apply.isDisabled(),true);await region.getByRole('checkbox').check();await apply.click();await region.getByText(/保存为修订 3/).waitFor();assert.equal(await page.evaluate(()=>(window as any).restoreFixture.calls.filter((c:any)=>c.endpoint.endsWith('/confirm')).length),1);assert.deepEqual(errors,[])
})

test('连接使用关系恢复显示真实选用范围，50 项分批复用预览且不会提示暂停在途工作',async t=>{
 const {page,region,select,errors}=await open(t);await page.evaluate(()=>{const f=(window as any).restoreFixture;f.applicationSelections=true;f.rebuild()});await select();await region.getByRole('button',{name:'核对恢复条件',exact:true}).click()
 const applications=region.getByRole('region',{name:'应用连接与默认选择',exact:true});await applications.getByText(/账号、连接或操作权限仍需配置/).waitFor();assert.equal(await region.getByText(/以下员工将暂停/).count(),0)
 const requests=await page.evaluate(()=>(window as any).restoreFixture.calls.length);await applications.locator('summary').click();await applications.locator('li').nth(19).waitFor();await applications.getByText('验证日志 生产日志 / 验证日志',{exact:true}).first().getByRole('img',{name:'改为',exact:true}).waitFor()
 await applications.getByRole('button',{name:'查看更多差异',exact:true}).click();await applications.locator('li').nth(39).waitFor();await applications.getByRole('button',{name:'查看更多差异',exact:true}).click();await applications.locator('li').nth(49).waitFor();assert.equal(await applications.locator('li').count(),50);assert.equal(await page.evaluate(()=>(window as any).restoreFixture.calls.length),requests)
 await page.evaluate(()=>(window as any).restoreFixture.dark());assert.equal(await page.evaluate(()=>document.documentElement.scrollWidth<=window.innerWidth+1),true);await applications.evaluate((e:HTMLElement)=>e.scrollIntoView({block:'start'}));await page.screenshot({path:'/tmp/teloa-team-application-selections.png'})
 await region.getByRole('checkbox').check();await region.getByRole('button',{name:'确认恢复配置',exact:true}).click();await region.getByText(/已完成原恢复请求/).waitFor();assert.deepEqual(errors,[])
})


test('整包恢复展示应用实际版本和员工待配置状态，25 项按需展开且不重复读取',async t=>{
 const {page,region,select,errors}=await open(t);await page.evaluate(()=>{const f=(window as any).restoreFixture;f.applicationAdoptions=true;f.rebuild();f.dark()});await select();await region.getByRole('button',{name:'核对恢复条件',exact:true}).click()
 const changes=region.getByRole('region',{name:'应用版本变更',exact:true});await changes.getByText(/部分员工尚缺少匹配的连接/).waitFor();assert.equal(await changes.getByRole('listitem').count(),0)
 const requests=await page.evaluate(()=>(window as any).restoreFixture.calls.length);await changes.getByText('查看 25 项版本变化',{exact:true}).click();await changes.getByRole('listitem').nth(19).waitFor();assert.equal(await changes.getByRole('listitem').count(),20)
 await changes.getByRole('button',{name:'查看更多差异',exact:true}).click();assert.equal(await changes.getByRole('listitem').count(),25);await changes.getByText('受影响的员工 · 1',{exact:true}).first().click();await changes.getByText('分析员 · 待配置',{exact:true}).waitFor()
 assert.equal(await page.evaluate(()=>(window as any).restoreFixture.calls.length),requests);assert.equal(await page.evaluate(()=>document.documentElement.scrollWidth<=window.innerWidth+1),true)
 if(process.env.TELOA_TEAM_APPLICATION_ADOPTION_SCREENSHOT){await changes.evaluate((e:HTMLElement)=>e.scrollIntoView({block:'start'}));await page.screenshot({path:process.env.TELOA_TEAM_APPLICATION_ADOPTION_SCREENSHOT})}
 assert.equal(await region.getByRole('button',{name:'确认恢复配置',exact:true}).isDisabled(),true);await region.getByRole('checkbox').check();await region.getByRole('button',{name:'确认恢复配置',exact:true}).click();await region.getByText(/已完成原恢复请求/).waitFor();assert.deepEqual(errors,[])
})
