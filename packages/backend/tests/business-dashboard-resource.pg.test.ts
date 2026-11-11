import test,{before,after} from 'node:test'
import assert from 'node:assert/strict'
import {randomUUID} from 'node:crypto'
import {Pool,stopTestContainer} from './postgres-test-lifecycle.ts'
import {PostgreSqlContainer,type StartedPostgreSqlContainer} from '@testcontainers/postgresql'
import * as api from '../src/index.ts'
import {BusinessDashboardResourceService} from '../src/work/business-dashboard-resource.ts'
import type {BusinessConfigurationDraftService} from '../src/work/business-configuration-drafts.ts'
import {businessDashboardRuntime} from './fixtures/business-dashboard-runtime.ts'
import {dashboardBody,dashboardManifestV5 as dashboardManifest} from './fixtures/business-dashboard.ts'
import {useLocalContainerRuntime} from './testcontainers-env.ts'
import {marketDefinitionContent} from './fixtures/market-definition-content.ts'

let pool:Pool,container:StartedPostgreSqlContainer
const identity={id:randomUUID,now:()=>new Date().toISOString()}
before(async()=>{
 useLocalContainerRuntime()
 container=await new PostgreSqlContainer('postgres:17-alpine').start()
 pool=new Pool({connectionString:container.getConnectionUri()})
 await api.initializeTeloaDatabase(pool)
},{timeout:180000})
after(async()=>{await pool?.end();await stopTestContainer(container)})

function services(){
 const runtime=businessDashboardRuntime(pool,identity),{definitions,market}=runtime
 const records=new api.BusinessRecordService(pool,identity,{definitions,warehouse:new api.BusinessWarehouseService(pool,identity),references:new api.BusinessSnapshotReferenceService(pool,identity)})
 const library=new api.MarketLibraryService(pool,market,identity,api.listMarketConfigurationAdoptions)
 return {...runtime,records,library}
}
function loseRevision(drafts:BusinessConfigurationDraftService,message:string){
 let fail=true
 return Object.assign(Object.create(drafts) as BusinessConfigurationDraftService,{async revise(...args:Parameters<BusinessConfigurationDraftService['revise']>){
  const result=await drafts.revise(...args)
  if(fail){fail=false;throw Error(message)}
  return result
 }})
}
async function fixture(){
 const s=services(),actor={ownerId:'dashboard:'+randomUUID(),scopeIds:[] as string[]}
 const files=[['teloa.json',dashboardManifest()],['configuration.json',dashboardBody()]].map(([path,value])=>({path:path as string,bytes:new TextEncoder().encode(JSON.stringify(value))}))
 const {content}=await s.market.import({ownerId:actor.ownerId,kind:'human'},{kind:'industry-template',requestId:randomUUID(),source:{kind:'upload',name:'SOC 看板'},manifestPath:'teloa.json',files,references:[]})
 const request={requestId:randomUUID(),contentId:content.id,contentHash:content.hash,resourceId:'soc-overview',target:{kind:'new',title:'我的安全运营'}}
 return {...s,actor,content,request}
}
async function adopt(f:Awaited<ReturnType<typeof fixture>>,draft:Awaited<ReturnType<BusinessDashboardResourceService['prepare']>>){
 const preview=await f.resource.preview(f.actor,{draftId:draft.id,expectedRevision:draft.revision})
 const input={requestId:randomUUID(),draftId:draft.id,expectedRevision:draft.revision,expectedBaseVersion:draft.baseVersion,previewReceipt:preview.receipt}
 const result=await f.resource.apply(f.actor,input)
 f.actor.scopeIds=(await new api.BusinessScopeService(pool).list(f.actor.ownerId)).map(scope=>scope.scope).filter(scope=>scope!=='general')
 return {result,input}
}

test('固定资源只准备草案，两个业务采用后记录、来源与实时看板隔离；回执重建不重放',async()=>{
 const f=await fixture()
 const summaries=await f.market.list({ownerId:f.actor.ownerId,kind:'human'},{})
 assert.deepEqual(summaries.items[0]?.provides[0]?.configurationModules?.map(module=>[module.kind,module.id,module.version]),[
  ['object-type','alert','1.0.0'],['business-view','states','1.0.0'],
 ])
 const [draft,same]=await Promise.all([f.resource.prepare(f.actor,f.request),f.resource.prepare(f.actor,f.request)])
 assert.equal(draft.id,same.id);assert.equal(draft.hash,same.hash)
 assert.equal((await pool.query('select count(*)::int n from teloa_business_scopes where owner_id=$1',[f.actor.ownerId])).rows[0].n,0)
 assert.equal((await pool.query('select count(*)::int n from teloa_business_dashboard_preparations where owner_id=$1',[f.actor.ownerId])).rows[0].n,1)
 assert.deepEqual((await f.library.list(f.actor.ownerId,{})).configurationAdoptions,[])
 const page=await f.resource.page(f.actor,{draftId:draft.id,expectedRevision:draft.revision,pageId:draft.candidate.homePageId})
 assert.equal(page.mode,'preview')
 const first=await adopt(f,draft)
 assert.deepEqual(await f.resource.adoption(f.actor,{draftId:draft.id}),{draftId:draft.id,scope:draft.scope,version:1,configurationHash:first.result.configurationHash})
 const record=await f.records.create(f.actor,{scope:draft.scope,type:'alert',requestId:randomUUID(),title:'生产主机告警',summary:'',fields:[{name:'state',value:'待核对'}]})
 const before=await pool.query('select snapshot from teloa_business_object_snapshots where owner_id=$1 order by object_id,object_version',[f.actor.ownerId])
 const second=await f.resource.prepare(f.actor,{...f.request,requestId:randomUUID(),target:{kind:'new',title:'另一安全运营'}})
 await adopt(f,second)
 const adopted=await f.library.list(f.actor.ownerId,{})
 assert.equal(adopted.total,0)
 assert.deepEqual(new Set(adopted.configurationAdoptions?.map(row=>row.scope)),new Set([draft.scope,second.scope]))
 assert.ok(adopted.configurationAdoptions?.every(row=>row.configuration&&row.modules.length===2&&row.source.contentId===f.content.id))
 assert.deepEqual((await f.library.list(randomUUID(),{})).configurationAdoptions,[])
 assert.notEqual(draft.scope,second.scope)
 assert.notEqual(draft.candidate.sources[0]!.sourceId,second.candidate.sources[0]!.sourceId)
 assert.deepEqual((await pool.query('select snapshot from teloa_business_object_snapshots where owner_id=$1 order by object_id,object_version',[f.actor.ownerId])).rows,before.rows)
 assert.equal(record.scope,draft.scope)
 assert.equal((await pool.query('select count(*)::int n from teloa_business_object_snapshots where owner_id=$1 and scope_id=$2',[f.actor.ownerId,second.scope])).rows[0].n,0)
 assert.deepEqual(await services().configuration.receipt(f.actor,{requestId:first.input.requestId}),first.result)
 assert.deepEqual(await services().resource.apply(f.actor,first.input),first.result)
 await assert.rejects(services().resource.apply({...f.actor,scopeIds:[]},first.input),{code:'teloa/forbidden'})
 assert.equal((await services().resource.prepare(f.actor,f.request)).status,'applied')
 assert.equal((await pool.query('select count(*)::int n from teloa_business_configuration_heads where owner_id=$1',[f.actor.ownerId])).rows[0].n,2)
})

test('追加修订失回包后业务版本推进，同请求仍接回原草案但不能采用过期基线',async()=>{
 const f=await fixture(),original=await f.resource.prepare(f.actor,f.request)
 await adopt(f,original)
 const request={...f.request,requestId:randomUUID(),target:{kind:'existing',scope:original.scope,expectedVersion:1}}
 const resource=new BusinessDashboardResourceService(pool,{...f,drafts:loseRevision(f.drafts,'修订已提交失回包')})
 await assert.rejects(resource.prepare(f.actor,request),/失回包/)
 const other=await f.drafts.begin(f.actor,{requestId:randomUUID(),scope:original.scope,title:'业务新名称',format:'teloa.business-configuration/v2'})
 const preview=await f.preview.preview(f.actor,{draftId:other.id,expectedRevision:1})
 await f.configuration.apply(f.actor,{requestId:randomUUID(),draftId:other.id,expectedRevision:1,expectedBaseVersion:1,previewReceipt:preview.receipt})
 const resumed=await services().resource.prepare(f.actor,request)
 assert.equal(resumed.baseVersion,1);assert.equal(resumed.candidate.title,'我的安全运营')
 await assert.rejects(f.resource.preview(f.actor,{draftId:resumed.id,expectedRevision:resumed.revision}),{code:'teloa/version-conflict'})
 assert.equal((await pool.query('select count(*)::int n from teloa_business_dashboard_preparations where owner_id=$1 and request_id=$2 and draft_id is not null',[f.actor.ownerId,request.requestId])).rows[0].n,1)
})

test('升级三方保留自建页面，未裁决不建草案；本地修改冲突明确裁决后采用且记录不改',async()=>{
 const f=await fixture(),original=await f.resource.prepare(f.actor,f.request)
 await adopt(f,original)
 await f.records.create(f.actor,{scope:original.scope,type:'alert',requestId:randomUUID(),title:'升级不改记录',summary:'',fields:[{name:'state',value:'待核对'}]})
 const local=await f.drafts.begin(f.actor,{requestId:randomUUID(),scope:original.scope,title:'我的运营团队',format:'teloa.business-configuration/v2'})
 assert.equal(local.candidate.title,'我的安全运营','准备调整不把预约标题当改名授权')
 const localView=local.candidate.definitions.find(item=>item.kind==='view')!
 const revised=await f.drafts.revise(f.actor,{requestId:randomUUID(),draftId:local.id,expectedRevision:1,patch:{title:'我的运营团队',upsertDefinitions:[{...localView,definition:{...localView.definition,title:'本地状态说明'}}],upsertPages:[{id:'my-alerts',title:'自建记录页面',kind:'records',objectType:'alert',fields:['state'],allowCreate:true,allowEdit:true,allowArchive:true}],pageOrder:[...local.candidate.pages.map(page=>page.id),'my-alerts']}})
 const localPreview=await f.preview.preview(f.actor,{draftId:local.id,expectedRevision:revised.revision})
 await f.configuration.apply(f.actor,{requestId:randomUUID(),draftId:local.id,expectedRevision:revised.revision,expectedBaseVersion:1,previewReceipt:localPreview.receipt})
 const locallyEdited=(await f.library.list(f.actor.ownerId,{})).configurationAdoptions!
 assert.equal(locallyEdited.length,1)
 assert.equal(locallyEdited[0]!.configuration,false)
 assert.deepEqual(locallyEdited[0]!.modules,[{kind:'object-type',id:'alert',version:'1.0.0'}])
 const manifest={...dashboardManifest(),version:'1.1.0',resources:dashboardManifest().resources.map(item=>({...item,version:'1.1.0'}))}
 const body=dashboardBody();body.version='1.1.0';body.configuration.definitions=body.configuration.definitions.map(item=>item.kind==='view'?{...item,definition:{...item.definition,title:'新版状态说明'}}:item)
 const {content}=await f.market.import({ownerId:f.actor.ownerId,kind:'human'},{kind:'industry-template',requestId:randomUUID(),source:{kind:'upload',name:'新版SOC'},manifestPath:'teloa.json',references:[],files:[['teloa.json',manifest],['configuration.json',body]].map(([path,value])=>({path:path as string,bytes:new TextEncoder().encode(JSON.stringify(value))}))})
 const request={requestId:randomUUID(),adoptionId:original.id,candidateContentId:content.id,candidateContentHash:content.hash,resourceId:'soc-overview',expectedConfigurationVersion:2}
 const before=(await pool.query('select snapshot from teloa_business_object_snapshots where owner_id=$1',[f.actor.ownerId])).rows
 const proposal=await f.resource.prepareUpgrade(f.actor,request)
 assert.equal(proposal.draft,null);assert.equal(proposal.conflicts.length,1)
 const chosen=await f.resource.prepareUpgrade(f.actor,{...request,choices:{[proposal.conflicts[0]!.key]:'keep-local'}})
 assert.ok(chosen.draft);assert.ok(chosen.draft.candidate.pages.some(page=>page.id==='my-alerts'))
 assert.equal(chosen.draft.candidate.definitions.find(item=>item.kind==='view')!.definition.title,'本地状态说明')
 assert.equal(chosen.draft.candidate.title,'我的运营团队')
 await adopt(f,chosen.draft)
 assert.deepEqual((await pool.query('select snapshot from teloa_business_object_snapshots where owner_id=$1',[f.actor.ownerId])).rows,before)
 const same=await services().resource.prepareUpgrade(f.actor,{...request,choices:{[proposal.conflicts[0]!.key]:'keep-local'}})
 assert.equal(same.draft?.id,chosen.draft.id);assert.equal(same.draft?.status,'applied')
})

test('追加现有业务保留业务名、页面和原记录，版本变化或字段冲突拒绝覆盖',async()=>{
 const f=await fixture(),draft=await f.resource.prepare(f.actor,f.request)
 await adopt(f,draft)
 await f.records.create(f.actor,{scope:draft.scope,type:'alert',requestId:randomUUID(),title:'固定历史',summary:'',fields:[{name:'state',value:'已处理'}]})
 const saved=(await pool.query('select snapshot from teloa_business_object_snapshots where owner_id=$1',[f.actor.ownerId])).rows
 const input={...f.request,requestId:randomUUID(),target:{kind:'existing',scope:draft.scope,expectedVersion:1}}
 const addition=await f.resource.prepare(f.actor,input)
 assert.equal(addition.candidate.title,'我的安全运营')
 assert.deepEqual(addition.candidate.pages,draft.candidate.pages)
 await adopt(f,addition)
 assert.equal((await f.resource.adoption(f.actor,{draftId:draft.id}))?.version,1)
 assert.deepEqual((await pool.query('select snapshot from teloa_business_object_snapshots where owner_id=$1',[f.actor.ownerId])).rows,saved)
 await assert.rejects(f.resource.prepare(f.actor,{...input,requestId:randomUUID()}),{code:'teloa/version-conflict'})
})

test('已有对象由业务所有，资源复用后新版换对象不会将它删除',async()=>{
 const f=await fixture(),original=await f.resource.prepare(f.actor,f.request)
 await adopt(f,original)
 const added=await f.resource.prepare(f.actor,{...f.request,requestId:randomUUID(),target:{kind:'existing',scope:original.scope,expectedVersion:1}})
 await adopt(f,added)
 const body=dashboardBody();body.version='1.1.0'
 body.configuration.definitions=body.configuration.definitions.map(item=>item.kind==='object-type'?{...item,definition:{...item.definition,id:'incident'}}:item.kind==='view'?{...item,definition:{...item.definition,objectType:'incident'}}:item)
 body.configuration.pages=body.configuration.pages.map(page=>page.kind==='records'?{...page,objectType:'incident'}:page)
 const manifest={...dashboardManifest(),version:'1.1.0',resources:dashboardManifest().resources.map(item=>({...item,version:'1.1.0'}))}
 const {content}=await f.market.import({ownerId:f.actor.ownerId,kind:'human'},{kind:'industry-template',requestId:randomUUID(),source:{kind:'upload',name:'事件看板新版'},manifestPath:'teloa.json',references:[],files:[['teloa.json',manifest],['configuration.json',body]].map(([path,value])=>({path:path as string,bytes:new TextEncoder().encode(JSON.stringify(value))}))})
 const upgraded=await f.resource.prepareUpgrade(f.actor,{requestId:randomUUID(),adoptionId:added.id,candidateContentId:content.id,candidateContentHash:content.hash,resourceId:'soc-overview',expectedConfigurationVersion:2})
 assert.ok(upgraded.draft);assert.deepEqual(upgraded.conflicts,[])
 assert.ok(upgraded.draft.candidate.definitions.some(item=>item.kind==='object-type'&&item.definition.id==='alert'))
 assert.ok(upgraded.draft.candidate.definitions.some(item=>item.kind==='object-type'&&item.definition.id==='incident'))
 await adopt(f,upgraded.draft)
})

test('升级修订已提交失回包，业务随后推进仍可恢复原草案且不能覆盖新版本',async()=>{
 const f=await fixture(),original=await f.resource.prepare(f.actor,f.request)
 await adopt(f,original)
 const body=dashboardBody();body.version='1.1.0'
 const manifest={...dashboardManifest(),version:'1.1.0',resources:dashboardManifest().resources.map(item=>({...item,version:'1.1.0'}))}
 const {content}=await f.market.import({ownerId:f.actor.ownerId,kind:'human'},{kind:'industry-template',requestId:randomUUID(),source:{kind:'upload',name:'看板新版'},manifestPath:'teloa.json',references:[],files:[['teloa.json',manifest],['configuration.json',body]].map(([path,value])=>({path:path as string,bytes:new TextEncoder().encode(JSON.stringify(value))}))})
 const request={requestId:randomUUID(),adoptionId:original.id,candidateContentId:content.id,candidateContentHash:content.hash,resourceId:'soc-overview',expectedConfigurationVersion:1}
 const faulty=new BusinessDashboardResourceService(pool,{...f,drafts:loseRevision(f.drafts,'升级修订失回包')})
 await assert.rejects(faulty.prepareUpgrade(f.actor,request),/失回包/)
 const begun=await f.drafts.begin(f.actor,{requestId:randomUUID(),scope:original.scope,title:'本人最新名称',format:'teloa.business-configuration/v2'})
 assert.equal(begun.candidate.title,'我的安全运营')
 const other=await f.drafts.revise(f.actor,{requestId:randomUUID(),draftId:begun.id,expectedRevision:begun.revision,patch:{title:'本人最新名称'}})
 const preview=await f.preview.preview(f.actor,{draftId:other.id,expectedRevision:other.revision})
 await f.configuration.apply(f.actor,{requestId:randomUUID(),draftId:other.id,expectedRevision:other.revision,expectedBaseVersion:1,previewReceipt:preview.receipt})
 const resumed=await services().resource.prepareUpgrade(f.actor,request)
 assert.ok(resumed.draft);assert.equal(resumed.draft.baseVersion,1)
 await assert.rejects(f.resource.preview(f.actor,{draftId:resumed.draft.id,expectedRevision:resumed.draft.revision}),{code:'teloa/version-conflict'})
 assert.equal((await f.configuration.current(f.actor,{scope:original.scope}))?.manifest.title,'本人最新名称')
})

test('准备失败后同请求重试只修复原草案，固定身份、本人及采用来源不能绕过',async()=>{
 const f=await fixture()
 const faulty=new BusinessDashboardResourceService(pool,{...f,drafts:loseRevision(f.drafts,'模拟修订成功失回包')})
 await assert.rejects(faulty.prepare(f.actor,f.request),/失回包/)
 const restored=await services().resource.prepare(f.actor,f.request)
 assert.equal(restored.revision,2)
 assert.equal((await pool.query('select count(*)::int n from teloa_business_configuration_drafts where owner_id=$1',[f.actor.ownerId])).rows[0].n,1)
 assert.equal((await f.resource.prepare(f.actor,{...f.request,requestId:f.request.requestId.toUpperCase(),contentId:f.request.contentId.toUpperCase()})).id,restored.id)
 await assert.rejects(f.resource.prepare(f.actor,{...f.request,target:{kind:'new',title:'改变目标'}}),{code:'teloa/conflict'})
 await assert.rejects(f.resource.prepare(f.actor,{...f.request,requestId:randomUUID(),contentHash:'0'.repeat(64)}),{code:'teloa/source-unavailable'})
 await assert.rejects(f.resource.preview({ownerId:'other',scopeIds:[]},{draftId:restored.id,expectedRevision:2}),{code:'teloa/forbidden'})
 const unrelated=await f.drafts.begin(f.actor,{requestId:randomUUID(),title:'会话草案',format:'teloa.business-configuration/v2'})
 await assert.rejects(f.resource.preview(f.actor,{draftId:unrelated.id,expectedRevision:1}),{code:'teloa/forbidden'})
})

test('导出权威当前配置全图但不读取记录，不包含本人范围、来源身份和真实记录',async()=>{
 const f=await fixture(),draft=await f.resource.prepare(f.actor,f.request)
 await adopt(f,draft)
 await f.records.create(f.actor,{scope:draft.scope,type:'alert',requestId:randomUUID(),title:'不能分享的真实记录',summary:'',fields:[{name:'state',value:'待核对'}]})
 const exported=await f.resource.exportCurrent(f.actor,{scope:draft.scope,id:'shared-soc',version:'1.0.0'})
 assert.equal(exported.resource.configuration.scope,'template')
 assert.equal(exported.resource.configuration.definitions.length,4)
 assert.equal(exported.resource.configuration.pages.length,2)
 assert.deepEqual(exported.resource.configuration.sources,[{sourceId:'records',kind:'local-records'}])
 const json=JSON.stringify(exported.resource)
 for(const value of [f.actor.ownerId,draft.scope,draft.candidate.sources[0]!.sourceId,'不能分享的真实记录'])assert.equal(json.includes(value),false)
 assert.deepEqual(exported.excluded,[])
 assert.equal(exported.configurationHash,(await f.configuration.current(f.actor,{scope:draft.scope}))!.hash)
 await assert.rejects(f.resource.exportCurrent({ownerId:'other',scopeIds:[draft.scope]},{scope:draft.scope,id:'shared-soc',version:'1.0.0'}),{code:'teloa/not-found'})
})
test('配置预览绑定数据版本：并发新增记录使旧预览失效，重新预览才能采用',async()=>{
 const f=await fixture(),draft=await f.resource.prepare(f.actor,f.request)
 await adopt(f,draft)
 const next=await f.drafts.begin(f.actor,{requestId:randomUUID(),scope:draft.scope,title:'我的安全运营',format:'teloa.business-configuration/v2'})
 const preview=await f.preview.preview(f.actor,{draftId:next.id,expectedRevision:next.revision})
 await f.records.create(f.actor,{scope:draft.scope,type:'alert',requestId:randomUUID(),title:'预览后新增',summary:'',fields:[{name:'state',value:'待核对'}]})
 const input={requestId:randomUUID(),draftId:next.id,expectedRevision:next.revision,expectedBaseVersion:1,previewReceipt:preview.receipt}
 await assert.rejects(f.configuration.apply(f.actor,input),{code:'teloa/conflict'})
 const fresh=await f.preview.preview(f.actor,{draftId:next.id,expectedRevision:next.revision})
 await f.configuration.apply(f.actor,{...input,requestId:randomUUID(),previewReceipt:fresh.receipt})
 assert.equal((await f.records.list(f.actor,{scope:draft.scope,type:'alert',limit:20})).items.length,1)
})
test('明确恢复旧模板只恢复配置，记录与既有采用回执保留；有损恢复仍被阻止',async()=>{
 const f=await fixture(),original=await f.resource.prepare(f.actor,f.request)
 const first=await adopt(f,original)
 await f.records.create(f.actor,{scope:original.scope,type:'alert',requestId:randomUUID(),title:'恢复后仍保留',summary:'',fields:[{name:'state',value:'待核对'}]})
 const body=dashboardBody();body.version='1.1.0';body.configuration.pages[0]!.title='新版记录入口'
 body.configuration.definitions=body.configuration.definitions.map(item=>item.kind==='view'?{...item,definition:{...item.definition,version:'1.1.0'}}:item)
 const manifest={...dashboardManifest(),version:'1.1.0',resources:dashboardManifest().resources.map(row=>({...row,version:'1.1.0'}))}
 const {content}=await f.market.import({ownerId:f.actor.ownerId,kind:'human'},{kind:'industry-template',requestId:randomUUID(),source:{kind:'upload',name:'新版模板'},manifestPath:'teloa.json',references:[],files:[['teloa.json',manifest],['configuration.json',body]].map(([path,value])=>({path:path as string,bytes:new TextEncoder().encode(JSON.stringify(value))}))})
 const upgraded=await f.resource.prepareUpgrade(f.actor,{requestId:randomUUID(),adoptionId:original.id,candidateContentId:content.id,candidateContentHash:content.hash,resourceId:'soc-overview',expectedConfigurationVersion:1})
 const second=await adopt(f,upgraded.draft!)
 const afterUpgrade=(await f.library.list(f.actor.ownerId,{})).configurationAdoptions!
 assert.equal(afterUpgrade.length,1)
 assert.equal(afterUpgrade[0]!.source.contentId,content.id)
 assert.equal(afterUpgrade[0]!.version,'1.1.0')
 assert.deepEqual(afterUpgrade[0]!.modules.find(module=>module.kind==='business-view'),{kind:'business-view',id:'states',version:'1.1.0'})
 const before=(await pool.query('select snapshot from teloa_business_object_snapshots where owner_id=$1',[f.actor.ownerId])).rows
 const restored=await f.resource.prepareUpgrade(f.actor,{mode:'restore',requestId:randomUUID(),adoptionId:upgraded.draft!.id,candidateContentId:f.content.id,candidateContentHash:f.content.hash,resourceId:'soc-overview',expectedConfigurationVersion:2})
 assert.ok(restored.draft);assert.equal(restored.draft.candidate.pages[0]!.title,original.candidate.pages[0]!.title)
 await adopt(f,restored.draft)
 const afterRestore=(await f.library.list(f.actor.ownerId,{})).configurationAdoptions!
 assert.equal(afterRestore.length,1)
 assert.equal(afterRestore[0]!.source.contentId,f.content.id)
 assert.equal(afterRestore[0]!.version,'1.0.0')
 assert.deepEqual(afterRestore[0]!.modules.find(module=>module.kind==='business-view'),{kind:'business-view',id:'states',version:'1.0.0'})
 assert.deepEqual((await pool.query('select snapshot from teloa_business_object_snapshots where owner_id=$1',[f.actor.ownerId])).rows,before)
 assert.deepEqual(await f.configuration.receipt(f.actor,{requestId:first.input.requestId}),first.result)
 assert.deepEqual(await f.configuration.receipt(f.actor,{requestId:second.input.requestId}),second.result)
})

test('独立业务定义批量采用、单项切换及团队历史恢复使用同一配置事务',async()=>{
 const f=await fixture(),first=await f.resource.prepare(f.actor,f.request)
 await adopt(f,first)
 const other=await f.resource.prepare(f.actor,{...f.request,requestId:randomUUID(),target:{kind:'new',title:'另一团队'}})
 await adopt(f,other)
 const install=async(version:string)=>{
  const {manifest,contents}=marketDefinitionContent(version)
  const {content}=await f.market.import({ownerId:f.actor.ownerId,kind:'human'},{kind:'industry-template',requestId:randomUUID(),source:{kind:'upload',name:'事件定义'},manifestPath:'teloa.json',references:[],
   files:Object.entries(contents).map(([path,value])=>({path,bytes:Buffer.from(value)})),
  })
  const receipt=await f.library.install(f.actor.ownerId,{requestId:randomUUID(),contentId:content.id,contentHash:content.hash,resourceIds:manifest.resources.map(item=>item.id)})
  return receipt.resources.map(row=>row.entry)
 }
 const [one,two,invalid]=[await install('1.0.0'),await install('2.0.0'),await install('3.0.0')]
 const selection=(scope:string,expectedVersion:number,entries:typeof one)=>({scope,expectedVersion,requestId:randomUUID(),entryIds:entries.map(entry=>entry.id)})
 const editions=async(scope:string)=>(await f.library.list(f.actor.ownerId,{})).configurationAdoptions!
  .filter(row=>row.scope===scope&&!row.configuration).map(row=>[row.modules[0]!.kind,row.version]).sort()
 await assert.rejects(f.resource.prepareDefinitions(f.actor,selection(first.scope,1,one.filter(row=>row.kind==='business-view'))),{code:'teloa/invalid-input'})
 await assert.rejects(f.resource.prepareDefinitions({...f.actor,scopeIds:[other.scope]},selection(first.scope,1,one)),{code:'teloa/forbidden'})
 const request=selection(first.scope,1,one)
 const [draft,same]=await Promise.all([f.resource.prepareDefinitions(f.actor,request),f.resource.prepareDefinitions(f.actor,{...request,entryIds:[...request.entryIds].reverse()})])
 assert.equal(draft.id,same.id)
 assert.deepEqual(await editions(first.scope),[])
 const adopted=await adopt(f,draft)
 assert.equal(adopted.result.version,2)
 assert.deepEqual(await f.resource.apply(f.actor,adopted.input),adopted.result)
 await adopt(f,await f.resource.prepareDefinitions(f.actor,selection(other.scope,1,one)))
 const baseline=[['business-view','1.0.0'],['object-type','1.0.0']]
 assert.deepEqual(await editions(first.scope),baseline)
 assert.deepEqual(await editions(other.scope),baseline)
 const record=await f.records.create(f.actor,{scope:first.scope,type:'incident',requestId:randomUUID(),title:'保留事件',summary:'',fields:[{name:'state',value:'待核对'}]})
 const history=new api.TeamConfigurationRevisionService(pool)
 const prior=(await history.current(f.actor,{scope:first.scope})).revision!
 const upgraded=await f.resource.prepareDefinitions(f.actor,selection(first.scope,2,two))
 assert.ok(upgraded.candidate.definitions.some(item=>item.kind==='object-type'&&item.definition.id==='incident'&&item.definition.version==='2.0.0'))
 assert.equal(upgraded.candidate.definitions.some(item=>item.definition.id==='incident-renamed'),false)
 await adopt(f,upgraded)
 assert.deepEqual(await editions(first.scope),[['business-view','2.0.0'],['object-type','2.0.0']])
 assert.deepEqual(await editions(other.scope),baseline)
 await assert.rejects(f.resource.prepareDefinitions(f.actor,selection(first.scope,2,one)),{code:'teloa/version-conflict'})
 const blocked=await f.resource.prepareDefinitions(f.actor,selection(first.scope,3,invalid))
 const preview=await f.resource.preview(f.actor,{draftId:blocked.id,expectedRevision:blocked.revision})
 assert.equal(preview.impact?.blocked,true)
 await assert.rejects(f.resource.apply(f.actor,{requestId:randomUUID(),draftId:blocked.id,expectedRevision:blocked.revision,expectedBaseVersion:3,previewReceipt:preview.receipt}),{code:'teloa/conflict'})
 await f.resource.discard(f.actor,{draftId:blocked.id,expectedRevision:blocked.revision})
 await adopt(f,await f.resource.prepareDefinitions(f.actor,selection(first.scope,3,one.filter(row=>row.kind==='business-view'))))
 assert.deepEqual(await editions(first.scope),[['business-view','1.0.0'],['object-type','2.0.0']])
 const restore=new api.TeamConfigurationRestoreService(pool,identity,new api.RoleService(pool,identity),new api.RoleLifecycleService(pool,identity),
  {authorize:async()=>({assertCurrent(){}})},new api.TeamBusinessConfigurationRestore(f.store,f.definitions,identity))
 const target={scope:first.scope,version:prior.version},plan=await restore.preview(f.actor,target)
 assert.deepEqual(plan.blockers,[])
 await restore.confirm(f.actor,{...target,requestId:randomUUID(),previewHash:plan.previewHash})
 assert.deepEqual(await editions(first.scope),baseline)
 assert.deepEqual(await editions(other.scope),baseline)
 assert.equal((await f.configuration.current(f.actor,{scope:first.scope}))?.version,5)
 assert.equal((await pool.query('select count(*)::int n from teloa_business_object_snapshots where owner_id=$1 and object_id=$2',[f.actor.ownerId,record.id])).rows[0].n,1)
})
