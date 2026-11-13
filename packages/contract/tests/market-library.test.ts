import test from 'node:test'
import assert from 'node:assert/strict'
import {randomUUID} from 'node:crypto'
import {marketLibraryInstallLimits,readMarketLibraryInstall,readMarketLibraryInstallRequest,readMarketLibraryList,readMarketLibraryInspection,readMarketLibraryReceipt,readMarketLibraryInstallReceipt,readMarketLibraryPage,type MarketLibraryEntry} from '../src/market-library.ts'
import {readMarketKnowledgePreparation,readMarketKnowledgePreparationReceipt,readMarketTeamResourcePreview} from '../src/market-library.ts'
const target={contentId:randomUUID(),contentHash:'a'.repeat(64)}
const entry:MarketLibraryEntry={id:randomUUID(),resourceKey:'b'.repeat(64),identity:{namespace:'example',name:'method'},kind:'skill',version:'1.0.0',artifactHash:'c'.repeat(64),title:'方法',source:{...target,resourceId:'method'},installedAt:'2026-11-08T12:00:00.000Z'}
test('单项批量安装只固定内容与模块，规范化顺序，不接受团队、凭据或权限字段',()=>{
 const request={...target,requestId:randomUUID(),resourceIds:['z','a']}
 assert.deepEqual(readMarketLibraryInstall(request).resourceIds,['a','z'])
 for(const patch of [{resourceIds:[]},{resourceIds:['a','a']},{resourceIds:['../a']},{resourceIds:Array.from({length:501},(_,i)=>'r'+i)},{ownerId:'other'},{scope:'soc'},{roleId:randomUUID()},{grant:true},{credential:'key'},{contentHash:'bad'}])assert.throws(()=>readMarketLibraryInstall({...request,...patch}),{code:'teloa/invalid-input'})
 for(const input of [{limit:101},{query:'a'.repeat(201)},{kind:'unknown'},{cursor:'bad'},{ownerId:'other'}])assert.throws(()=>readMarketLibraryList(input),{code:'teloa/invalid-input'})
})
test('跨来源批量安装固定每份来源，限制总数并拒绝重复工件和嵌套授权字段',()=>{
 const one={...target,resourceIds:['z','a']},two={contentId:randomUUID(),contentHash:'d'.repeat(64),resourceIds:['a']}
 const request={requestId:randomUUID(),targets:[one,two]}
 assert.deepEqual(readMarketLibraryInstallRequest(request),readMarketLibraryInstallRequest({...request,targets:[two,{...one,resourceIds:['a','z']}]}))
 const oversized={...one,resourceIds:Array.from({length:marketLibraryInstallLimits.resources},(_,i)=>'r'+i)}
 for(const targets of [[one,{...one,contentId:one.contentId.toUpperCase()}],[one,{...two,scope:'soc'}],[oversized,two],[]]){
  assert.throws(()=>readMarketLibraryInstallRequest({...request,targets}),{code:'teloa/invalid-input'})
 }
 const first={...target,resources:[{localId:'a',entry}]},second={contentId:two.contentId,contentHash:two.contentHash,resources:[{localId:'a',entry}]}
 const receipt={requestId:request.requestId,targets:[first,second],createdAt:entry.installedAt}
 assert.deepEqual(readMarketLibraryInstallReceipt(receipt),receipt)
 assert.throws(()=>readMarketLibraryInstallReceipt({...receipt,targets:[first,first]}),{code:'teloa/invalid-input'})
})
test('未知或缺失状态不能被当成未安装，已安装必须对应同一资源与版本',()=>{
 const item={localId:'alias',resourceKey:entry.resourceKey,identity:entry.identity,kind:entry.kind,version:entry.version,artifactHash:entry.artifactHash,title:entry.title,installed:null}
 assert.equal(readMarketLibraryInspection({...target,items:[item]}).items[0]!.installed,null)
 for(const installed of [undefined,false,{}, {...entry,version:'2.0.0'},{...entry,identity:{namespace:'different',name:'method'}}])assert.throws(()=>readMarketLibraryInspection({...target,items:[{...item,installed}]}),{code:'teloa/invalid-input'})
 assert.throws(()=>readMarketLibraryInspection({...target,items:[item,item]}),{code:'teloa/invalid-input'})
})
test('固定回执与分页拒绝重复模块、重复安装和缺少总数，不以空列表掩盖读取失败',()=>{
 const receipt={...target,requestId:randomUUID(),resources:[{localId:'alias',entry}],createdAt:entry.installedAt}
 assert.deepEqual(readMarketLibraryReceipt(receipt),receipt)
 assert.throws(()=>readMarketLibraryReceipt({...receipt,resources:[...receipt.resources,...receipt.resources]}),{code:'teloa/invalid-input'})
 assert.throws(()=>readMarketLibraryPage({items:[],nextCursor:null}),{code:'teloa/invalid-input'})
 assert.throws(()=>readMarketLibraryPage({items:[entry,entry],total:2,nextCursor:null}),{code:'teloa/invalid-input'})
 assert.deepEqual(readMarketLibraryPage({items:[entry],total:1,nextCursor:null}),{items:[entry],total:1,nextCursor:null})
})
test('加入知识的请求只接受固定安装和一个目标业务，回执不能复用资源身份',()=>{
 const command={requestId:randomUUID(),scope:'soc',entryIds:[randomUUID(),randomUUID()]}
 assert.deepEqual(readMarketKnowledgePreparation(command).entryIds,[...command.entryIds].sort())
 for(const input of [{scope:'general'},{entryIds:[command.entryIds[0],command.entryIds[0]!.toUpperCase()]},{entryIds:[]},{roleId:randomUUID()},{text:'任意正文'}]){
  assert.throws(()=>readMarketKnowledgePreparation({...command,...input}),{code:'teloa/invalid-input'})
 }
 const resourceId=randomUUID(),items=command.entryIds.map(entryId=>({entryId,resourceId}))
 assert.throws(()=>readMarketKnowledgePreparationReceipt({requestId:command.requestId,scope:command.scope,items}),{code:'teloa/invalid-input'})
})
test('数据源切换预览固定目标范围、候选连接和引用规则',()=>{
 const dataSourceChange={previous:{sourceId:'ledger-a',scopes:['soc']},candidate:{sourceId:'ledger-b',scopes:['soc']},
  synchronizations:[{id:'ledger-sync',title:'账目采集'}]}
 const item={entryId:entry.id,title:'账目数据源',version:'2.0.0',currentVersion:'1.0.0',dependencies:[],plansToPause:0,connectionsToPrepare:1,dataSourceChange}
 const preview={scope:'soc',previewHash:'a'.repeat(64),items:[item]}
 assert.deepEqual(readMarketTeamResourcePreview(preview),preview)
 for(const change of [
  {...dataSourceChange,previous:{...dataSourceChange.previous,credential:'secret'}},
  {...dataSourceChange,candidate:{...dataSourceChange.candidate,scopes:['ops']}},
  {...dataSourceChange,synchronizations:[...dataSourceChange.synchronizations,...dataSourceChange.synchronizations]},
 ])assert.throws(()=>readMarketTeamResourcePreview({...preview,items:[{...item,dataSourceChange:change}]}),{code:'teloa/invalid-input'})
 assert.throws(()=>readMarketTeamResourcePreview({...preview,items:[{...item,connectionsToPrepare:0}]}),{code:'teloa/invalid-input'})
})
