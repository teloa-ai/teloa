import test from 'node:test'
import assert from 'node:assert/strict'
import {readFile} from 'node:fs/promises'
import {OfficialCatalogService} from '@teloa/backend'
import {createMarketCatalogHandler} from '../src/market-catalog.ts'
import {encodeReceipt} from '../src/market-content.ts'
import {officialCatalogIndex} from '../../backend/src/market/official-catalog-snapshot.ts'

const fixedIndex=officialCatalogIndex as {catalogVersion:string;entries:{id:string;kind:string;delivery:string}[]}
// 无 marketplace 参数的旧调用只读托管与内置快照；上游应用方法由明确的 Teloa 目录调用合并。
const fixedEntries=fixedIndex.entries.filter(entry=>entry.delivery!=='upstream')
const expectedCount=(kind:string)=>fixedEntries.filter(entry=>entry.kind===kind).length

const content={id:'22222222-2222-4222-8222-222222222222',ownerId:'local:owner',kind:'atomic-skill',files:[{path:'internal-comms/SKILL.md',hash:'a'.repeat(64),bytes:new TextEncoder().encode('x')}]}
const added={receipt:{requestId:'11111111-1111-4111-8111-111111111111',contentId:content.id,source:{kind:'catalog'},createdAt:'2026-09-25T00:00:00.000Z'},content}
const realList=(_actor?:unknown,request?:Record<string,unknown>)=>new OfficialCatalogService({import:async()=>{throw Error('unused')},findByIdentity:async()=>null,findByCatalogSources:async()=>new Map<string,string>()}).list({ownerId:'local:owner',kind:'human'},request as never)
const noRole=async()=>{throw Error('unused')}

test('完整目录修订与固定模块关联经宿主严格转发；非法新增字段仍拒绝',async()=>{
 const listed=await realList(),value={...listed,revision:'c'.repeat(64),items:listed.items.map((item,index)=>index===0?{...item,moduleKey:'d'.repeat(64)}:item)}
 const handle=(response:unknown)=>createMarketCatalogHandler('local:owner',async()=>({list:async()=>response,add:noRole,addRole:noRole}),encodeReceipt)('market-catalog/list',{})
 const result=await handle(value) as typeof value
 assert.equal(result.revision,value.revision);assert.equal(result.items[0]?.moduleKey,'d'.repeat(64))
 for(const invalid of [{...value,revision:'name'},{...value,items:[{...value.items[0],moduleKey:'title'}]},{...value,items:[{...value.items[0],extra:true}]}])await assert.rejects(handle(invalid),{code:'teloa/invalid-host-response'})
})

test('目录列表逐条复核后返回，添加只收请求身份与条目标识',async()=>{
 const calls:unknown[]=[]
 const handle=createMarketCatalogHandler('local:owner',async()=>({list:realList,add:async(actor,input)=>{calls.push([actor,input]);return added},addRole:noRole}),encodeReceipt)
 const listed=await handle('market-catalog/list',{}) as {catalogVersion:string;items:{entry:{id:string;kind:string}}[]}
 assert.equal(listed.catalogVersion,fixedIndex.catalogVersion)
 assert.deepEqual(listed.items.map(item=>item.entry.id).sort(),fixedEntries.map(entry=>entry.id).sort(),'当前固定快照的托管资源不重不漏')
 const kindCount=async(kind:string)=>(await handle('market-catalog/list',{kind}) as {items:unknown[]}).items.length
 for(const kind of ['skill','solution','dashboard','role','model','connector'])assert.equal(await kindCount(kind),expectedCount(kind))
 const result=await handle('market-catalog/add',{requestId:added.receipt.requestId,entryId:'anthropic.internal-comms'}) as {content:{files:{base64:string}[]}}
 assert.deepEqual(calls,[[{ownerId:'local:owner',kind:'human'},{requestId:added.receipt.requestId,entryId:'anthropic.internal-comms'}]])
 assert.equal(result.content.files[0]!.base64,'eA==')
})

test('请求多字段、带信任声明或文件在打开服务前拒绝；宿主回包异常按宿主错误拒绝',async()=>{
 let opened=0
 const handle=createMarketCatalogHandler('local:owner',async()=>{opened++;throw Error('不应打开')},encodeReceipt)
 await assert.rejects(handle('market-catalog/list',{sort:'invalid-sort-value'}),{code:'teloa/invalid-input'})
 await assert.rejects(handle('market-catalog/add',{requestId:added.receipt.requestId,entryId:'a.b',trust:{}}),{code:'teloa/invalid-input'})
 await assert.rejects(handle('market-catalog/add',{requestId:'x',entryId:'a.b'}),{code:'teloa/invalid-input'})
 await assert.rejects(handle('market-catalog/remove',{}),{code:'teloa/invalid-input'})
 assert.equal(opened,0)
 const listed=await realList()
 for(const broken of [
  {...listed,extra:true},
  {...listed,items:listed.items.map(item=>({...item,addedContentId:'not-uuid'}))},
  {...listed,items:listed.items.map(({addedRoleId:_,...rest})=>rest)},
  // 共享密钥组键必须在；未分组条目不能带组（规格 2026-09-28 D18）
  {...listed,items:listed.items.map(({secretGroup:_,...rest})=>rest)},
  {...listed,items:listed.items.map(item=>({...item,secretGroup:{id:'fake-group',members:[{entryId:item.entry.id,title:{'zh-CN':'x',en:'x'}}]}}))},
  {...listed,items:listed.items.map(item=>({...item,addedRoleId:'not-uuid'}))},
  // 非 role 条目不能带已建岗位
  {...listed,items:listed.items.map(item=>({...item,addedRoleId:content.id}))},
  {...listed,items:listed.items.map(({artifact:_,...rest})=>({...rest,artifact:{files:[],treeHash:'0'.repeat(64)}}))},
  {...listed,items:listed.items.map(item=>({...item,entry:{...item.entry,review:{...item.entry.review,status:'pending'}}}))},
 ]){
  const bad=createMarketCatalogHandler('local:owner',async()=>({list:async()=>broken,add:async()=>added,addRole:noRole}),encodeReceipt)
  await assert.rejects(bad('market-catalog/list',{}),{code:'teloa/invalid-host-response'})
 }
})

test('宿主入口注册目录接口，写命令进入可恢复请求表',async()=>{
 const source=await readFile(new URL('../src/index.ts',import.meta.url),'utf8')
 assert.match(source,/\.\.\.marketCatalogEndpoints/)
 assert.match(source,/marketCatalogEndpoints as readonly string\[\]\)\.includes\(endpoint\)\?await marketCatalogHandler/)
 // AI 同事建岗不带 requestId（后端派生幂等身份），不能被待恢复命令的请求身份检查挡住
 assert.match(source,/const catalogRoleAdd=\(endpoint:string,payload:unknown\)=>endpoint==='market-catalog\/add'&&isRecord\(payload\)&&payload\.kind==='role'/)
 assert.match(source.split('\n').find(line=>line.includes('const dispatch=()=>'))??'',/:dispatchTeloaEndpoint\(endpoint,payload,signal\)$/)
 assert.match(source,/if\(!isPendingRequestEndpoint\(endpoint\)\|\|catalogRoleAdd\(endpoint,payload\)\)return dispatch\(\)/)
 assert.match(source,/isPendingRequestEndpoint\(endpoint\)&&!catalogRoleAdd\(endpoint,payload\)\?\{receipt:/)
 const pending=await readFile(new URL('../../contract/src/pending-requests.ts',import.meta.url),'utf8')
 assert.match(pending,/'market-catalog\/add'/);assert.match(pending,/'market-content\/import-github-skill'/)
})

test('添加接受 2 键或带 64 hex expectedTreeHash 的 3 键；4 键或非 64 hex 拒绝且不打开服务',async()=>{
 const calls:unknown[]=[],treeHash='b'.repeat(64)
 const handle=createMarketCatalogHandler('local:owner',async()=>({list:realList,add:async(_actor,input)=>{calls.push(input);return added},addRole:noRole}),encodeReceipt)
 await handle('market-catalog/add',{requestId:added.receipt.requestId,entryId:'anthropic.internal-comms'})
 await handle('market-catalog/add',{requestId:added.receipt.requestId,entryId:'anthropic.internal-comms',expectedTreeHash:treeHash})
 assert.deepEqual(calls,[{requestId:added.receipt.requestId,entryId:'anthropic.internal-comms'},{requestId:added.receipt.requestId,entryId:'anthropic.internal-comms',expectedTreeHash:treeHash}])
 let opened=0
 const closed=createMarketCatalogHandler('local:owner',async()=>{opened++;throw Error('不应打开')},encodeReceipt)
 await assert.rejects(closed('market-catalog/add',{requestId:added.receipt.requestId,entryId:'a.b',expectedTreeHash:treeHash,extra:1}),{code:'teloa/invalid-input'})
 await assert.rejects(closed('market-catalog/add',{requestId:added.receipt.requestId,entryId:'a.b',expectedTreeHash:'B'.repeat(64)}),{code:'teloa/invalid-input'})
 await assert.rejects(closed('market-catalog/add',{requestId:added.receipt.requestId,entryId:'a.b',expectedTreeHash:'abc'}),{code:'teloa/invalid-input'})
 assert.equal(opened,0)
})

test('add kind=role：恰好三键（无 requestId）转 addRole，回包只透传 roleId/status/skills；六类 kind 可筛，counts/skipped 复核',async()=>{
 const calls:unknown[]=[]
 const receipt={roleId:'44444444-4444-4444-8444-444444444444',status:'created',skills:['a','b']}
 const handle=createMarketCatalogHandler('local:owner',async()=>({list:realList,add:async()=>added,addRole:async(actor,input)=>{calls.push([actor,input]);return {...receipt,extra:true}}}),encodeReceipt)
 const result=await handle('market-catalog/add',{entryId:'teloa.role.x',version:'1.0.0',kind:'role'})
 assert.deepEqual(calls,[[{ownerId:'local:owner',kind:'human'},{entryId:'teloa.role.x',version:'1.0.0'}]])
 assert.deepEqual(result,receipt)
 await assert.rejects(handle('market-catalog/add',{entryId:'teloa.role.x',kind:'role'}),{code:'teloa/invalid-input'})
 await assert.rejects(handle('market-catalog/add',{requestId:added.receipt.requestId,entryId:'teloa.role.x',version:'1.0.0',kind:'role'}),{code:'teloa/invalid-input'})
 await assert.rejects(handle('market-catalog/add',{entryId:'teloa.role.x',version:'1.0.0',kind:'model'}),{code:'teloa/invalid-input'})
 const badReceipt=createMarketCatalogHandler('local:owner',async()=>({list:realList,add:async()=>added,addRole:async()=>({roleId:'not-uuid',status:'created',skills:[]})}),encodeReceipt)
 await assert.rejects(badReceipt('market-catalog/add',{entryId:'teloa.role.x',version:'1.0.0',kind:'role'}),{code:'teloa/invalid-host-response'})
 for(const kind of ['role','model'])assert.equal((await handle('market-catalog/list',{kind}) as {items:unknown[]}).items.length,expectedCount(kind))
 const listed=await handle('market-catalog/list',{}) as {counts:Record<string,number>;skipped:{unknownKind:number;newerApp:number}}
 assert.deepEqual(Object.keys(listed.counts).sort(),['connector','dashboard','model','role','skill','solution']);assert.deepEqual(listed.skipped,{unknownKind:0,newerApp:0})
 const broken=createMarketCatalogHandler('local:owner',async()=>({list:async()=>({...(await realList()),counts:{skill:1}}),add:async()=>added,addRole:async()=>receipt}),encodeReceipt)
 await assert.rejects(broken('market-catalog/list',{}),{code:'teloa/invalid-host-response'})
})

test('AI 员工完整资源安装：market-catalog/role 只收一个条目标识并复核组成；add kind=role 透传复核后的 install 摘要，旧 v1 三键不变',async()=>{
 const manifest={format:'teloa.business-package/v3',id:'team-a-lead',title:'Lead',version:'1.0.0',domain:'general',scope:'general',description:'Lead。',resources:[{id:'lead',kind:'role',title:'Lead',version:'1.0.0',required:true,source:{kind:'local',path:'roles/lead.json'}}],relations:[],entrypoints:[]}
 const install={complete:true,loadId:'66666666-6666-4666-8666-666666666666',roleState:'paused',next:'resume',resources:[{kind:'skill',title:'Triage',state:'done',nativeName:'acme-triage'},{kind:'knowledge',title:'Profile',state:'done'}]}
 let receipt:unknown={roleId:'55555555-5555-4555-8555-555555555555',status:'created',skills:['acme-triage'],install}
 const opened:unknown[]=[]
 const handle=createMarketCatalogHandler('local:owner',async()=>({list:async()=>({}),add:async()=>({}),addRole:async()=>receipt,rolePackage:async(_actor,input)=>{opened.push(input);return {entryId:input.entryId,version:'1.0.0',packageId:'team-a',packageVersion:'1.0.0',generation:1,manifest}}}),encodeReceipt)
 assert.deepEqual(await handle('market-catalog/role',{entryId:'teloa.role.lead'}),{entryId:'teloa.role.lead',version:'1.0.0',packageId:'team-a',packageVersion:'1.0.0',manifest})
 assert.deepEqual(opened,[{entryId:'teloa.role.lead'}])
 await assert.rejects(handle('market-catalog/role',{entryId:'teloa.role.lead',version:'1.0.0'}),{code:'teloa/invalid-input'})
 await assert.rejects(handle('market-catalog/role',{entryId:''}),{code:'teloa/invalid-input'})
 assert.deepEqual(await handle('market-catalog/add',{entryId:'teloa.role.lead',version:'1.0.0',kind:'role'}),receipt)
 receipt={roleId:null,status:'pending',skills:[],install:{...install,complete:false,roleState:null,next:'retry',resources:[{kind:'skill',title:'Triage',state:'failed'}]}}
 assert.deepEqual(await handle('market-catalog/add',{entryId:'teloa.role.lead',version:'1.0.0',kind:'role'}),receipt)
 // 旧 v1 原三键
 receipt={roleId:'55555555-5555-4555-8555-555555555555',status:'existing',skills:['declared-name']}
 assert.deepEqual(await handle('market-catalog/add',{entryId:'teloa.role.lead',version:'1.0.0',kind:'role'}),receipt)
 for(const bad of [{roleId:null,status:'created',skills:[],install},{roleId:'55555555-5555-4555-8555-555555555555',status:'created',skills:[],install:{...install,extra:1}},{roleId:'55555555-5555-4555-8555-555555555555',status:'created',skills:[],install:{...install,resources:[{kind:'skill',title:'x',state:'done',nativeName:'Bad Name'}]}}]){
  receipt=bad;await assert.rejects(handle('market-catalog/add',{entryId:'teloa.role.lead',version:'1.0.0',kind:'role'}),{code:'teloa/invalid-host-response'})
 }
 const unwired=createMarketCatalogHandler('local:owner',async()=>({list:async()=>({}),add:async()=>({}),addRole:async()=>receipt}),encodeReceipt)
 await assert.rejects(unwired('market-catalog/role',{entryId:'teloa.role.lead'}),{code:'teloa/dependency-unavailable'})
})

const modelEntry={format:'teloa.market-catalog-entry/v1',id:'teloa.model.deepseek',kind:'model',delivery:'reference',version:'1.0.0',upstream:null,
 taxonomy:{functions:['other'],industries:['general']},
 model:{modelId:'deepseek',title:{'zh-CN':'DeepSeek',en:'DeepSeek'},summary:{'zh-CN':'国内直连。',en:'Direct in China.'},form:'cloud',usage:['chat'],
  capabilities:{tools:true,vision:false,reasoning:true,structured:true},contextWindow:128000,
  license:{spdx:'custom',name:'DeepSeek 服务条款',url:'https://platform.deepseek.com/terms',tier:'commercial',restrictions:[]},
  cnReachable:'direct',support:'supported',notes:[],
  cloud:{provider:{kind:'pi-ai',id:'deepseek'},models:[{id:'deepseek-chat',name:'DeepSeek V3',contextWindow:128000,maxTokens:8192,input:['text']}],priceBand:'low',credentialLabel:{'zh-CN':'DeepSeek API 密钥',en:'DeepSeek API key'},signupUrl:'https://platform.deepseek.com'},local:null,variants:null},
 modifications:[],license:{spdx:'custom',files:[],url:'https://platform.deepseek.com/terms'},
 compatibility:{status:'needs-configuration',teloa:'>=0.2.0-alpha.6',dsh:'0.1.7-rc.1',conditions:[]},
 requires:{tools:[],network:true,runtimes:[]},review:{status:'approved',reviewedAt:'2026-09-25',reviewer:'Teloa'}}

test('model 条目无工件：artifact 为 null 时照常列出，带工件视为宿主回包异常',async()=>{
 const base=await realList(),withModel=(artifact:unknown)=>({...base,items:[...base.items,{entry:modelEntry,artifact,addedContentId:null,addedRoleId:null,secretGroup:null}]})
 const ok=createMarketCatalogHandler('local:owner',async()=>({list:async()=>withModel(null),add:async()=>added,addRole:noRole}),encodeReceipt)
 const listed=await ok('market-catalog/list',{}) as {items:{entry:{id:string};artifact:unknown}[]}
 assert.equal(listed.items.find(item=>item.entry.id==='teloa.model.deepseek')!.artifact,null)
 const bad=createMarketCatalogHandler('local:owner',async()=>({list:async()=>withModel({files:[],treeHash:'0'.repeat(64)}),add:async()=>added,addRole:noRole}),encodeReceipt)
 await assert.rejects(bad('market-catalog/list',{}),{code:'teloa/invalid-host-response'})
})

// 官方方案产品页（2026-09-28）：七行从随发行固定的方案包清单算出，宿主只按条目标识回清单与只读接入源。
const realSolution=(_actor:unknown,input:{entryId:string})=>new OfficialCatalogService({import:async()=>{throw Error('unused')},findByIdentity:async()=>null,findByCatalogSources:async()=>new Map<string,string>()}).solutionPackage(input.entryId)
test('market-catalog/solution：只收一个条目标识；回包清单与只读接入源逐项复核，不透传多余字段',async()=>{
 const handle=createMarketCatalogHandler('local:owner',async()=>({list:realList,add:async()=>added,addRole:noRole,solutionPackage:async(actor,input)=>({...realSolution(actor,input),extra:true})}),encodeReceipt)
 const value=await handle('market-catalog/solution',{entryId:'teloa.grok-product-team'}) as Record<string,unknown>
 assert.deepEqual(Object.keys(value).sort(),['entryId','manifest','readOnlyResources','version'])
 assert.equal(value.entryId,'teloa.grok-product-team');assert.deepEqual(value.readOnlyResources,['connection-github'])
 assert.equal((value.manifest as {id:string}).id,'grok-bot-templates-team-product')
 let opened=0
 const closed=createMarketCatalogHandler('local:owner',async()=>{opened++;throw Error('不应打开')},encodeReceipt)
 for(const payload of [{},{entryId:''},{entryId:1},{entryId:'teloa.soc',extra:1},null,{entryId:'x'.repeat(121)}])await assert.rejects(closed('market-catalog/solution',payload),{code:'teloa/invalid-input'})
 assert.equal(opened,0)
 const good=realSolution(null,{entryId:'teloa.grok-product-team'})
 for(const broken of [
  {...good,entryId:'teloa.soc'},
  {...good,version:'1.0'},
  {...good,manifest:null},
  {...good,manifest:{...(good.manifest as object),resources:'x'}},
  {...good,readOnlyResources:['product-performance']},
  {...good,readOnlyResources:['connection-github','connection-github']},
  {entryId:good.entryId,version:good.version,manifest:good.manifest},
 ]){
  const bad=createMarketCatalogHandler('local:owner',async()=>({list:realList,add:async()=>added,addRole:noRole,solutionPackage:async()=>broken}),encodeReceipt)
  await assert.rejects(bad('market-catalog/solution',{entryId:'teloa.grok-product-team'}),{code:'teloa/invalid-host-response'})
 }
})

test('目录列表：方案条目的包含计数可选、严格复核后透传；非方案带计数或计数不合法按宿主回包异常',async()=>{
 const handle=createMarketCatalogHandler('local:owner',async()=>({list:realList,add:async()=>added,addRole:noRole}),encodeReceipt)
 const listed=await handle('market-catalog/list',{kind:'solution'}) as {items:{entry:{id:string};contents?:Record<string,number>}[]}
 assert.deepEqual(listed.items.find(item=>item.entry.id==='teloa.grok-product-team')!.contents,{role:3,knowledge:11,skill:6,mcp:1,'work-template':1})
 // 旧宿主不带 contents 仍然照常读
 const old=await realList(undefined,{kind:'solution'})
 const legacy=createMarketCatalogHandler('local:owner',async()=>({list:async()=>({...old,items:old.items.map(({contents:_,...rest})=>rest)}),add:async()=>added,addRole:noRole}),encodeReceipt)
 assert.ok((await legacy('market-catalog/list',{}) as {items:object[]}).items.every(item=>!Object.hasOwn(item,'contents')))
 const skills=await realList(undefined,{kind:'skill'})
 for(const broken of [
  {...old,items:old.items.map(item=>({...item,contents:{skill:0}}))},
  {...old,items:old.items.map(item=>({...item,contents:{unknown:1}}))},
  {...skills,items:skills.items.map(item=>({...item,contents:{skill:1}}))},
 ]){
  const bad=createMarketCatalogHandler('local:owner',async()=>({list:async()=>broken,add:async()=>added,addRole:noRole}),encodeReceipt)
  await assert.rejects(bad('market-catalog/list',{}),{code:'teloa/invalid-host-response'})
 }
})

test('目录列表固定包摘要通过真实后端与严格宿主，旧回包兼容，额外状态或错误类型拒绝',async()=>{
 const original=await realList(undefined,{kind:'solution'}),handle=createMarketCatalogHandler('local:owner',async()=>({list:async()=>original,add:async()=>added,addRole:noRole}),encodeReceipt)
 const listed=await handle('market-catalog/list',{}) as {items:{packageSummary?:{contentHash:string}}[]}
 assert.ok(listed.items.some(item=>/^[0-9a-f]{64}$/.test(item.packageSummary?.contentHash??'')))
 const legacy=createMarketCatalogHandler('local:owner',async()=>({list:async()=>({...original,items:original.items.map(({packageSummary:_,...rest})=>rest)}),add:async()=>added,addRole:noRole}),encodeReceipt)
 assert.ok((await legacy('market-catalog/list',{}) as {items:object[]}).items.every(item=>!Object.hasOwn(item,'packageSummary')))
 const skills=await realList(undefined,{kind:'skill'})
 for(const broken of [{...original,items:original.items.map(item=>({...item,packageSummary:{contentHash:'a'.repeat(64),installed:true}}))},{...skills,items:skills.items.map(item=>({...item,packageSummary:{contentHash:'a'.repeat(64)}}))}]){
  const bad=createMarketCatalogHandler('local:owner',async()=>({list:async()=>broken,add:async()=>added,addRole:noRole}),encodeReceipt)
  await assert.rejects(bad('market-catalog/list',{}),{code:'teloa/invalid-host-response'})
 }
})
