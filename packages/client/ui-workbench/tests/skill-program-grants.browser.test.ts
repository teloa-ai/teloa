import test from 'node:test'
import assert from 'node:assert/strict'
import {mkdtemp,writeFile,rm} from 'node:fs/promises'
import {fileURLToPath} from 'node:url'
import {join} from 'node:path'
import {build} from 'vite'
// @ts-expect-error 使用工程现有浏览器运行器。
import {loadPlaywright,launchOptions} from './fixtures/load-playwright.mjs'

test('实际员工授权页逐项选择脚本版本，保存精确来源且不自动允许代码或应用',async t=>{
 const root=fileURLToPath(new URL('../../../../',import.meta.url)),client=fileURLToPath(new URL('../src/client/',import.meta.url)),temp=await mkdtemp(join(root,'.runtime-skill-program-grants-'));t.after(()=>rm(temp,{recursive:true,force:true}))
 await writeFile(join(temp,'fixture.tsx'),`
 import React,{useState} from 'react';import {createRoot} from 'react-dom/client';import {RoleToolGrants} from ${JSON.stringify(join(client,'RoleToolGrants.tsx'))};import {createRoleToolGrantApi} from ${JSON.stringify(join(client,'role-tool-grant-api.ts'))};import {I18nProvider} from ${JSON.stringify(join(client,'i18n/provider.tsx'))};import {translateMessage} from ${JSON.stringify(join(client,'i18n/messages.ts'))};
 const roleId='11111111-1111-4111-8111-111111111111',first={skill:'research-and-observability-report-for-platform-operations',script:'prepare-daily-statistics-and-application-operations-report',installationId:'22222222-2222-4222-8222-222222222222',bundleHash:'a'.repeat(64)},second={...first,installationId:'33333333-3333-4333-8333-333333333333',bundleHash:'b'.repeat(64)},rule={name:'teloa_skill_run',allowed:[first,second]},f=window.programGrants={calls:[],first,second,version:2,grant:null,raw:null};
 const api=createRoleToolGrantApi(async(endpoint,input)=>{f.calls.push({endpoint,input:structuredClone(input)});if(endpoint==='role-tools/get')return {roleVersion:f.version,grant:f.grant};if(endpoint==='role-tools/candidates')return {roleVersion:f.version,rules:[rule]};if(endpoint==='role-tools/change'){f.version++;return f.grant={roleId,roleVersion:f.version,state:'active',rules:input.rules,createdAt:'2026-11-11T00:00:00Z'}}throw Error('unexpected call')},{read:()=>f.raw,write:value=>{f.raw=value},clear:()=>{f.raw=null}}),resources={directory:async()=>({resources:[]})},snapshot={locale:'en',dshLocale:'en',revision:1},runtime={t:(key,p)=>translateMessage('en',key,p),subscribe:()=>()=>{},getSnapshot:()=>snapshot};f.save=runtime.t('roleGrant.save');
 function App(){const [revision,refresh]=useState(0),role={id:roleId,version:f.version,state:'paused',storage:'persistent',kind:'employee',name:'Script employee',scopes:['general'],duty:'Reports',dataScope:'Selected applications',executionScope:'Declared scripts',skills:[first.skill],knowledge:[],memories:[],history:[]};return <I18nProvider runtime={runtime}><RoleToolGrants role={role} api={api} resources={resources} changed={()=>refresh(value=>value+1)}/></I18nProvider>}createRoot(document.getElementById('root')).render(<App/>);
 `)
 const built=await build({configFile:false,root,logLevel:'error',define:{'process.env.NODE_ENV':'"development"'},build:{write:false,minify:false,rollupOptions:{external:(id:string)=>id.startsWith('node:'),treeshake:{moduleSideEffects:false}},lib:{entry:join(temp,'fixture.tsx'),name:'SkillProgramGrants',formats:['iife']}}}),bundle=Array.isArray(built)?built[0]:built;assert.ok(bundle&&'output'in bundle)
 const browser=await loadPlaywright().chromium.launch({...launchOptions(),headless:true});t.after(()=>browser.close());const page=await browser.newPage({viewport:{width:1100,height:1000}}),errors:string[]=[];page.setDefaultTimeout(5000);page.on('pageerror',(error:Error)=>errors.push(error.message));await page.route('**/*',(route:any)=>route.abort())
 await page.setContent('<!doctype html><html><body style="font-family:Arial,sans-serif"><div id="root"></div></body></html>');for(const asset of bundle.output)if(asset.type==='asset'&&asset.fileName.endsWith('.css'))await page.addStyleTag({content:String(asset.source)});await page.addScriptTag({content:bundle.output.filter(item=>item.type==='chunk').map(item=>item.code).join('\n')})
 const first=page.getByRole('checkbox',{name:/Skill script:.*aaaaaaaa/}),second=page.getByRole('checkbox',{name:/Skill script:.*bbbbbbbb/});await first.waitFor();assert.equal(await first.isChecked(),false);assert.equal(await second.isChecked(),false)
 await first.check();await second.check();assert.equal(await first.isChecked(),false);assert.equal(await second.isChecked(),true)
 assert.equal(await page.evaluate(()=>(window as any).programGrants.calls.filter((call:any)=>call.endpoint.endsWith('/change')).length),0)
 const save=page.getByRole('button',{name:await page.evaluate(()=>(window as any).programGrants.save),exact:true});assert.equal(await save.isDisabled(),false);await save.click();await page.waitForFunction(()=>(window as any).programGrants.grant!==null)
 const saved=await page.evaluate(()=>(window as any).programGrants);assert.equal(saved.calls.filter((call:any)=>call.endpoint==='role-tools/change').length,1);assert.deepEqual(saved.grant.rules,[{name:'teloa_skill_run',allowed:[saved.second]}]);assert.ok(saved.calls.every((call:any)=>call.endpoint.startsWith('role-tools/')))
 for(const width of [320,390,1100]){await page.setViewportSize({width,height:1000});assert.equal(await page.evaluate(()=>document.documentElement.scrollWidth<=innerWidth),true)}
 await page.screenshot({path:'/tmp/teloa-skill-program-grants.png',fullPage:true});assert.deepEqual(errors,[])
})
