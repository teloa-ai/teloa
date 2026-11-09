import test,{before,after} from 'node:test'
import assert from 'node:assert/strict'
import {randomUUID} from 'node:crypto'
import {PostgreSqlContainer,type StartedPostgreSqlContainer} from '@testcontainers/postgresql'
import {Pool,stopTestContainer} from './postgres-test-lifecycle.ts'
import {initializeTeloaDatabase} from '../src/work/initialize-database.ts'
import {ArtifactPublicationService} from '../src/work/artifact-publications.ts'
import {recordPublicationFixture,recordReference} from './record-publication-fixture.ts'
let pool:Pool,container:StartedPostgreSqlContainer
before(async()=>{container=await new PostgreSqlContainer('postgres:17-alpine').start();pool=new Pool({connectionString:container.getConnectionUri()});await initializeTeloaDatabase(pool)},{timeout:120000})
after(async()=>{await pool?.end();await stopTestContainer(container)})
const request=async(f:Awaited<ReturnType<typeof recordPublicationFixture>>)=>{const p=await f.publications.previewRecord(f.owner,{reference:recordReference(f.record)});return {requestId:randomUUID(),source:p.source,contentHash:p.contentHash,target:{kind:'team' as const,scope:f.scope}}}
test('真实目录混合两种来源，单次批量读取摘要和撤回状态；同时间分页及后来发布不重不漏',async t=>{
 const f=await recordPublicationFixture(pool,t),service=new ArtifactPublicationService(pool,{...f.identity,now:()=>'2026-11-10T00:00:00.000Z'},undefined,f.readRecord),input=await request(f),published=[]
 for(let n=0;n<23;n++)published.push(await service.publish(f.owner,{...input,requestId:randomUUID()}))
 const source={kind:'session' as const,id:f.originSession,scope:f.scope,version:'source-v1',title:'原始调查'},original=await f.artifacts.create(f.owner,{requestId:randomUUID(),source,content:{title:'Batch 100%_目录',sections:[{id:'body',title:'正文',text:'不进入目录的长正文'.repeat(1200)}],snapshotIds:[],note:'固定报告'}}),preview=await service.preview(f.owner,{artifactId:original.artifactId,version:1})
 const artifactCopy=await service.publish(f.owner,{requestId:randomUUID(),source:preview.source,contentHash:preview.contentHash,target:{kind:'project',scope:f.scope,projectId:f.target.id}});published.push(artifactCopy)
 const withdrawn=published[3]!,copy=(await f.artifacts.list(f.owner,{artifactId:withdrawn.artifactId}))[0]!
 await f.artifacts.withdraw(f.owner,{requestId:randomUUID(),artifactId:withdrawn.artifactId,expectedVersion:1,source:copy.source})
 let queries=0;const observed=new Proxy(pool,{get(target,key){if(key==='query')return (...args:unknown[])=>{queries++;return Reflect.apply(target.query,target,args)};return Reflect.get(target,key)}})
 const first=await new ArtifactPublicationService(observed,f.identity).directory(f.owner,{});assert.equal(queries,1);assert.equal(first.items.length,20);assert.ok(first.nextCursor);assert.equal(JSON.stringify(first).includes('不进入目录的长正文'),false);assert.equal(JSON.stringify(first).includes('fields'),false)
 const later=await new ArtifactPublicationService(pool,{...f.identity,now:()=>'2026-11-11T00:00:00.000Z'},undefined,f.readRecord).publish(f.owner,{...input,requestId:randomUUID()})
 const second=await service.directory(f.owner,{cursor:first.nextCursor}),ids=[...first.items,...second.items].map(item=>item.publication.artifactId);assert.equal(second.items.length,4);assert.equal(second.nextCursor,undefined);assert.equal(new Set(ids).size,24);assert.deepEqual(ids,[...published].map(row=>row.artifactId).sort().reverse());assert.equal(ids.includes(later.artifactId),false)
 const available=await service.directory(f.owner,{state:'available',limit:50}),unavailable=await service.directory(f.owner,{state:'withdrawn'});assert.equal(available.items.length,24);assert.equal(unavailable.items.length,1);assert.equal(unavailable.items[0]!.publication.artifactId,withdrawn.artifactId)
 const searched=await service.directory(f.owner,{query:'100%_',source:'artifact',target:'project',scope:f.scope});assert.equal(searched.items.length,1);assert.equal(searched.items[0]!.targetTitle,f.target.title);assert.equal(searched.items[0]!.publication.artifactId,artifactCopy.artifactId)
 assert.equal((await service.directory(f.owner,{query:'100__'})).items.length,0);assert.equal((await service.directory(f.owner,{source:'business-record',target:'team',limit:50})).items.length,24)
})
test('目录游标绑定本人和完整筛选，越界或篡改拒绝；独立本人目录不泄漏其他发布',async t=>{
 const f=await recordPublicationFixture(pool,t),input=await request(f)
 for(let n=0;n<3;n++)await f.publications.publish(f.owner,{...input,requestId:randomUUID()})
 const first=await f.publications.directory(f.owner,{limit:1});assert.ok(first.nextCursor)
 for(const extra of [{scope:f.scope},{limit:2},{state:'available'},{source:'business-record'},{query:'调查'},{target:'team'}])await assert.rejects(f.publications.directory(f.owner,{limit:1,cursor:first.nextCursor,...extra}),{code:'teloa/invalid-input'})
 await assert.rejects(f.publications.directory(randomUUID(),{limit:1,cursor:first.nextCursor}),{code:'teloa/invalid-input'})
 await assert.rejects(f.publications.directory(f.owner,{limit:1,cursor:Buffer.from(JSON.stringify(['bad'])).toString('base64url')}),{code:'teloa/invalid-input'})
 assert.deepEqual((await f.publications.directory(randomUUID(),{})).items,[])
 const second=await f.publications.directory(f.owner,{limit:1,cursor:first.nextCursor});assert.notEqual(second.items[0]!.publication.artifactId,first.items[0]!.publication.artifactId)
})
test('来源和目标后来不可用仍可管理历史发布；目标名称批量读取且不恢复项目成员',async t=>{
 const f=await recordPublicationFixture(pool,t),input=await request(f),publication=await f.publications.publish(f.owner,{...input,target:{kind:'project',scope:f.scope,projectId:f.target.id}})
 await f.members.change(f.owner,{requestId:randomUUID(),projectId:f.target.id,expectedRevision:1,changes:[{roleId:f.role.id,state:'removed'}]})
 await f.projects.edit(f.owner,{projectId:f.target.id,expectedVersion:1,fields:{scope:f.scope,title:'已结束的目标',goal:f.target.goal,state:f.target.state,dueDate:null,links:[],references:[]}})
 await f.projects.edit(f.owner,{projectId:f.target.id,expectedVersion:2,fields:{scope:f.scope,title:'已结束的目标',goal:f.target.goal,state:'archived',dueDate:null,links:[],references:[]}})
 await f.records.archive(f.actor,{requestId:randomUUID(),scope:f.scope,type:'ticket',id:f.record.id,expectedVersion:1})
 const page=await f.publications.directory(f.owner,{target:'project'});assert.equal(page.items.length,1);assert.equal(page.items[0]!.targetTitle,'已结束的目标');assert.equal(page.items[0]!.availability.state,'available')
 await assert.rejects(f.inputs.admitInput(f.owner,{sessionId:f.targetSession,references:[{artifactId:publication.artifactId,version:1}]}),{code:'teloa/forbidden'})
})
test('摘要目录拒绝固定副本或撤回审计损坏，不把异常记录当成正常发布',async t=>{
 const f=await recordPublicationFixture(pool,t),publication=await f.publications.publish(f.owner,await request(f)),id=publication.artifactId,saved=(await f.artifacts.list(f.owner,{artifactId:id}))[0]!
 await assert.rejects(pool.query('update teloa_artifact_versions set source=$3 where owner_id=$1 and artifact_id=$2 and number=1',[f.owner,id,{...saved.source,title:'被错误替换的摘要'}]))
 await f.artifacts.withdraw(f.owner,{requestId:randomUUID(),artifactId:id,expectedVersion:1,source:saved.source})
 const db=await pool.connect(),directory=new ArtifactPublicationService(new Proxy(pool,{get(target,key){return key==='query'?db.query.bind(db):Reflect.get(target,key)}}),f.identity)
 // 仅在回滚事务里绕过存储保护模拟损坏，生产不可变触发器保持启用。
 try{
  await db.query('begin');await db.query("set local session_replication_role='replica'")
  await db.query('update teloa_artifact_versions set source=$3 where owner_id=$1 and artifact_id=$2 and number=1',[f.owner,id,{...saved.source,title:'被错误替换的摘要'}])
  await assert.rejects(directory.directory(f.owner,{}),{code:'teloa/storage-corrupt'})
  await db.query('update teloa_artifact_versions set source=$3 where owner_id=$1 and artifact_id=$2 and number=1',[f.owner,id,saved.source])
  assert.equal((await directory.directory(f.owner,{})).items.length,1)
  await db.query('update teloa_artifact_withdrawals set expected_version=2 where owner_id=$1 and artifact_id=$2',[f.owner,id])
  await assert.rejects(directory.directory(f.owner,{state:'withdrawn'}),{code:'teloa/storage-corrupt'})
 }finally{await db.query('rollback');db.release()}
})
