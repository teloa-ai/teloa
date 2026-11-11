import test from 'node:test'
import assert from 'node:assert/strict'
import {randomUUID} from 'node:crypto'
import {readMarketCatalogEntry,type MarketLibraryEntry} from '@teloa/contract'
import {marketDirectoryIndex,marketDirectoryType} from '../src/client/market-directory-index.ts'
import {marketModuleKinds} from '../src/client/market-module-index.ts'
import {sandboxMarket,type MarketItem} from '../src/client/market-preview.ts'
import {validateIndustryManifest} from '../src/client/industry-manifest.ts'
import type {IndustryLoadRecord} from '../src/client/industry-load-api.ts'
import type {MarketCatalogItem} from '../src/client/market-catalog-api.ts'
import {solutionEntry} from './market-catalog-fixture.ts'

const base=sandboxMarket().items.find(item=>item.kind==='bundle')!,stamp='2026-11-10T00:00:00.000Z',hash='a'.repeat(64),identity={namespace:'example.teams',name:'research'}
const kinds=[...Object.values(marketModuleKinds).flat(),'execution-tool']
const manifest=()=>validateIndustryManifest({format:'teloa.business-package/v5',id:'research',identity,purpose:'team',title:'研究团队',version:'1.0.0',domain:'general',description:'跨类型资料',resources:kinds.map((kind,index)=>({id:'resource-'+index,identity:{namespace:'example.resources',name:'resource-'+index},kind,title:kind+' 定义',version:'1.0.0',required:false,source:{kind:'local',path:'resources/'+index+'.json'}})),relations:[],entrypoints:[]})
const local=(overrides:Partial<MarketItem>={}):MarketItem=>{const contentId=randomUUID();return {...base,id:'stored-'+contentId,title:'研究团队',version:'1.0.0',manifest:manifest(),hash,contentStorage:{contentId,createdAt:stamp,loaded:false,resourceIds:manifest().resources.map(row=>row.id)},...overrides}}
const remote=(extra:Partial<MarketCatalogItem>={}):MarketCatalogItem=>({entry:readMarketCatalogEntry({...solutionEntry(),id:'example.research',solution:{...solutionEntry().solution,packageId:'research',title:{'zh-CN':'研究团队',en:'Research team'}}}),artifact:{treeHash:'b'.repeat(64),files:[]},addedContentId:null,addedRoleId:null,secretGroup:null,packageSummary:{identity,contentHash:hash},...extra})
const load=(item:MarketItem,overrides:Partial<IndustryLoadRecord>={}):IndustryLoadRecord=>({id:randomUUID(),ownerId:'self',contentId:item.contentStorage!.contentId,contentHash:hash,templateId:'research',templateTitle:'研究团队',templateVersion:item.version,domain:'general',scope:'research',description:'',targetVersion:1,space:{id:randomUUID(),name:'现有研究团队',version:1,scope:'research'},items:[],relations:[],entrypoints:[],createdAt:stamp,mappingHash:'c'.repeat(64),status:'active',...overrides})

test('全部目录覆盖每类包模块，团队排首位；目录和本地同一固定包、重复用途只占一个资源',()=>{
 const item=local(),entry=remote({addedContentId:item.contentStorage!.contentId}),rows=marketDirectoryIndex([item],[],'zh-CN',[],[entry])
 assert.equal(rows.length,kinds.length,'团队 + 全部独立模块，不另列执行工具')
 assert.equal(rows[0]?.kind,'team');assert.equal(rows[0]?.sources.length,2)
 assert.deepEqual([...new Set(rows.slice(1).map(row=>marketDirectoryType(row.kind)))],Object.keys(marketModuleKinds))
 assert.ok(rows.every(row=>row.kind!=='execution-tool'));assert.ok(rows.every(row=>row.sources.every(source=>!source.installed&&!source.adoptions?.length)))
 assert.equal(rows[0]?.conflict,false)
 const employee=local({manifest:{...manifest(),purpose:'employee',identity:{namespace:'example.employees',name:'research'}}})
 const apps=local({manifest:{...manifest(),purpose:'application',identity:{namespace:'example.apps',name:'research'}}})
 assert.equal(marketDirectoryIndex([employee,apps],[],'zh-CN').some(row=>row.kind==='team'),false,'配套包不能变成团队')
 assert.equal(marketDirectoryIndex([],[],'zh-CN',[],[remote({packageSummary:{identity,contentHash:hash,purpose:'skill'}})]).some(row=>row.kind==='team'),false,'远程包的明确用途参与同一分类')
})

test('团队按稳定身份汇总版本和来源，同名不同身份独立，来源摘要不冒充发行工件摘要',()=>{
 const first=local(),second=local({version:'2.0.0',hash:'d'.repeat(64),manifest:{...manifest(),version:'2.0.0'}}),sameName=local({manifest:{...manifest(),identity:{namespace:'other.teams',name:'research'}}})
 const teams=marketDirectoryIndex([first,second,sameName],[],'zh-CN',[],[remote()]).filter(row=>row.kind==='team')
 assert.equal(teams.length,2)
 const shared=teams.find(row=>row.identity?.namespace==='example.teams')!
 assert.deepEqual([...new Set(shared.sources.map(row=>row.version))],['1.0.0','2.0.0']);assert.equal(shared.sources.length,3);assert.equal(shared.conflict,false)
 const variants=marketDirectoryIndex([first],[],'zh-CN',[],[remote({packageSummary:{identity,contentHash:'e'.repeat(64)}})])[0]!
 assert.equal(variants.conflict,false);assert.deepEqual(variants.sources.map(source=>source.contentHash),[hash,'e'.repeat(64)])
 const another=local({manifest:{...manifest(),identity:{namespace:'another',name:'team'},resources:[{...manifest().resources[0]!,identity}]}})
 const crossed=marketDirectoryIndex([first,another],[],'zh-CN').filter(row=>row.identity?.namespace===identity.namespace&&row.identity.name===identity.name)
 assert.equal(crossed.length,1);assert.equal(crossed[0]?.conflict,true,'包与模块的同一身份类型冲突明确阻止安装')
})

test('旧包只按确切导入回执合并，不根据名称、包内编号或另一个版本推断来源',()=>{
 const definition=manifest();delete definition.identity;definition.format='teloa.business-package/v4';delete definition.purpose
 const first=local({manifest:definition}),other=local({manifest:definition}),entry=remote({addedContentId:first.contentStorage!.contentId});delete entry.packageSummary
 assert.equal(marketDirectoryIndex([first,other],[],'zh-CN',[],[entry]).filter(row=>row.kind==='team').length,2)
 const stale={...entry,entry:{...entry.entry,version:'2.0.0'}}
 assert.equal(marketDirectoryIndex([first,other],[],'zh-CN',[],[stale]).filter(row=>row.kind==='team').length,3)
})

test('团队采用只来自确切活动加载，保留多个使用方和下架来源；不把内部资源标为安装',()=>{
 const item=local(),one=load(item),two=load(item),retired=load(item,{status:'unloaded'}),notImported=local(),unlisted=load(notImported,{templateTitle:'已下架的原团队'})
 const rows=marketDirectoryIndex([item],[],'zh-CN',[],[remote({addedContentId:item.contentStorage!.contentId})],[one,two,retired,unlisted])
 assert.equal(rows.filter(row=>row.kind==='team').length,2)
 assert.deepEqual([...new Set(rows.flatMap(row=>row.sources.flatMap(source=>source.adoptions?.map(use=>use.id)??[])))].sort(),[one.id,two.id,unlisted.id].sort())
 assert.equal(rows.filter(row=>row.kind!=='team').some(row=>row.sources.some(source=>source.installed||source.adoptions?.length)),false)
 const archived=rows.find(row=>row.title==='已下架的原团队')
 assert.equal(archived?.sources[0]?.available,false);assert.equal(archived?.installedOnly,true)
 const installed:MarketLibraryEntry={id:randomUUID(),resourceKey:'f'.repeat(64),kind:'execution-tool',version:'1.0.0',artifactHash:hash,title:'旧操作',source:{contentId:randomUUID(),contentHash:hash,resourceId:'old-operation'},installedAt:stamp}
 assert.equal(marketDirectoryIndex([],[installed],'zh-CN').length,0,'旧操作安装不成为顶层应用卡')
})
