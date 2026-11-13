import test,{before,after} from 'node:test'
import assert from 'node:assert/strict'
import {randomUUID} from 'node:crypto'
import {WorkError} from '@teloa/contract'
import {PostgreSqlContainer,type StartedPostgreSqlContainer} from '@testcontainers/postgresql'
import {Pool} from './postgres-test-lifecycle.ts'
import {useLocalContainerRuntime} from './testcontainers-env.ts'
import {MarketContentStore,initializeMarketContents} from '../src/market/content-store.ts'
import {MarketLibraryService} from '../src/market/library.ts'
import {createMarketLibraryHandler} from '../../harness-dsh/src/market-library.ts'
import {createMarketLibraryApi} from '../../client/ui-workbench/src/client/market-library-api.ts'

let container:StartedPostgreSqlContainer,pool:Pool,market:MarketContentStore,library:MarketLibraryService
const identity={id:randomUUID,now:()=>new Date('2026-11-08T12:00:00.000Z').toISOString()}
const file=(path:string,text:string)=>({path,bytes:new TextEncoder().encode(text)})
const actor=(owner:string)=>({ownerId:owner,kind:'human' as const})
async function bundle(owner:string,version='1.0.0'){
 const manifest={format:'teloa.business-package/v5',id:'team',identity:{namespace:'example',name:'team'},title:'团队',version,domain:'soc',scope:'soc',description:'安全运营',resources:[
  {id:'skill',identity:{namespace:'example',name:'method'},kind:'skill',title:'研判方法',version,required:true,source:{kind:'local',path:'method/SKILL.md'}},
  {id:'knowledge',identity:{namespace:'example',name:'handbook'},kind:'knowledge',title:'手册 100%',version,required:true,source:{kind:'local',path:'handbook.md'}},
  {id:'optional',identity:{namespace:'example',name:'optional'},kind:'knowledge',title:'可选资料',version,required:false,source:{kind:'local',path:'missing.md'}},
 ],relations:[],entrypoints:['skill']}
 return (await market.import(actor(owner),{kind:'industry-template',requestId:randomUUID(),source:{kind:'upload',name:'业务包'},manifestPath:'teloa.json',files:[file('teloa.json',JSON.stringify(manifest)),file('method/SKILL.md','# 方法 '+version),file('handbook.md','内容 '+version)],references:[]})).content
}
const target=(content:{id:string;hash:string})=>({contentId:content.id,contentHash:content.hash})
const request=(content:{id:string;hash:string},resourceIds=['skill','knowledge'])=>({...target(content),resourceIds,requestId:randomUUID()})
const counts=async(owner:string)=>(await pool.query(`select
 (select count(*)::int from teloa_market_library_entries where owner_id=$1) entries,
 (select count(*)::int from teloa_market_library_receipts where owner_id=$1) receipts`,[owner])).rows[0]

before(async()=>{
 useLocalContainerRuntime();container=await new PostgreSqlContainer('postgres@sha256:18cfe3ef5e6815560c98237d6216d1e5119702fb0f3894c8785dd58b8bbe5d73').start()
 pool=new Pool({connectionString:container.getConnectionUri()});await initializeMarketContents(pool)
 market=new MarketContentStore(pool,identity);library=new MarketLibraryService(pool,market,identity)
},{timeout:180_000})
after(async()=>{await pool?.end();await container?.stop()})

test('导入不安装；可单项和批量安装定义，缺失可选模块不伪造可用内容，不创建团队或员工',async()=>{
 const owner=randomUUID(),content=await bundle(owner),before=await library.inspect(owner,target(content))
 assert.equal(before.items.length,2);assert.ok(before.items.every(row=>row.installed===null))
 assert.deepEqual(await counts(owner),{entries:0,receipts:0})
 const single=await library.install(owner,request(content,['skill']));assert.equal(single.resources.length,1)
 const batch=await library.install(owner,request(content));assert.equal(batch.resources.find(row=>row.localId==='skill')?.entry.id,single.resources[0]!.entry.id)
 assert.deepEqual(await counts(owner),{entries:2,receipts:2})
 assert.ok((await library.inspect(owner,target(content))).items.every(row=>row.installed))
 assert.deepEqual((await pool.query("select to_regclass('teloa_roles') roles,to_regclass('teloa_business_spaces') spaces,to_regclass('teloa_skill_installations') native")).rows[0],{roles:null,spaces:null,native:null})
})

test('同版本原子 Skill 与包内模块复用安装，两个版本并存，不覆盖旧工件或旧安装',async()=>{
 const owner=randomUUID(),content=await bundle(owner),original=await library.install(owner,request(content,['skill']))
 const standalone=(await market.import(actor(owner),{kind:'atomic-skill',requestId:randomUUID(),source:{kind:'upload',name:'独立方法'},metadata:{id:'method',identity:{namespace:'example',name:'method'},title:'单独显示名',version:'1.0.0',categories:[]},files:[file('SKILL.md','# 方法 1.0.0')]})).content
 const independent=await library.install(owner,request(standalone,['method']))
 assert.equal(independent.resources[0]!.entry.id,original.resources[0]!.entry.id)
 const upgraded=await bundle(owner,'1.1.0'),next=await library.install(owner,request(upgraded,['skill']))
 assert.notEqual(next.resources[0]!.entry.id,original.resources[0]!.entry.id)
 assert.equal((await library.inspect(owner,target(content))).items[0]!.installed?.version,'1.0.0')
 assert.equal((await library.list(owner,{kind:'skill'})).total,2)
})

test('重叠并发批次和原请求重试幂等；同一请求替换模块被拒绝',async()=>{
 const owner=randomUUID(),content=await bundle(owner),first=request(content),second=request(content,['skill'])
 const [a,b]=await Promise.all([library.install(owner,first),library.install(owner,second)])
 assert.equal(a.resources.find(row=>row.localId==='skill')!.entry.id,b.resources[0]!.entry.id)
 assert.deepEqual(await library.install(owner,{...first,resourceIds:[...first.resourceIds].reverse()}),a)
 assert.deepEqual(await library.receipt(owner,{requestId:first.requestId}),a)
 await assert.rejects(library.install(owner,{...first,resourceIds:['knowledge']}),{code:'teloa/conflict'})
 assert.deepEqual(await counts(owner),{entries:2,receipts:2})
})

test('不同工件的同一发行复用安装，多版本并存，跨来源请求可重放但不能替换来源',async()=>{
 const owner=randomUUID(),one=await bundle(owner),two=await bundle(owner,'1.1.0')
 const standalone=(await market.import(actor(owner),{kind:'atomic-skill',requestId:randomUUID(),source:{kind:'upload',name:'独立方法'},
  metadata:{id:'method',identity:{namespace:'example',name:'method'},title:'独立方法',version:'1.0.0',categories:[]},files:[file('SKILL.md','# 方法 1.0.0')]})).content
 const targets=[{...target(one),resourceIds:['skill','knowledge']},{...target(two),resourceIds:['skill']},{...target(standalone),resourceIds:['method']}]
 const input={requestId:randomUUID(),targets}
 const [result,replay]=await Promise.all([library.install(owner,input),library.install(owner,{...input,targets:targets.slice().reverse()})])
 assert.deepEqual(result,replay)
 const skills=result.targets.flatMap(group=>group.resources.map(row=>row.entry)).filter(entry=>entry.kind==='skill')
 assert.equal(new Set(skills.filter(entry=>entry.version==='1.0.0').map(entry=>entry.id)).size,1)
 assert.equal(new Set(skills.map(entry=>entry.id)).size,2)
 assert.deepEqual(await counts(owner),{entries:3,receipts:1})
 assert.deepEqual(await library.receipt(owner,{requestId:input.requestId}),result)
 await assert.rejects(library.install(owner,{...input,targets:targets.slice(0,2)}),{code:'teloa/conflict'})
 await assert.rejects(library.receipt(randomUUID(),{requestId:input.requestId}),{code:'teloa/not-found'})
})

test('跨来源批次在后一个来源不可用、属于其他本人或无法写入回执时整体回滚',async()=>{
 const owner=randomUUID(),other=randomUUID(),sources=[await bundle(owner),await bundle(owner,'1.1.0')].sort((a,b)=>a.id.localeCompare(b.id))
 const [first,second]=sources as [typeof sources[number],typeof sources[number]]
 const input={requestId:randomUUID(),targets:[{...target(first),resourceIds:['skill']},{...target(second),resourceIds:['optional']}]}
 await assert.rejects(library.install(owner,input),{code:'teloa/source-unavailable'})
 const foreign=await bundle(other)
 await assert.rejects(library.install(owner,{...input,targets:[input.targets[0]!,{...target(foreign),resourceIds:['skill']}]}),{code:'teloa/forbidden'})
 assert.deepEqual(await counts(owner),{entries:0,receipts:0})
 assert.deepEqual(await counts(other),{entries:0,receipts:0})
 await pool.query(`create function reject_market_library_test_receipt() returns trigger language plpgsql as $$
 begin raise exception 'receipt unavailable'; end $$;
 create trigger reject_market_library_test_receipt before insert on teloa_market_library_receipts
 for each row execute function reject_market_library_test_receipt()`)
 try{
  await assert.rejects(library.install(owner,{...input,targets:[input.targets[0]!,{...target(second),resourceIds:['knowledge']}]}),{code:'teloa/storage-unavailable'})
  assert.deepEqual(await counts(owner),{entries:0,receipts:0})
 }finally{
  await pool.query('drop trigger reject_market_library_test_receipt on teloa_market_library_receipts; drop function reject_market_library_test_receipt()')
 }
})

test('无效模块、摘要变化、外部本人或提交前浏览器撤回使整个批次失败且无部分安装',async()=>{
 const owner=randomUUID(),other=randomUUID(),content=await bundle(owner)
 await assert.rejects(library.install(owner,request(content,['skill','optional'])),{code:'teloa/source-unavailable'})
 await assert.rejects(library.install(owner,{...request(content),contentHash:'0'.repeat(64)}),{code:'teloa/source-unavailable'})
 await assert.rejects(library.install(other,request(content)),{code:'teloa/forbidden'})
 let checks=0
 await assert.rejects(library.install(owner,request(content),()=>{if(++checks===4)throw new WorkError('teloa/forbidden','connection changed')}),{code:'teloa/forbidden'})
 assert.equal(checks,4);assert.deepEqual(await counts(owner),{entries:0,receipts:0})
 assert.deepEqual(await library.list(other,{}),{items:[],nextCursor:null,total:0})
 await assert.rejects(library.receipt(other,{requestId:randomUUID()}),{code:'teloa/not-found'})
})

test('列表在完整集合先筛选再分页，计数和每页不重叠，本人和类型过滤限制游标',async()=>{
 const owner=randomUUID(),other=randomUUID(),one=await bundle(owner),two=await bundle(owner,'1.1.0')
 await library.install(owner,request(one));await library.install(owner,request(two))
 const page=await library.list(owner,{limit:1,kind:'knowledge',query:'100%'});assert.equal(page.total,2);assert.equal(page.items.length,1);assert.ok(page.nextCursor)
 const next=await library.list(owner,{limit:1,kind:'knowledge',query:'100%',cursor:page.nextCursor});assert.equal(next.total,2);assert.equal(next.nextCursor,null);assert.notEqual(page.items[0]?.id,next.items[0]?.id)
 await assert.rejects(library.list(other,{cursor:page.nextCursor}),{code:'teloa/not-found'})
 await assert.rejects(library.list(owner,{cursor:page.nextCursor,kind:'skill'}),{code:'teloa/not-found'})
 assert.equal((await library.list(owner,{query:'example method'})).total,2)
 assert.equal((await library.list(owner,{query:'method'})).total,2)
})

test('旧格式不会自动合并同名资源，也不从已导入内容补造安装；重复初始化保留记录',async()=>{
 const owner=randomUUID(),make=async(text:string)=>(await market.import(actor(owner),{kind:'atomic-skill',requestId:randomUUID(),source:{kind:'upload',name:'旧技能'},metadata:{id:'legacy',title:'同名',version:'1.0.0',categories:[]},files:[file('SKILL.md',text)]})).content
 const one=await make('# 第一份'),two=await make('# 第二份')
 const a=await library.install(owner,request(one,['legacy'])),b=await library.install(owner,request(two,['legacy']))
 assert.notEqual(a.resources[0]!.entry.id,b.resources[0]!.entry.id);assert.equal(a.resources[0]!.entry.identity,undefined)
 await initializeMarketContents(pool)
 assert.equal((await library.list(owner,{})).total,2)
 for(const table of ['teloa_market_library_entries','teloa_market_library_receipts'])await assert.rejects(pool.query(`delete from ${table} where owner_id=$1`,[owner]),{code:'23514'})
})

test('真实客户端与宿主安装回包丢失，重建客户端按持久化原请求恢复并复用同一安装',async()=>{
 const owner=randomUUID(),content=await bundle(owner),handler=createMarketLibraryHandler(owner,async()=>library)
 let saved:string|null=null,lost=true
 const journal={read:()=>saved,write:(value:string)=>{saved=value},clear:()=>{saved=null}}
 const call=async(endpoint:string,payload:unknown)=>{const result=await handler(endpoint,payload);if(endpoint==='market-library/install'&&lost){lost=false;throw Error('response lost')}return result}
 const api=createMarketLibraryApi(call,journal)
 await api.refresh(target(content));await assert.rejects(api.install(target(content),['skill','knowledge']),/response lost/)
 assert.ok(saved);assert.deepEqual(await counts(owner),{entries:2,receipts:1})
 const recovered=createMarketLibraryApi(call,journal);await recovered.retry();assert.equal(saved,null)
 assert.ok((await recovered.refresh(target(content))).items.every(row=>row.installed))
 assert.deepEqual(await counts(owner),{entries:2,receipts:1})
})

test('提交后宿主发现浏览器已断开，保留原批次供本人复核',async()=>{
 const owner=randomUUID(),content=await bundle(owner),next=await bundle(owner,'1.1.0')
 let active=true,raw:string|null=null
 const handler=createMarketLibraryHandler(owner,async()=>({
  inspect:library.inspect.bind(library),list:library.list.bind(library),receipt:library.receipt.bind(library),prepareKnowledge:library.prepareKnowledge.bind(library),
  install:async(...args:Parameters<MarketLibraryService['install']>)=>{
   const result=await library.install(...args);active=false;return result
  },
 }))
 const current=()=>{if(!active)throw new WorkError('teloa/forbidden','browser changed')}
 const journal={read:()=>raw,write:(value:string)=>{raw=value},clear:()=>{raw=null}}
 const api=createMarketLibraryApi(async(endpoint,input)=>{
  try{return await handler(endpoint,input,current)}catch(error){throw Object.assign(error as object,{rejected:true})}
 },journal)
 await assert.rejects(api.installBatch([{...target(content),resourceIds:['skill']},{...target(next),resourceIds:['knowledge']}]),{
  code:'teloa/forbidden',details:{reason:'market-install-result-unconfirmed'},
 })
 assert.ok(raw);assert.deepEqual(await counts(owner),{entries:2,receipts:1})
 const fixed=await library.receipt(owner,{requestId:JSON.parse(raw).requestId})
 const recovered=createMarketLibraryApi(createMarketLibraryHandler(owner,async()=>library),journal)
 assert.deepEqual(await recovered.retry(),fixed)
 assert.equal(raw,null);assert.deepEqual(await counts(owner),{entries:2,receipts:1})
})
