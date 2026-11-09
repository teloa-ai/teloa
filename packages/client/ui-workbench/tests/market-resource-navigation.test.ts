import assert from 'node:assert/strict'
import test from 'node:test'
import {readFileSync} from 'node:fs'
import {mount,nodes,marketProps,moduleDirectory,type MarketNode as Node} from './market-component-harness.ts'
import * as preview from '../src/client/market-preview.ts'
import * as resources from '../src/client/market-resource-index.ts'
import * as presentation from '../src/client/market-home-presentation.ts'
const t=(key:string)=>key
const catalogModule=mount('MarketResourceCatalog.tsx').exported
const item=(id:string):preview.MarketItem=>({id,kind:'skill',title:id,version:'1.0.0',scope:'general',visibility:'public',summary:'Example',requirements:[],output:'Report',author:'Author',license:'MIT',source:{kind:'builtin'},owner:'Teloa',compatibility:'',components:[]})

test('模块详情保留固定来源身份，返回保持类型和搜索，不重新创建目录数据',()=>{
 const items=[item('skill-a'),item('skill-b')],page=mount('MarketPage.tsx')
 let itemId:string|undefined,navigation:any
 const props=()=>({...marketProps({category:'skill',query:'skill-a'},items),itemId,open:(id?:string)=>{itemId=id},onNavigationChange:(value:any)=>{navigation=value}})
 let root=page.render('TestCatalog',props()),directory=nodes(root).find(node=>node.type===moduleDirectory)!
 assert.equal(directory.props.query,'skill-a');directory.props.open('skill-a')
 root=page.render('TestCatalog',props());assert.equal(root.props['data-mobile-layer'],'detail')
 nodes(root).find(node=>node.type?.name==='MarketDetail')!.props.back()
 root=page.render('TestCatalog',props());directory=nodes(root).find(node=>node.type===moduleDirectory)!
 assert.equal(itemId,undefined);assert.equal(directory.props.type,'skill');assert.equal(directory.props.query,'skill-a');assert.equal(navigation.mobileLayer,'list')
 assert.deepEqual(directory.props.items,items)
})

test('纯引用与身份冲突保留摘要，不能绕过冲突直开安装详情',()=>{
 const fixture=preview.sandboxMarket().items,report=fixture.find(row=>row.id==='skill-report')!,bundle=structuredClone(fixture.find(row=>row.id==='bundle-security')!)
 if(bundle.manifest?.format!=='teloa.business-package/v2')throw Error('fixture')
 bundle.manifest.resources.find(row=>row.source.kind==='public'&&row.source.id==='skill-report')!.kind='mcp'
 for(const items of [[bundle],[report,bundle]]){
  const entry=resources.marketResourceIndex(items).find(row=>row.id==='skill-report')!
  const opened:string[]=[],component=mount('MarketResourceCatalog.tsx')
  const props={items,kind:'resource',resourceKinds:['skill','mcp'],open:(id:string)=>opened.push(id)}
  let tree=component.render('MarketResourceCatalog',props)
  nodes(tree).find(node=>node.props['data-teloa-entry']===entry.key)!.props.onClick()
  tree=component.render('MarketResourceCatalog',props)
  assert.deepEqual(opened,[])
  assert.equal(tree.props['data-resource-layer'],'detail')
  assert.ok(nodes(tree).find(node=>node.props['data-teloa-pane']==='detail'))

 }
})

test('本机资源：两排行业 / 功能筛选在外，其余维度收进「更多筛选」；所选条件在外部可见且可一次清空',()=>{
 const component=mount('MarketResourceCatalog.tsx'),props={items:[item('skill-a')],kind:'skill',hideQuery:true,open:()=>{}}
 let tree=component.render('MarketResourceCatalog',props)
 const bar=nodes(tree).find(node=>node.props.tags&&node.props.filter)!
 assert.deepEqual(bar.props.filter,{industry:null,fn:null})
 const more=nodes(bar).find(node=>node.props.label==='market.catalog.official.moreFilters')!
 assert.ok(nodes(more).some(node=>node.type==='select'&&node.props['aria-label']==='market.catalog.ecosystem'))
 assert.ok(nodes(tree).some(node=>node.props.count===1),'结果行写「共 N 项」')
 nodes(tree).find(node=>node.type==='select'&&node.props['aria-label']==='market.catalog.ecosystem')!.props.onChange({target:{value:'Teloa'}})
 tree=component.render('MarketResourceCatalog',props)
 const summary=nodes(tree).find(node=>node.props.className==='filterSummary')!
 assert.ok(JSON.stringify(summary).includes('market.presentation.ecosystem.teloa'),'来源以白话词条显示')
 nodes(summary).find(node=>node.type==='button')!.props.onClick()
 tree=component.render('MarketResourceCatalog',props)
 assert.equal(nodes(tree).some(node=>node.props.className==='filterSummary'),false)
})


test('旧资源摘要链接恢复到模块目录，固定原对象深链仍恢复详情',()=>{
 const items=preview.sandboxMarket().items,entry=resources.marketResourceIndex(items).find(row=>row.kind==='skill'&&row.itemId)!
 const page=mount('MarketPage.tsx'),props=marketProps({category:'skill',query:entry.id,selectedId:entry.key,mobileLayer:'detail'},items)
 let root=page.render('TestCatalog',props)
 assert.equal(root.props['data-mobile-layer'],'list');assert.equal(nodes(root).find(node=>node.type===moduleDirectory)!.props.query,entry.id)
 props.itemId=entry.itemId;root=page.render('TestCatalog',props)
 assert.equal(root.props['data-mobile-layer'],'detail');assert.equal(nodes(root).find(node=>node.type?.name==='MarketDetail')!.props.item.id,entry.itemId)
})

test('工作模板使用统一模块目录；类型、搜索及来源回调贯通',()=>{
 const component=mount('MarketPage.tsx'),props=marketProps({category:'work-template'})
 let tree=component.render('TestCatalog',props),directory=nodes(tree).find(node=>node.type===moduleDirectory)!
 assert.equal(directory.props.type,'work-template');assert.equal(typeof directory.props.open,'function')
 directory.props.onQueryChange('审阅');tree=component.render('TestCatalog',props);directory=nodes(tree).find(node=>node.type===moduleDirectory)!
 assert.equal(directory.props.query,'审阅')
})

test('非方案目录移除冗余返回后，窄屏保留市场标题与已添加入口',()=>{
 const css=readFileSync(new URL('../src/client/MarketPage.module.css',import.meta.url),'utf8')
 assert.doesNotMatch(css,/\.homeLink/)
 assert.doesNotMatch(css,/\.page\[data-mobile-layer=list\] \.pageHeader>div:first-child[^}]*display:none/)
 assert.doesNotMatch(css,/\.page\[data-mobile-layer=list\] \.headerActions\{display:none/)
})

test('同事页顶部接官方 AI 同事区块（kind=role、带 openRole）；模型页只渲染官方模型区块（带去配置深链），不渲染本地资源目录',()=>{
 // 本机没有同事条目时不摆空的本机目录块（2026-09-28 版面修正）；有同事条目时照常显示
 const section=function MarketCatalogSection(){return null}
 const openRole=(_id:string)=>{},nativeModels=()=>{},marketCatalogApi={list:async()=>({counts:{solution:0,role:0,skill:0,connector:0,model:0}})}
 // 每个类别单独挂载：桩 React 的 useState 只在首渲染读 navigationState
 const render=(category:string)=>mount('MarketPage.tsx',{'./MarketResourceCatalog.js':catalogModule,'./MarketCatalogSection.js':{MarketCatalogSection:section}}).render('TestCatalog',{...marketProps({category},[item('skill-a')]),marketCatalogApi,openRole,nativeModels})
 const agent=nodes(render('agent'))
 const agentSection=agent.find(node=>node.type===moduleDirectory)!
 assert.equal(agentSection.props.type,'employees');assert.equal(agentSection.props.catalogApi,marketCatalogApi)
 // 与官方目录合成一个列表：本机同事作为 localRows 交给目录区块，不另挂本机目录
 assert.equal(agent.some(node=>node.type===catalogModule.MarketResourceCatalog),false)
 assert.equal(agent.some(node=>node.type===section),false)
 const role={...item('role-a'),kind:'role' as const}
 const withRole=nodes(mount('MarketPage.tsx',{'./MarketResourceCatalog.js':catalogModule,'./MarketCatalogSection.js':{MarketCatalogSection:section}}).render('TestCatalog',{...marketProps({category:'agent'},[role]),marketCatalogApi,openRole,nativeModels}))
 assert.equal(withRole.some(node=>node.type===catalogModule.MarketResourceCatalog),false)
 // 2026-10-14 来源收口：本人同事留在「已添加 → 我的资源」，不并进官方同事目录；原身份仍经深链打开
 assert.ok(withRole.find(node=>node.type===moduleDirectory)!.props.items.some((item:any)=>item.id==='role-a'))
 const direct=nodes(mount('MarketPage.tsx',{'./MarketResourceCatalog.js':catalogModule,'./MarketCatalogSection.js':{MarketCatalogSection:section}}).render('TestCatalog',{...marketProps({category:'agent'},[role]),itemId:'role-a',marketCatalogApi,openRole,nativeModels}))
 assert.ok(direct.some(node=>node.props.item?.id==='role-a'),'本人同事仍按原身份打开详情')
 const model=nodes(render('model'))
 const modelSection=model.find(node=>node.type===section)!
 assert.deepEqual(modelSection.props.kinds,['model']);assert.equal(modelSection.props.openModels,nativeModels)
 assert.equal(model.some(node=>node.type===catalogModule.MarketResourceCatalog),false)
 // counts 未就绪时导航不出现「模型」
 assert.equal(nodes(render('home')).some(node=>node.children.includes('Models')),true)
 assert.ok(nodes(render('home')).some(node=>node.children.includes('Employees')))
})

test('没有官方目录区块的旧资源页只补取一次计数；员工、团队与应用目录自行回传，主导航不重新出现高级模型分类',async()=>{
 const section=function MarketCatalogSection(){return null}
 // 旧 plugin 恢复为应用页，计数由官方目录回传；主导航仅保留员工、团队及应用入口。
 for(const category of ['knowledge','work-template','plugin']){
  const requests:unknown[]=[]
  const marketCatalogApi={list:async(request:unknown)=>{requests.push(request);return {counts:{solution:0,role:0,skill:0,connector:0,model:2}}}}
  const component=mount('MarketPage.tsx',{'./MarketResourceCatalog.js':catalogModule,'./MarketCatalogSection.js':{MarketCatalogSection:section}})
  const props={...marketProps({category},[item('skill-a')]),marketCatalogApi}
  assert.equal(nodes(component.render('TestCatalog',props)).some(node=>node.children.includes('Models')),true)
  component.effects.forEach(effect=>effect());await new Promise(resolve=>setImmediate(resolve))
  assert.deepEqual(requests,[{marketplace:'teloa',limit:1}],category+' 计数只读 Teloa 官方市场')
  assert.equal(nodes(component.render('TestCatalog',props)).some(node=>node.children.includes('Models')),true,category+' 主目录不再注入高级模型分类')
  // 计数已就绪后重渲染不再请求
  component.effects.forEach(effect=>effect());await new Promise(resolve=>setImmediate(resolve))
  assert.equal(requests.length,1,category)
 }
 for(const category of ['home','employees','teams','apps','industry','agent','model','skill','connector']){
  const requests:unknown[]=[]
  const marketCatalogApi={list:async(request:unknown)=>{requests.push(request);return {counts:{solution:0,role:0,skill:0,connector:0,model:2}}}}
  const component=mount('MarketPage.tsx',{'./MarketResourceCatalog.js':catalogModule,'./MarketCatalogSection.js':{MarketCatalogSection:section}})
  component.render('TestCatalog',{...marketProps({category},[item('skill-a')]),marketCatalogApi})
  component.effects.forEach(effect=>effect());await new Promise(resolve=>setImmediate(resolve))
  assert.deepEqual(requests,[],category)
 }
})
