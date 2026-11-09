import test,{before,after} from 'node:test'
import assert from 'node:assert/strict'
import {fileURLToPath} from 'node:url'
import {build} from 'vite'
import {applicationAdoptionFixture} from '../../../contract/tests/fixtures/application-adoptions.ts'
import {knowledgeAdoptionFixture} from '../../../contract/tests/fixtures/knowledge-adoptions.ts'
import {restoreFixture} from '../../../contract/tests/fixtures/team-configuration-restore.ts'
import {skillAdoptionFixture} from './fixtures/skill-adoption-fixture.ts'
// @ts-expect-error 复用当前工作树的浏览器加载器。
import {loadPlaywright,launchOptions} from './fixtures/load-playwright.mjs'

let browser:any,script:string,styles:string
before(async()=>{
 const root=fileURLToPath(new URL('../../../../',import.meta.url)),client=fileURLToPath(new URL('../src/client/',import.meta.url)),entryId=root+'__business_recovery_feedback.tsx'
 const skill=skillAdoptionFixture(),data={application:applicationAdoptionFixture(2),knowledge:knowledgeAdoptionFixture(2),team:restoreFixture().comparison,skill:{record:skill.target,directory:{items:skill.fixture.rows}}}
 const entry=`import React,{useState} from 'react';import {createRoot} from 'react-dom/client';
 import {ApplicationAdoptionPanel} from '${client}ApplicationAdoptionPanel.tsx';import {createApplicationAdoptionApi} from '${client}application-adoption-api.ts';
 import {KnowledgeAdoptionPanel} from '${client}KnowledgeAdoptionPanel.tsx';import {createKnowledgeAdoptionApi} from '${client}knowledge-adoption-api.ts';
 import {SkillAdoptionPanel} from '${client}SkillAdoptionPanel.tsx';import {createSkillAdoptionApi} from '${client}skill-adoption-api.ts';
 import {PlanCatchupPanel} from '${client}PlanCatchupPanel.tsx';import {createPlanCatchupApi} from '${client}plan-catchup-api.ts';
 import {TeamConfigurationRestore} from '${client}TeamConfigurationRestore.tsx';import {createTeamConfigurationRestoreApi} from '${client}team-configuration-restore-api.ts';
 import {I18nProvider} from '${client}i18n/provider.tsx';import {translateMessage} from '${client}i18n/messages.ts';
 const data=${JSON.stringify(data)},kind=window.recoveryKind,f=window.recoveryFixture={raw:'{broken',mode:'silent',calls:[],changed:0};
 const journal={read:()=>f.raw,write:value=>{f.raw=value},clear:()=>{if(f.mode==='throw')throw Error('local storage failed');if(f.mode!=='silent')f.raw=null}};
 const call=async(endpoint,payload)=>{f.calls.push({endpoint,payload});if(endpoint.endsWith('/directory'))return data[kind].directory;if(kind==='plan'&&endpoint.endsWith('/history'))return {items:[],cursor:null};throw Error('Unexpected remote request '+endpoint)};
 const changed=()=>{f.changed++},locale={locale:'zh-CN',dshLocale:'zh-CN',revision:1},runtime={getSnapshot:()=>locale,subscribe:()=>()=>{},t:(key,params)=>translateMessage('zh-CN',key,params)};
 function App(){const [api]=useState(()=>kind==='application'?createApplicationAdoptionApi(call,data.application.owner,journal):kind==='knowledge'?createKnowledgeAdoptionApi(call,data.knowledge.owner,journal):kind==='skill'?createSkillAdoptionApi(call,journal):kind==='plan'?createPlanCatchupApi(call,journal):createTeamConfigurationRestoreApi(call,data.team.ownerId,journal));
 return <I18nProvider runtime={runtime}>{kind==='application'?<ApplicationAdoptionPanel api={api} loadId={data.application.loadId} onChanged={changed}/>:kind==='knowledge'?<KnowledgeAdoptionPanel api={api} loadId={data.knowledge.loadId} onChanged={changed}/>:kind==='skill'?<SkillAdoptionPanel api={api} record={data.skill.record} onChanged={changed}/>:kind==='plan'?<PlanCatchupPanel api={api} plan={{id:data.knowledge.loadId,ownerId:data.knowledge.owner,version:1,configVersion:1,state:'active'}} enabled missed={undefined} changed={changed} openTask={()=>{throw Error('Unexpected task navigation')}}/>:<TeamConfigurationRestore api={api} comparison={data.team} changed={changed}/>}</I18nProvider>}
 createRoot(document.getElementById('root')).render(<App/>);`
 const built=await build({configFile:false,root,logLevel:'error',resolve:{alias:{'@teloa/contract':root+'packages/contract/src/index.ts'}},plugins:[{name:'business-recovery-feedback',enforce:'pre',resolveId:id=>id.endsWith('business-recovery-feedback')?entryId:null,load:id=>id===entryId?entry:null}],define:{'process.env.NODE_ENV':'"development"'},build:{write:false,minify:false,rollupOptions:{external:(id:string)=>id.startsWith('node:')},lib:{entry:'business-recovery-feedback',name:'RecoveryFeedback',formats:['iife']}}})
 const bundle=Array.isArray(built)?built[0]:built;assert.ok(bundle&&'output'in bundle)
 script=bundle.output.find(item=>item.type==='chunk')!.code;styles=bundle.output.flatMap(item=>item.type==='asset'&&item.fileName.endsWith('.css')?[String(item.source)]:[]).join('\n')
 browser=await loadPlaywright().chromium.launch(launchOptions())
},{timeout:60000})
after(async()=>{await browser?.close()})

for(const kind of ['application','knowledge','skill','plan','team'])test(kind+'：清理失败保留记录；成功后独立反馈，不提交或重读远端且保留输入',async t=>{
 const page=await browser.newPage({viewport:{width:390,height:844}}),errors:string[]=[];page.setDefaultTimeout(5000)
 t.after(async()=>{await page.close();assert.deepEqual(errors,[])})
 page.on('pageerror',(error:Error)=>errors.push(error.message))
 await page.route('**/*',(route:any)=>route.request().isNavigationRequest()?route.fulfill({contentType:'text/html',body:'<html lang="zh-CN"><body><div id="root"></div></body></html>'}):route.abort())
 await page.goto('https://recovery.invalid/');await page.evaluate((value:string)=>{(window as any).recoveryKind=value},kind)
 await page.addStyleTag({content:styles});await page.addScriptTag({content:script})
 if(['application','knowledge','plan'].includes(kind))await page.locator('details').first().locator(':scope > summary').click()
 await page.getByRole('alert').first().waitFor()
 if(['application','knowledge','team'].includes(kind))await page.getByText('放弃本地重试记录',{exact:true}).click()
 const discard=page.getByRole('button',{name:'丢弃这条恢复记录',exact:true}),notice=page.getByRole('status').filter({hasText:'已丢弃本地恢复记录'})
 await discard.waitFor();await page.waitForFunction(()=>!Array.from(document.querySelectorAll('button')).find(b=>b.textContent==='丢弃这条恢复记录')?.disabled)
 const before=await page.evaluate(()=>({calls:(window as any).recoveryFixture.calls,inputs:Array.from(document.querySelectorAll('input,select,textarea')).map(node=>(node as HTMLInputElement).value)}))
 for(const mode of ['silent','throw']){
  await page.evaluate((value:string)=>{(window as any).recoveryFixture.mode=value},mode);await discard.click()
  await page.waitForFunction(()=>!Array.from(document.querySelectorAll('button')).find(b=>b.textContent==='丢弃这条恢复记录')?.disabled)
  assert.equal(await notice.count(),0);assert.ok(await page.getByRole('alert').count());assert.equal(await page.evaluate(()=>(window as any).recoveryFixture.raw),'{broken')
 }
 await page.evaluate(()=>(window as any).recoveryFixture.mode='clear');await discard.click();await notice.waitFor()
 assert.equal(await page.getByRole('alert').count(),0);assert.equal(await discard.count(),0)
 const after=await page.evaluate(()=>({calls:(window as any).recoveryFixture.calls,inputs:Array.from(document.querySelectorAll('input,select,textarea')).map(node=>(node as HTMLInputElement).value),raw:(window as any).recoveryFixture.raw,changed:(window as any).recoveryFixture.changed}))
 assert.deepEqual(after.calls,before.calls,'清除只处理本机记录，不重读或提交请求');assert.deepEqual(after.inputs,before.inputs);assert.equal(after.raw,null);assert.equal(after.changed,0,'不宣称原业务变更完成')
})
