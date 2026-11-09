import test from 'node:test'
import assert from 'node:assert/strict'
import {randomUUID} from 'node:crypto'
import {marketModuleIndex,marketModuleType,marketNavigation,marketModuleKinds} from '../src/client/market-module-index.ts'
import {marketPrimaryItem,marketPrimaryCatalogItem,marketEntryCategory} from '../src/client/market-home-presentation.ts'
import {validateIndustryManifest} from '../src/client/industry-manifest.ts'
import {currentSolutionCatalog,solutionManaged} from '../src/client/market-solution-presentation.ts'
import {sandboxMarket,type MarketItem} from '../src/client/market-preview.ts'
import {validateManifest} from '../../../backend/src/market/content-store.ts'
import type {MarketLibraryEntry} from '@teloa/contract'
import {catalogEntry} from './market-catalog-fixture.ts'

const base=sandboxMarket().items.find(row=>row.kind==='bundle')!
const identity={namespace:'example.soc',name:'method'}
const manifest=(purpose?:'team'|'employee'|'application'|'skill')=>validateIndustryManifest({format:'teloa.business-package/v5',id:'team',identity:{namespace:'example',name:'team'},title:'团队',version:'1.0.0',domain:'soc',description:'共享资料',resources:[{id:'method',identity,kind:'skill',title:'调查方法',version:'1.0.0',required:true,source:{kind:'local',path:'SKILL.md'}}],relations:[],entrypoints:[],...(purpose?{purpose}:{})})
const item=(overrides:Partial<MarketItem>={}):MarketItem=>{const contentId=randomUUID();return {...base,id:'stored-'+contentId,manifest:manifest(),hash:'a'.repeat(64),contentStorage:{contentId,createdAt:'2026-11-08T12:00:00.000Z',loaded:false,resourceIds:['method']},...overrides}}

test('旧独立目录按固定模块关联和导入内容去重，多用途不重复；同名未关联来源独立保留',()=>{
 const contentId=randomUUID(),source={entryId:catalogEntry().id,version:'1.0.0',treeHash:'c'.repeat(64),contentHash:'a'.repeat(64),contentId:null,resourceId:'internal-comms',title:'独立方法'}
 const module={key:'b'.repeat(64),id:'shared',kind:'skill',title:'包内方法',version:'1.0.0',required:true,available:true,source,via:{entryId:'example.team',version:'1.0.0',resourceId:'shared',title:'团队'}} as const
 const legacy={entry:catalogEntry(),artifact:{treeHash:'c'.repeat(64),files:[]},addedContentId:contentId,addedRoleId:null,secretGroup:null,moduleKey:module.key} as any
 const local=item({kind:'skill',resourceKind:'skill',version:'1.0.0',contentStorage:{contentId,createdAt:'2026-11-08T12:00:00.000Z',loaded:false,resourceIds:['internal-comms']}})
 delete local.manifest;delete local.atomicSkill
 const rows=marketModuleIndex([local],[],'zh-CN',[module,{...module,key:'d'.repeat(64),id:'again',via:{...module.via,resourceId:'again'}}],[legacy,{...legacy,moduleKey:undefined,addedContentId:null,entry:{...legacy.entry,id:'another.same-title'}}])
 assert.equal(rows.length,2);assert.equal(rows.reduce((sum,row)=>sum+row.sources.length,0),3)
 const merged=rows.find(row=>row.sources.some(source=>source.target?.contentId===contentId))!
 assert.equal(merged.sources.filter(source=>source.catalogEntry).length,1);assert.equal(merged.sources[0]?.via?.length,2)
 assert.equal(merged.conflict,false);assert.equal(merged.sources.some(source=>source.installed),false,'取得内容不代表安装')
 assert.ok(merged.taxonomy.functions.includes('communication'))
 const stale=marketModuleIndex([local],[],'zh-CN',[module],[{...legacy,artifact:{...legacy.artifact,treeHash:'e'.repeat(64)}}])
 assert.equal(stale.length,2,'另一工件的导入记录不能借来合并本地内容')
})

test('分发用途前后端一致；旧格式拒绝新增声明，单员工/零员工团队不按组成改分类',()=>{
 for(const purpose of ['team','employee','application','skill'] as const){
  const definition=manifest(purpose);assert.deepEqual(validateManifest(definition),definition)
  const packaged=item({manifest:definition})
  for(const view of ['teams','employees','apps'] as const)assert.equal(marketPrimaryItem(packaged,view),purpose===({teams:'team',employees:'employee',apps:'application'}[view]))
 }
 for(const purpose of ['other',null,7])for(const read of [validateManifest,validateIndustryManifest])assert.throws(()=>read({...manifest(),purpose}))
 for(const read of [validateManifest,validateIndustryManifest])assert.throws(()=>read({...manifest(),format:'teloa.business-package/v4',purpose:'application'}))
 for(const count of [0,1,3])assert.equal(marketPrimaryCatalogItem({entry:{kind:'solution'},contents:{role:count}} as any,'teams'),true)
 assert.equal(marketPrimaryItem(item(),'teams'),true)
})

test('业务模块导航首位默认团队，全部类型可返回原页；操作不成为顶层分类',()=>{
 assert.deepEqual(marketNavigation,['teams','employees','apps','skill','knowledge','data-source','work-template','plan','object-type','business-view','business-action','dashboard','plugin','model','all'])
 assert.equal(marketEntryCategory('home'),'teams')
 for(const kind of Object.keys(marketModuleKinds))assert.equal(marketModuleType(kind as any),kind)
 assert.equal(marketModuleType('teams'),undefined)
 assert.equal(marketNavigation.some(kind=>(kind as string)==='mcp'||(kind as string)==='execution-tool'),false)
})

test('包内与独立资源汇总身份、版本和来源；安装事实不能变成采用或扩大信任',()=>{
 const first=item(),second=item({manifest:{...manifest(),id:'other',resources:[{...manifest().resources[0]!,version:'2.0.0'}]}})
 const standalone=item({kind:'skill',resourceKind:'skill',version:'1.0.0',contentStorage:{contentId:randomUUID(),createdAt:'2026-11-08T12:00:00.000Z',loaded:false,identity,resourceIds:['method']}})
 delete standalone.manifest
 const entry:MarketLibraryEntry={id:randomUUID(),resourceKey:'b'.repeat(64),identity,kind:'skill',version:'1.0.0',artifactHash:'c'.repeat(64),title:'调查方法',source:{contentId:first.contentStorage!.contentId,contentHash:first.hash!,resourceId:'method'},installedAt:'2026-11-08T12:00:00.000Z'}
 const rows=marketModuleIndex([first,second,standalone],[entry],'zh-CN')
 assert.equal(rows.length,1);assert.equal(rows[0]!.sources.length,3)
 assert.deepEqual(rows[0]!.sources.map(source=>[source.version,!!source.installed]),[['1.0.0',true],['2.0.0',false],['1.0.0',true]])
 assert.equal(rows[0]!.sources[0]!.target?.contentId,first.contentStorage!.contentId)
 assert.equal(rows[0]!.sources[2]!.target?.contentId,standalone.contentStorage!.contentId)
 assert.equal('trust' in rows[0]!,false)
})

test('旧包同名资源不合并，缺失可选文件不能安装；命名空间不同的同名团队均保留',()=>{
 const legacy=structuredClone(manifest());delete legacy.identity;legacy.format='teloa.business-package/v4';delete legacy.resources[0]!.identity
 const first=item({manifest:legacy}),second=item({manifest:legacy})
 const rows=marketModuleIndex([first,second],[],'zh-CN');assert.equal(rows.length,2)
 const missing=item({contentStorage:{...first.contentStorage!,resourceIds:[]}})
 assert.equal(marketModuleIndex([missing],[],'zh-CN')[0]!.sources[0]!.available,false)
 const namespaced=item({manifest:{...manifest(),identity:{namespace:'another',name:'team'},version:'2.0.0'}})
 assert.equal(currentSolutionCatalog([item(),namespaced]).length,2)
 assert.equal(solutionManaged(namespaced,[{status:'active',templateId:'team',templateVersion:'2.0.0',contentId:first.contentStorage!.contentId,contentHash:first.hash!}]),false)
})
