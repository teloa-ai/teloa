import assert from 'node:assert/strict'
import test from 'node:test'
import {readFileSync} from 'node:fs'
import {mount,nodes,marketProps,appsDirectory,moduleDirectory} from './market-component-harness.ts'
import * as preview from '../src/client/market-preview.ts'
import {marketDirectoryIndex} from '../src/client/market-directory-index.ts'

// 市场页版面修正（2026-09-28 用户「页面布局有问题」）：顶部类型页签决定官方目录只列哪一类，
// 本机列表与官方目录同一套条目卡；本机列表为空时不再摆一块空的「筛选目录 / 没有匹配资源」。
// 2026-10-14 用户选 B：Apps 页改由 MarketAppsDirectory 统一列连接器应用与技能，不再经 MarketCatalogSection；
// 原 connector 技术分类仍用官方目录只列连接器。
const catalogModule=mount('MarketResourceCatalog.tsx').exported
const section=function MarketCatalogSection(){return null}
const counts={solution:3,role:2,skill:5,connector:4,model:2}
const marketCatalogApi={list:async()=>({counts})}
const item=(id:string,kind:preview.MarketItem['kind'],patch:Partial<preview.MarketItem>={}):preview.MarketItem=>({id,kind,title:id,version:'1.0.0',scope:'general',visibility:'public',summary:'Example',requirements:[],output:'Report',author:'Author',license:'MIT',source:{kind:'builtin'},owner:'Teloa',compatibility:'',components:[],...patch})
const render=(category:string,items:readonly preview.MarketItem[]=[])=>nodes(mount('MarketPage.tsx',{'./MarketResourceCatalog.js':catalogModule,'./MarketCatalogSection.js':{MarketCatalogSection:section}}).render('TestCatalog',{...marketProps({category},items),marketCatalogApi}))

test('模块页共用目录并限定类型，模型仍走独立官方目录',()=>{
 const expected:Record<string,string[]|null>={home:null,employees:null,teams:null,apps:null,industry:null,agent:null,skill:null,connector:null,model:['model'],knowledge:null,'work-template':null,plugin:null,intents:null}
 for(const [category,kinds] of Object.entries(expected)){
  const tree=render(category),sections=tree.filter(node=>node.type===section)
  // 841731c：旧扩展（plugin）分类归一到统一应用目录，与 Apps 页是同一入口。
  assert.equal(tree.filter(node=>node.type===appsDirectory).length,category==='apps'||category==='connector'?1:0,category+' 统一应用目录只在 Apps 页（含旧连接分类）出现')
  if(kinds===null){assert.equal(sections.length,0,category);continue}
  assert.equal(sections.length,1,category)
  assert.deepEqual(sections[0]!.props.kinds,kinds,category)
 }
 // Apps 页把同一官方目录 API 交给统一目录自行读取连接器与技能（不再由页面限定 kinds），本机安装与连接 API 原样透传
 const apps=render('apps').find(node=>node.type===appsDirectory)!.props
 assert.equal(apps.catalogApi,marketCatalogApi)
 assert.equal('kinds' in apps,false)
 assert.equal(typeof apps.installationApi.pending,'function','本机技能安装 API 原样交给统一目录读取已安装技能')
 assert.equal(apps.connectionApi,undefined,'没有受管连接 API 时不伪造连接状态来源')
})

// 2026-10-14 来源收口（unify curated Teloa market）：官方推荐只读 Teloa 目录，本人导入与历史内容留在「已添加」及原深链，不再并进官方列表。
const openDirect=(category:string,items:readonly preview.MarketItem[],itemId:string)=>nodes(mount('MarketPage.tsx',{'./MarketResourceCatalog.js':catalogModule,'./MarketCatalogSection.js':{MarketCatalogSection:section}}).render('TestCatalog',{...marketProps({category},items),itemId,marketCatalogApi}))

test('包内与旧独立目录共用模块列表，固定来源详情继续可达',()=>{
 const local=(tree:ReturnType<typeof render>)=>tree.some(node=>node.type===catalogModule.MarketResourceCatalog)
 const skill=render('skill',[item('skill-a','skill')])
 assert.equal(local(skill),false)
 assert.equal(skill.some(node=>node.type===section),false,'不再挂第二个独立目录')
 assert.equal(skill.find(node=>node.type===moduleDirectory)?.props.catalogApi,marketCatalogApi)
 assert.equal(skill.find(node=>node.type===moduleDirectory)?.props.items[0].id,'skill-a')
 assert.ok(render('connector').some(node=>node.type===appsDirectory))
 assert.equal(render('knowledge').find(node=>node.type===moduleDirectory)?.props.type,'knowledge')
 assert.ok(openDirect('skill',[item('skill-a','skill')],'skill-a').some(node=>node.props.item?.id==='skill-a'),'本人技能仍按原身份打开详情')
})

test('团队页不凭空补示例；本地方案带来源标识进入目录，原来源继续可达',()=>{
 const empty=render('industry')
 const rows=marketDirectoryIndex(empty.find(node=>node.type===moduleDirectory)!.props.items,[],'en')
 assert.deepEqual(rows,[])
 const texts=empty.flatMap(node=>node.children.filter((child:unknown)=>typeof child==='string'))
 assert.equal(texts.includes('market.solution.builtinTitle'),false,'不再另起「推荐行业方案」标题')
 assert.equal(empty.some(node=>node.props?.tag==='market.solution.builtinTag'||node.children.includes('market.solution.builtinTag')),false,'不再补回已退出的内置示例')
 const own={...preview.builtinSolutionCatalog()[0]!,id:'my-solution'}
 const mine=marketDirectoryIndex(render('industry',[own]).find(node=>node.type===moduleDirectory)!.props.items,[],'en').filter(row=>row.kind==='team')
 assert.equal(mine.length,1);assert.equal(mine[0]!.sources[0]?.itemId,'my-solution')
 assert.ok(openDirect('industry',[own],'my-solution').some(node=>node.props.item?.id==='my-solution'),'本人方案仍按原身份打开详情')
})

test('市场首屏不再堆常驻来源说明，来源与授权保留在详情核验',()=>{
 const note=(tree:ReturnType<typeof render>)=>tree.some(node=>node.props?.role==='note'&&node.children.includes('market.catalog.notice'))
 for(const category of ['home','employees','teams','skill','connector','knowledge'])assert.equal(note(render(category)),false,category)
 assert.equal(note(render('intents')),false)
})

test('本机示例说明只在当前页签确有本机示例条目时出现，文案不再含「目录结构」「实际状态」这类空话',()=>{
 const fixed=item('skill-fixed','skill',{summary:'本机固定内容，仅用于展示结构，不表示外部连接已就绪。关联日志与资产。'})
 const notice=(tree:ReturnType<typeof render>)=>tree.some(node=>node.props?.role==='note'&&node.children.includes('market.catalog.localFixedBoundary'))
 assert.equal(notice(render('skill',[fixed])),true)
 assert.equal(notice(render('home',[fixed])),false)
 assert.equal(notice(render('connector',[fixed])),false)
 const zh=readFileSync(new URL('../src/client/i18n/locales/market-industry.ts',import.meta.url),'utf8').split('\n').find(line=>line.includes('"market.catalog.localFixedBoundary"'))!
 assert.doesNotMatch(zh,/目录结构|实际状态为准/)
})

test('统一列表：条目是单列条目卡（形象 + 标题 + 两行摘要 + 记号 + 箭头），添加按钮只在详情里且为实心主按钮',()=>{
 const source=readFileSync(new URL('../src/client/MarketUnifiedList.tsx',import.meta.url),'utf8')
 const cssText=readFileSync(new URL('../src/client/MarketCatalogSection.module.css',import.meta.url),'utf8')
 assert.match(source,/export function MarketListRows\(/)
 assert.match(source,/<ItemArt /);assert.match(source,/<StateMark /)
 // 1.0：实心主按钮用墨黑主色，不再是品牌红底或红色描边
 assert.match(cssText,/\.primary\{[^}]*background:var\(--teloa-primary\)[^}]*color:var\(--teloa-on-primary\)/)
 assert.doesNotMatch(cssText,/\.primary\{[^}]*color:var\(--teloa-accent\)!important/)
})

test('两排筛选各有行标签（行业 / 功能），「全部」不再重复总数；官方、本机资源、任务模板共用这一个筛选组件',()=>{
 const source=readFileSync(new URL('../src/client/MarketUnifiedList.tsx',import.meta.url),'utf8')
 for(const file of ['MarketCatalogSection.tsx','MarketResourceCatalog.tsx','MarketModuleDirectory.tsx','MarketPage.tsx'])assert.match(readFileSync(new URL('../src/client/'+file,import.meta.url),'utf8'),/<MarketFilterBar /,file)
 assert.match(source,/market\.catalog\.official\.taxonomyIndustryLabel/)
 assert.match(source,/market\.catalog\.official\.taxonomyFunctionLabel/)
 assert.doesNotMatch(source,/taxonomyAll'\)\}<span>/)
})

test('「先问问」临时带进来的官方方案（来源为 Teloa 官方目录）不当作本机方案列出，官方那一行照旧只出现一次',()=>{
 const official={...preview.builtinSolutionCatalog()[0]!,id:'catalog:teloa.soc@1.0.2',source:{kind:'catalog',entryId:'teloa.soc',version:'1.0.2'}} as preview.MarketItem
 const rows=marketDirectoryIndex(render('industry',[official]).find(node=>node.type===moduleDirectory)!.props.items,[],'en')
 assert.equal(rows.some(row=>row.kind==='team'&&row.sources.some(source=>source.itemId===official.id)),false)
})
