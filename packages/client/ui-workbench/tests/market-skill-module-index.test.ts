import assert from 'node:assert/strict'
import test from 'node:test'
import {marketModuleIndex} from '../src/client/market-module-index.ts'
import {marketSkillModuleIndex} from '../src/client/market-skill-module-index.ts'
import {skillInstallationDirectory} from '../src/client/skill-installation-directory.ts'
import {marketSkillRuntimeFromDirectory,type MarketSkillRuntime} from '../src/client/market-runtime-state.ts'
import type {MarketItem} from '../src/client/market-preview.ts'
import type {IndustryLoadRecord} from '../src/client/industry-load-api.ts'
import type {SkillInstallationRecord,SkillInstallUsage} from '../src/client/skill-install-api.ts'
import {createSkillInstallApi} from '../src/client/skill-install-api.ts'

const uuid=(n:number)=>'10000000-0000-4000-8000-'+String(n).padStart(12,'0'),hash='a'.repeat(64),owner='本人'
const installed=(id=1,contentId=uuid(20),version='1.0.0'):SkillInstallationRecord=>({id:uuid(id),ownerId:owner,source:{kind:'atomic',contentId,contentHash:hash,resourceId:'method',resourceVersion:version},bundleHash:'b'.repeat(64),native:{name:'method',description:'方法',modelInvocable:true,userInvocable:true,bodyHash:'c'.repeat(64)},state:'installed',version:2,createdAt:'2026-11-10T00:00:00.000Z',updatedAt:'2026-11-10T00:00:00.000Z'})
const item=(id=20,version='1.0.0'):MarketItem=>({id:'content-'+id,kind:'skill',title:'同名技能',summary:'说明',version,hash,scope:'general',visibility:'personal',source:{kind:'stored',contentId:uuid(id)},owner:'DSH',author:'本人',license:'MIT',compatibility:'DSH',components:[],requirements:[],output:'结果',contentStorage:{contentId:uuid(id),createdAt:'2026-11-10T00:00:00.000Z',loaded:false,identity:{namespace:'example',name:'method'},resourceIds:['method']}})
const load=(n:number,status:IndustryLoadRecord['status']='active'):IndustryLoadRecord=>({id:uuid(n),ownerId:owner,contentId:uuid(30),contentHash:hash,templateId:'team',templateVersion:'9.0.0',templateTitle:'团队 '+n,domain:'soc',scope:'team-'+n,description:'说明',targetVersion:1,space:{id:uuid(100),name:'我的工作空间',version:1,scope:'team-'+n},items:[{localId:'alias',instanceId:uuid(n+200),kind:'skill',title:'包中方法',version:'9.0.0',required:true,status:'pending-adapter'}],relations:[],entrypoints:[],createdAt:'2026-11-10T00:00:00.000Z',mappingHash:hash,status})
const runtime=(records:SkillInstallationRecord[],usages:SkillInstallUsage[]=[]):MarketSkillRuntime=>({state:'ready',facts:records.map(record=>({record,availability:null,observation:null})),usages,directoryLoaded:true})

test('原生安装和多个团队采用归入固定资源，保留真实采用版本；不按模板版本或旧安装来源推断',()=>{
 const a=load(40),b=load(41),old=load(42,'superseded'),record={...installed(),source:{...installed().source,kind:'industry-local' as const,loadId:old.id,itemInstanceId:old.items[0]!.instanceId}}
 const rows=marketModuleIndex([item(),item(21,'2.0.0')],[],'zh-CN'),uses=[a,b].map(l=>({loadId:l.id,itemInstanceId:l.items[0]!.instanceId,installationId:record.id}))
 const merged=marketSkillModuleIndex(rows,runtime([record],uses),[a,b,old],'zh-CN')
 assert.equal(merged.length,1);assert.equal(merged[0]!.sources.length,2);assert.equal(merged[0]!.skillInstallations?.length,1)
 assert.deepEqual(merged[0]!.skillInstallations![0]!.uses.map(use=>use.teamTitle),['团队 40','团队 41'])
 assert.equal(marketSkillModuleIndex(rows,runtime([record],uses),[a,b,old],'zh-CN',{'team-40':'已改名的研究组'})[0]!.skillInstallations![0]!.uses[0]!.teamTitle,'已改名的研究组')
 assert.equal(merged[0]!.skillInstallations![0]!.fact.record.source.resourceVersion,'1.0.0')
 assert.ok(rows.every(row=>!('skillInstallations'in row)));assert.ok(merged[0]!.sources.every(source=>!source.installed))
 assert.equal(marketSkillModuleIndex(rows,runtime([record]),[a,b,old],'zh-CN')[0]!.skillInstallations![0]!.uses.length,0)
 assert.equal(marketSkillModuleIndex(rows,runtime([]),[a,b,old],'zh-CN')[0]!.skillInstallations,undefined)
})

test('公共别名仅沿确切固定引用关联真实原子安装，来源不在目录仍可管理，不认领同名不同摘要',()=>{
 const manifest={format:'teloa.business-package/v5',id:'team',identity:{namespace:'example',name:'team'},title:'业务包',version:'1.0.0',domain:'soc',scope:'soc',description:'说明',resources:[{id:'alias',identity:{namespace:'example',name:'method'},kind:'skill',title:'公共方法',version:'1.0.0',required:true,source:{kind:'public',id:'method',version:'1.0.0'}}],relations:[],entrypoints:[]}
 const bundle={...item(30),kind:'bundle',manifest,contentStorage:{...item(30).contentStorage!,references:[{resourceId:'alias',sourceContentId:uuid(20),sourceResourceId:'method',sourceHash:hash}],resourceIds:['alias']}} as MarketItem
 const record={...installed(),source:{...installed().source,kind:'industry-public' as const,contentId:uuid(30),resourceId:'alias',loadId:uuid(40),itemInstanceId:uuid(240),sourceContentId:uuid(20),sourceContentHash:hash,sourceResourceId:'method',sourceResourceVersion:'1.0.0'}}
 const rows=marketModuleIndex([bundle],[],'zh-CN'),merged=marketSkillModuleIndex(rows,runtime([record]),[],'zh-CN')
 assert.equal(merged.length,1);assert.equal(merged[0]!.identity?.name,'method');assert.equal(merged[0]!.skillInstallations?.length,1)
 const wrong={...record,source:{...record.source,sourceContentHash:'d'.repeat(64)}}
 const distinct=marketSkillModuleIndex(rows,runtime([wrong]),[],'zh-CN');assert.equal(distinct.length,2);assert.equal(distinct.find(row=>row.skillInstallations)?.identity,undefined)
 const absent=marketSkillModuleIndex([],runtime([record]),[],'zh-CN');assert.equal(absent.length,1);assert.equal(absent[0]!.sources[0]!.target?.contentId,uuid(20));assert.equal(absent[0]!.sources[0]!.available,false)
})

test('待核对安装保留真实状态；退出团队不算当前采用，缺失或错本人关系保留未知',()=>{
 const record={...installed(),state:'preparing' as const},active=load(40),removed=load(41,'unloaded'),foreign={...load(42),ownerId:'另一本人'},unknown=load(43)
 const uses=[active,removed,foreign,unknown].map(l=>({loadId:l.id,itemInstanceId:l.items[0]!.instanceId,installationId:record.id}))
 const result=marketSkillModuleIndex([],runtime([record],uses),[active,removed,foreign],'zh-CN')[0]!.skillInstallations![0]!
 assert.equal(result.fact.record.state,'preparing');assert.deepEqual(result.uses.map(use=>use.loadId),[active.id]);assert.equal(result.unresolvedUses,2)
})

test('安装与采用目录合并读取、返回复用；失败保留事实，权威空列表移除安装且不跨本人端口',async()=>{
 let calls=0,fail=false,items=[installed()],usages:SkillInstallUsage[]=[]
 const api={list:async()=>{calls++;if(fail)throw Error('离线');return {items,usages}}},store=skillInstallationDirectory(api)
 await Promise.all([store.refresh(),store.refresh(),skillInstallationDirectory(api).refresh()]);assert.equal(calls,1)
 assert.equal(store,skillInstallationDirectory(api));await store.refresh();assert.equal(calls,1)
 fail=true;await assert.rejects(store.refresh(true));assert.equal(store.getSnapshot().items?.length,1);assert.equal(marketSkillRuntimeFromDirectory(store.getSnapshot()).directoryLoaded,true)
 const other=skillInstallationDirectory({list:async()=>{throw Error('另一端口')}});await assert.rejects(other.refresh());assert.equal(other.getSnapshot().items,undefined);assert.equal(marketSkillRuntimeFromDirectory(other.getSnapshot()).directoryLoaded,false)
 fail=false;items=[];await store.refresh(true);assert.deepEqual(store.getSnapshot().items,[]);assert.equal(marketSkillRuntimeFromDirectory(store.getSnapshot()).state,'ready')
})

test('显式重新核对后，旧的在途安装及采用列表不能覆盖新结果',async()=>{
 let finish:(value:{items:SkillInstallationRecord[];usages:SkillInstallUsage[]})=>void=()=>{},calls=0
 const first=new Promise<{items:SkillInstallationRecord[];usages:SkillInstallUsage[]}>(resolve=>{finish=resolve}),fresh={items:[installed(2,uuid(21),'2.0.0')],usages:[{loadId:uuid(40),itemInstanceId:uuid(240),installationId:uuid(2)}]}
 const store=skillInstallationDirectory({list:()=>++calls===1?first:Promise.resolve(fresh)}),old=store.refresh()
 await Promise.resolve();await store.refresh(true,true);finish({items:[installed()],usages:[]});await old
 assert.equal(store.getSnapshot().items?.[0]?.id,uuid(2));assert.deepEqual(store.getSnapshot().usages,fresh.usages)
})

test('已验证的安装与卸载回执使共享目录失效，按需重新读取，不借观察器错误改写回执',async()=>{
 const saved=installed();let values:SkillInstallationRecord[]=[],reads=0
 const api=createSkillInstallApi(async(endpoint,payload)=>{
  if(endpoint==='skill-installations/list'){reads++;return {items:values,usages:[]}}
  if(endpoint==='skill-installations/install'){values=[saved];return {installation:saved,source:saved.source}}
  if(endpoint==='skill-installations/uninstall'){values=[];return {requestId:(payload as {requestId:string}).requestId,installationId:saved.id,nativeName:saved.native.name,bundleHash:saved.bundleHash,removedAt:saved.updatedAt}}
  throw Error(endpoint)
 }),store=skillInstallationDirectory(api)
 const stop=store.subscribe(()=>{});api.subscribeDirectory(()=>{throw Error('视图已关闭')})
 await store.refresh();assert.equal(reads,1)
 await api.install({requestId:uuid(90),source:{kind:'atomic',contentId:saved.source.contentId},expectedBundleHash:saved.bundleHash});await store.refresh(true)
 assert.equal(store.getSnapshot().items?.[0]?.id,saved.id);assert.equal(reads,2)
 stop();await api.uninstall({requestId:uuid(91),installationId:saved.id,expectedVersion:saved.version,expectedBundleHash:saved.bundleHash,confirm:true});assert.equal(reads,2,'没有打开的列表时只失效缓存')
 await store.refresh();assert.deepEqual(store.getSnapshot().items,[]);assert.equal(reads,3)
})
