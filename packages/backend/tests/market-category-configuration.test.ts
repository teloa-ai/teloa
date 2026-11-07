import test,{before,after} from 'node:test'
import assert from 'node:assert/strict'
import {randomUUID} from 'node:crypto'
import {PostgreSqlContainer,type StartedPostgreSqlContainer} from '@testcontainers/postgresql'
import {Pool} from './postgres-test-lifecycle.ts'
import {MarketCategoryConfigurationService,initializeMarketCategoryConfiguration} from '../src/market/category-configuration.ts'
import {projectMarketTaxonomy,type MarketCategoryDefinition} from '@teloa/contract'
import {initializeMarketContents,MarketContentStore} from '../src/market/content-store.ts'
import {createMarketContentHandler} from '../../harness-dsh/src/market-content.ts'
let container:StartedPostgreSqlContainer,pool:Pool
before(async()=>{container=await new PostgreSqlContainer('postgres:17-alpine').start();pool=new Pool({connectionString:container.getConnectionUri()});await initializeMarketCategoryConfiguration(pool)},{timeout:120000})
after(async()=>{await pool?.end();await container?.stop()})
const category:MarketCategoryDefinition={key:'incident-review',label:'事件复盘',labels:{en:'Incident review'},description:'调查报告',order:2,enabled:true}
const mutation=(expectedRevision=0,label=category.label)=>({requestId:randomUUID(),expectedRevision,changes:[{dimension:'functions',kind:'save',category:{...category,label}}]})
test('真实 PG：分类批量保存、重启、本人隔离、审计分页和同请求重试',async()=>{
 const service=new MarketCategoryConfigurationService(pool),owner=randomUUID(),request=mutation()
 const [a,b]=await Promise.all([service.configure(owner,request),service.configure(owner,request)])
 assert.deepEqual(a,b);assert.equal(a.revision,1)
 const restored=new MarketCategoryConfigurationService(pool)
 assert.deepEqual(await restored.read(owner),a)
 assert.equal((await restored.read(randomUUID())).revision,0)
 await assert.rejects(service.configure(owner,{...request,changes:mutation(0,'不同内容').changes}),{code:'teloa/conflict'})
 const changes=[{dimension:'functions',kind:'save',category:{...category,label:'复盘知识',order:0}},{dimension:'industries',kind:'save',category:{...category,key:'technology/review'}}]
 const next=await restored.configure(owner,{requestId:randomUUID(),expectedRevision:1,changes})
 assert.equal(next.functions[0]!.key,'incident-review')
 assert.equal(next.industries.find(row=>row.key==='technology/review')!.enabled,true)
 const history=await restored.history(owner,{limit:1})
 assert.equal(history.items.length,1);assert.equal(history.items[0]!.revision,2);assert.equal(history.nextBeforeRevision,2)
 assert.equal((await restored.history(owner,{beforeRevision:2,limit:1})).items[0]!.requestId,request.requestId)
 assert.deepEqual((await restored.history(randomUUID())).items,[])
 await initializeMarketCategoryConfiguration(pool)
 assert.deepEqual(await restored.read(owner),next,'初始化不会重置本人字典')
})
test('真实 PG：并发修改只接受一个基线，批量失败和取消不留下半个字典',async()=>{
 const service=new MarketCategoryConfigurationService(pool),owner=randomUUID()
 const results=await Promise.allSettled([service.configure(owner,mutation(0,'甲')),service.configure(owner,mutation(0,'乙'))])
 assert.equal(results.filter(row=>row.status==='fulfilled').length,1)
 assert.equal((results.find(row=>row.status==='rejected') as PromiseRejectedResult).reason.code,'teloa/version-conflict')
 const current=await service.read(owner),aborted=new AbortController();aborted.abort()
 await assert.rejects(service.configure(owner,mutation(1),aborted.signal),{name:'AbortError'})
 await assert.rejects(service.configure(owner,{...mutation(1),changes:[...mutation().changes,{dimension:'functions',kind:'remove',key:'other'}]}),{code:'teloa/invalid-input'})
 assert.deepEqual(await service.read(owner),current)
 assert.equal((await service.history(owner)).items.length,1)
})
test('真实 PG：删除后原始分类仍可再次启用，分类改变不写业务或授权数据',async()=>{
 const service=new MarketCategoryConfigurationService(pool),owner=randomUUID(),raw={functions:['security','incident-review'],industries:[]}
 assert.deepEqual(projectMarketTaxonomy(raw,await service.read(owner)).functions,['security','other'])
 await service.configure(owner,mutation())
 assert.deepEqual(projectMarketTaxonomy(raw,await service.read(owner)).functions,['security','incident-review'])
 await service.configure(owner,{requestId:randomUUID(),expectedRevision:1,changes:[{dimension:'functions',kind:'remove',key:'incident-review'}]})
 assert.deepEqual(projectMarketTaxonomy(raw,await service.read(owner)).functions,['security','other'])
 await service.configure(owner,mutation(2))
 assert.deepEqual(projectMarketTaxonomy(raw,await service.read(owner)).functions,['security','incident-review'])
 assert.equal((await pool.query("select to_regclass('teloa_roles') as table_name")).rows[0].table_name,null)
})
test('真实导入：独立 Skill 与包内模块保留未知分类，分类调整不改写工件摘要',async()=>{
 await initializeMarketContents(pool)
 const owner=randomUUID(),store=new MarketContentStore(pool,{id:randomUUID,now:()=>new Date().toISOString()}),actor={ownerId:owner,kind:'human' as const}
 const taxonomy={functions:['incident-review'],industries:['technology/review']}
 const metadata={id:'review-method',title:'复盘',version:'1.0.0',categories:[],taxonomy}
 const handle=createMarketContentHandler(owner,async()=>({
  import:(actor,input)=>store.import(actor,input),get:(actor,input)=>store.get(actor,input),getImport:(actor,input)=>store.getImport(actor,input),list:(actor,input)=>store.list(actor,input),
  importGithub:async()=>assert.fail('本地导入不读取远程仓库'),importGithubSkill:async()=>assert.fail('本地导入不读取远程仓库'),
 }))
 const skill=await handle('market-content/import',{kind:'atomic-skill',requestId:randomUUID(),source:{kind:'upload',name:'方法'},metadata,files:[{path:'SKILL.md',base64:Buffer.from('# 复盘方法').toString('base64')}]}) as {content:{id:string;hash:string;metadata:Record<string,unknown>}}
 assert.deepEqual(skill.content.metadata.taxonomy,taxonomy)
 const manifest={format:'teloa.business-package/v4',id:'review-team',title:'复盘团队',version:'1.0.0',domain:'review',scope:'review',description:'业务方案',taxonomy:{functions:['business-ops'],industries:[]},resources:[{id:'method',kind:'skill',title:'复盘方法',version:'1.0.0',required:true,taxonomy,source:{kind:'local',path:'method/SKILL.md'}}],relations:[],entrypoints:['method']}
 const pack=await store.import(actor,{kind:'industry-template',requestId:randomUUID(),source:{kind:'upload',name:'团队'},manifestPath:'teloa.json',files:[{path:'teloa.json',bytes:new TextEncoder().encode(JSON.stringify(manifest))},{path:'method/SKILL.md',bytes:new TextEncoder().encode('# 复盘方法')}],references:[]})
 assert.deepEqual(pack.content.metadata,manifest)
 const configuration=new MarketCategoryConfigurationService(pool)
 await configuration.configure(owner,mutation())
 assert.equal((await store.get(actor,{contentId:skill.content.id})).hash,skill.content.hash)
 assert.deepEqual((await store.get(actor,{contentId:pack.content.id})).metadata,manifest)
 const listed=await store.list(actor,{limit:10})
 assert.equal(listed.items.length,2)
 assert.deepEqual(listed.items.find(row=>row.id===skill.content.id)!.metadata.taxonomy,taxonomy)
})
