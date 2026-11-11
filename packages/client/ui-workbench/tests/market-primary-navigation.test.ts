import assert from 'node:assert/strict'
import test from 'node:test'
import {mount,nodes,marketProps,appsDirectory,moduleDirectory} from './market-component-harness.ts'
import * as preview from '../src/client/market-preview.ts'
import * as presentation from '../src/client/market-home-presentation.ts'
import {marketDirectoryIndex} from '../src/client/market-directory-index.ts'

const section=function MarketCatalogSection(){return null}
const marketCatalogApi={list:async()=>({counts:{solution:2,dashboard:1,role:2,skill:3,connector:2,model:1}})}
const fixture=preview.sandboxMarket().items
const render=(category:string,query='')=>nodes(mount('MarketPage.tsx',{'./MarketCatalogSection.js':{MarketCatalogSection:section}}).render('TestCatalog',{...marketProps({category,query},fixture),marketCatalogApi}))
const directory=(tree:ReturnType<typeof render>)=>tree.find(node=>node.type===moduleDirectory)!
// 2026-10-14 用户选 B：应用入口改接 MarketAppsDirectory（统一列连接器应用与技能），不再经 MarketCatalogSection
const apps=(tree:ReturnType<typeof render>)=>tree.find(node=>node.type===appsDirectory)!

test('市场默认进入首位团队；全部模块和模型有可访问入口，应用保留连接管理',()=>{
 const tree=render('home'),nav=tree.find(node=>node.type==='nav'&&node.props['aria-label']==='market.category.aria')!
 const buttons=nodes(nav).filter(node=>node.type==='button')
 assert.equal(buttons[0]!.children.join(''),'AI teams');assert.equal(buttons[0]!.props['aria-current'],'page')
 assert.equal(buttons.length,15);assert.equal(nodes(nav).filter(node=>node.type==='option').length,15)
 assert.equal(directory(tree).props.type,'teams');assert.equal(directory(tree).props.catalogApi,marketCatalogApi)
 assert.equal(tree.some(node=>node.type===section),false,'首页不再挂载另一份官方目录')
 const appsTree=render('apps');assert.equal(apps(appsTree).props.catalogApi,marketCatalogApi)
 assert.equal(appsTree.find(node=>node.type===moduleDirectory)?.props.type,'apps')
 for(const key of ['openConnection','openContent','openPackage','onImportSkill','onManagePlugins'])assert.equal(typeof apps(appsTree).props[key],'function',key)
})

test('团队目录包含本人可见业务包，员工目录索引完整包内模块，官方区不重复补入这些模块',()=>{
 const employees=render('employees'),teams=render('teams'),teamProps=directory(teams).props
 assert.equal(employees.some(node=>node.type===section)||teams.some(node=>node.type===section),false)
 assert.equal(directory(employees).props.catalogApi,teamProps.catalogApi)
 assert.deepEqual(directory(employees).props.items,teamProps.items)
 const teamItems=marketDirectoryIndex(teamProps.items,[],'zh-CN').filter(row=>row.kind==='team').flatMap(row=>row.sources.map(source=>source.itemId))
 assert.ok(teamItems.includes('bundle-general'),'单员工业务方案仍是团队')
 assert.ok(teamItems.includes('bundle-security'))
 assert.deepEqual(teamProps.items,fixture)
 const direct=nodes(mount('MarketPage.tsx').render('TestCatalog',{...marketProps({category:'employees'},fixture),itemId:'bundle-general',marketCatalogApi}))
 assert.ok(direct.some(node=>node.props.item?.id==='bundle-general'),'固定来源详情仍可打开')
})

test('模块入口和恢复保持原类型，平台扩展与应用分开，旧别名有确定落点',()=>{
 for(const category of ['skill','knowledge','data-source','work-template','plan','object-type','business-view','business-action','dashboard','plugin']){
  assert.equal(presentation.marketEntryCategory(category as any),category)
  assert.equal(render(category).find(node=>node.type===moduleDirectory)?.props.type,category)
 }
 assert.equal(presentation.marketEntryCategory('industry'),'teams');assert.equal(presentation.marketEntryCategory('agent'),'employees');assert.equal(presentation.marketEntryCategory('resources'),'apps')
 const base=fixture.find(row=>row.kind==='resource')!
 assert.equal(presentation.marketPrimaryItem({...base,resourceKind:'plugin'},'apps'),false)
})

test('团队分类只看明确用途，目录组成计数不改变类别；看板独立展示',()=>{
 for(const bundle of fixture.filter(row=>row.kind==='bundle'&&row.manifest&&'resources'in row.manifest)){
  assert.equal(presentation.marketPrimaryItem(bundle,'teams'),true)
  assert.equal(presentation.marketPrimaryItem(bundle,'employees'),false)
 }
 for(const role of [0,1,3]){
  const entry={entry:{kind:'solution'},contents:{role}} as any
  assert.equal(presentation.marketPrimaryCatalogItem(entry,'teams'),true)
  assert.equal(presentation.marketPrimaryCatalogItem(entry,'employees'),false)
 }
 assert.equal(presentation.marketPrimaryCatalogItem({entry:{kind:'dashboard'}} as any,'teams'),false)
 assert.equal(render('dashboard').find(node=>node.type===moduleDirectory)?.props.type,'dashboard')
})

test('搜索保留当前类型；全部入口搜索全目录，应用连接搜索仍交给实际目录',()=>{
 for(const category of ['home','teams']){
  const props=directory(render(category,'报告')).props;assert.equal(props.type,'teams');assert.equal(props.query,'报告')
 }
 assert.equal(render('employees','报告').find(node=>node.type===moduleDirectory)?.props.query,'报告')
 const all=render('all','报告'),allDirectory=all.find(node=>node.type===moduleDirectory)!
 assert.equal(all.some(node=>node.type===section),false)
 assert.equal(allDirectory.props.type,'all');assert.equal(allDirectory.props.query,'报告')
 assert.deepEqual(allDirectory.props.items,fixture);assert.equal(allDirectory.props.catalogApi,marketCatalogApi)
 assert.equal(apps(render('apps','报告')).props.view.query,'报告')
})
