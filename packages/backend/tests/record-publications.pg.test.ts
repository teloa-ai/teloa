import test,{before,after} from 'node:test'
import assert from 'node:assert/strict'
import {randomUUID} from 'node:crypto'
import {PostgreSqlContainer,type StartedPostgreSqlContainer} from '@testcontainers/postgresql'
import {Pool,stopTestContainer} from './postgres-test-lifecycle.ts'
import {initializeTeloaDatabase} from '../src/work/initialize-database.ts'
import {ArtifactPublicationService} from '../src/work/artifact-publications.ts'
import {ArtifactSnapshotStore} from '../src/work/artifact-snapshots.ts'
import {readArtifactProvenance} from '../src/work/artifact-provenance.ts'
import {readBusinessRecordSources} from '../src/work/business-record-provenance.ts'
import {recordPublicationFile,recordPublicationContent} from '../src/work/record-publication-snapshot.ts'
import {businessObjectSnapshotHash} from '../src/work/business-data.ts'
import {BusinessObjectWorkLinkService} from '../src/work/business-object-work-links.ts'
import {PlanService} from '../src/work/plans.ts'
import {recordPublicationFixture,recordReference} from './record-publication-fixture.ts'
let pool:Pool,container:StartedPostgreSqlContainer
before(async()=>{container=await new PostgreSqlContainer('postgres:17-alpine').start();pool=new Pool({connectionString:container.getConnectionUri()});await initializeTeloaDatabase(pool)},{timeout:120000})
after(async()=>{await pool?.end();await stopTestContainer(container)})
const request=async(f:Awaited<ReturnType<typeof recordPublicationFixture>>,target={kind:'team' as const,scope:f.scope})=>{const preview=await f.publications.previewRecord(f.owner,{reference:recordReference(f.record)});return {requestId:randomUUID(),source:preview.source,contentHash:preview.contentHash,target}}

test('普通关联记录保留全部来源项目，同一员工参加两个项目也不能在单个项目读取混合来源',async t=>{
 const f=await recordPublicationFixture(pool,t),target={scope:f.scope,type:'ticket'},origin={...f.actor,sessionId:f.originSession},other={...f.actor,sessionId:f.targetSession}
 const record=(actor:typeof f.actor,requestId:string,related?:string)=>f.records.create(actor,{...target,requestId,title:'普通关联工单',summary:'',fields:[{name:'status',value:'待处理'},...(related?[{name:'related',value:related}]:[])]})
 const copied=await record(origin,randomUUID(),f.record.id)
 assert.deepEqual(await f.records.get(origin,{...target,id:copied.id}),copied)
 const rejected=randomUUID()
 await assert.rejects(record(other,rejected,f.record.id),{code:'teloa/forbidden'})
 assert.equal(await f.records.receipt(f.actor,{requestId:rejected}),undefined)

 const prepared=await f.runtime.prepare(f.owner,{sessionId:f.targetSession,messageId:randomUUID(),query:'生成目标项目工单'});assert.ok(prepared)
 await f.runtime.recordUsed(f.owner,{manifestId:prepared.manifestId,generation:prepared.binding.generation,promptHash:'b'.repeat(64),stage:'dispatched'})
 const local=await record(other,randomUUID())
 assert.deepEqual(await f.records.get(other,{...target,id:local.id}),local)
 const mixed=await f.records.edit(f.actor,{...target,requestId:randomUUID(),id:local.id,expectedVersion:local.version,fields:[{name:'status',value:'已关联'},{name:'related',value:f.record.id}]})
 assert.deepEqual(await f.records.get(f.actor,{...target,id:mixed.id}),mixed)
 const db=await pool.connect()
 try{assert.deepEqual(new Set((await readBusinessRecordSources(db,f.owner,recordReference(mixed))).projects.map(source=>source.projectId)),new Set([f.origin.id,f.target.id]))}finally{db.release()}
 for(const actor of [origin,other]){
  await assert.rejects(f.records.get(actor,{...target,id:mixed.id}),{code:'teloa/forbidden'})
  assert.ok(!(await f.records.list(actor,{...target,limit:20})).items.some(row=>row.id===mixed.id))
 }
 const source={kind:'session' as const,id:f.originSession,scope:f.scope,version:'原项目工作',title:'工单转报告'}
 const report=await f.artifacts.create(f.owner,{requestId:randomUUID(),source,content:{title:'项目工单报告',sections:[{id:'body',title:'记录字段',text:copied.fields.map(field=>`${field.label} ${field.value}`).join('\n')}],snapshotIds:[],note:'由固定工单转换'}})
 const references=[{artifactId:report.artifactId,version:report.number}],lease=await f.inputs.admitInput(f.owner,{sessionId:f.originSession,references})
 await lease.release()
 await assert.rejects(f.inputs.admitInput(f.owner,{sessionId:f.targetSession,references}),{code:'teloa/forbidden'})
})

test('对象工作摘要的普通保存不能把项目内容写入团队可见结果',async t=>{
 const f=await recordPublicationFixture(pool,t),record=await f.records.create(f.actor,{requestId:randomUUID(),scope:f.scope,type:'ticket',title:'团队可读工单',summary:'',fields:[{name:'status',value:'待处理'}]})
 const links=new BusinessObjectWorkLinkService(pool,f.identity,{authorizeSession:async(_db,actor,scope,sessionId)=>{
  assert.equal(actor.ownerId,f.owner);assert.equal(scope,f.scope);assert.ok(f.actors.has(sessionId))
 }})
 const publish=async(sessionId:string)=>{
  const work=await links.link(f.actor,{requestId:randomUUID(),reference:recordReference(record),sessionId,title:'关联工作'})
  const input={requestId:randomUUID(),workLinkId:work.id,slot:'summary',expectedRevision:0,summary:'已核对记录和资料',state:'completed'}
  const source={sessionId,messageId:randomUUID(),seq:1,fingerprint:'a'.repeat(64)}
  return {work,input,source}
 }
 const restricted=await publish(f.originSession)
 await assert.rejects(links.publish(f.actor,restricted.input,restricted.source),{code:'teloa/forbidden',details:{reason:'output-source-restricted'}})
 assert.deepEqual(await links.results(f.actor,{workLinkId:restricted.work.id}),[])
 assert.equal((await pool.query('select 1 from teloa_business_work_requests where owner_id=$1 and request_id=$2',[f.owner,restricted.input.requestId])).rowCount,0)

 const ordinary=await publish(f.teamSession),saved=await links.publish(f.actor,ordinary.input,ordinary.source)
 assert.deepEqual(await links.results(f.actor,{workLinkId:ordinary.work.id}),[saved])
 assert.deepEqual(await links.publish(f.actor,ordinary.input,ordinary.source),saved)
})

test('会话来源受限时拒绝保存普通计划正文和归档备注，原计划与请求回执保持一致',async t=>{
 const f=await recordPublicationFixture(pool,t),plans=new PlanService(pool,f.identity,undefined,undefined,async(ownerId,sessionId)=>{
  assert.equal(ownerId,f.owner);assert.ok(f.actors.has(sessionId));return {ownerId,sessionId,status:'ready'}
 })
 const management=(sessionId:string)=>({scope:f.scope,sessionId,assertCurrent:async()=>{}})
 const fields={title:'每日核对',goal:'核对已授权资料',dataScope:'当前业务',delivery:'输出核对结果',notificationPolicy:'attention',trigger:{kind:'schedule',cadence:'daily',weekday:1,time:'09:00',timezone:'UTC'}}
 const definition={...fields,scope:f.scope,roleId:f.role.id,expectedRoleVersion:f.role.version},source={kind:'manual',sessionId:f.teamSession}
 const input={requestId:randomUUID(),fields:definition,source},saved=await plans.create(f.owner,input,management(f.teamSession))
 const restricted=management(f.originSession),error={code:'teloa/forbidden',details:{reason:'output-source-restricted'}}
 await assert.rejects(plans.create(f.owner,{...input,requestId:randomUUID(),source:{...source,sessionId:f.originSession}},restricted),error)
 await assert.rejects(plans.create(f.owner,{...input,requestId:randomUUID()},restricted),{code:'teloa/forbidden'})
 const change={planId:saved.id,expectedVersion:saved.version}
 await assert.rejects(plans.change(f.owner,{...change,requestId:randomUUID(),action:'update',expectedConfigVersion:saved.configVersion,fields:{...fields,goal:'写入项目资料'}},restricted),error)
 await assert.rejects(plans.change(f.owner,{...change,requestId:randomUUID(),action:'archive',note:'包含项目资料的归档原因'},restricted),error)
 assert.deepEqual(await plans.get(f.owner,{planId:saved.id}),saved)
 assert.deepEqual(await plans.create(f.owner,input,management(f.teamSession)),saved)
 assert.equal((await pool.query('select count(*)::int n from teloa_plans where owner_id=$1',[f.owner])).rows[0].n,1)
 assert.equal((await pool.query('select 1 from teloa_plan_changes where owner_id=$1',[f.owner])).rowCount,0)
})

test('记录按所选版本发布，原件编辑归档不改副本；完整 JSON 保留字段类型与来源审计',async t=>{
 const f=await recordPublicationFixture(pool,t),input=await request(f)
 await f.records.edit(f.actor,{requestId:randomUUID(),scope:f.scope,type:'ticket',id:f.record.id,expectedVersion:1,title:'第二版工单',fields:[{name:'status',value:'已完成'}]})
 await f.records.archive(f.actor,{requestId:randomUUID(),scope:f.scope,type:'ticket',id:f.record.id,expectedVersion:2})
 const published=await f.publications.publish(f.owner,input),copy=(await f.artifacts.list(f.owner,{artifactId:published.artifactId}))[0]!,file=await new ArtifactSnapshotStore(pool).read(f.owner,copy.content.snapshotIds[0]!)
 assert.equal(copy.source.kind,'publication');assert.deepEqual(JSON.parse(Buffer.from(file.contentBase64,'base64').toString()).record,f.record);assert.deepEqual(JSON.parse(Buffer.from(file.contentBase64,'base64').toString()).record.fields,[{label:'状态',value:'待核对'},{label:'数量',value:12},{label:'已核对',value:false}])
 assert.equal((await f.records.get(f.actor,{scope:f.scope,type:'ticket',id:f.record.id})).version,3)
 const db=await pool.connect();try{assert.deepEqual(await readArtifactProvenance(db,f.owner,{artifactId:published.artifactId,version:1}),{projects:[],parents:[],publication:{artifactId:published.artifactId,target:input.target}});assert.ok((await readBusinessRecordSources(db,f.owner,recordReference(f.record))).projects.length)}finally{db.release()}
 const audit=(await pool.query('select * from teloa_artifact_publications where artifact_id=$1',[published.artifactId])).rows[0];assert.deepEqual(audit.source_record,recordReference(f.record));assert.equal(audit.source_artifact_id,null);assert.deepEqual(audit.original_snapshot,f.record)
 const rebuilt=new ArtifactPublicationService(pool,f.identity,undefined,async()=>{throw Error('重放不能重读原记录')});assert.deepEqual(await rebuilt.publish(f.owner,input),published)
 assert.deepEqual(await rebuilt.list(f.owner,{record:recordReference(f.record)}),[published]);assert.deepEqual(await rebuilt.list(f.owner,{artifactId:published.artifactId}),[published])
 for(const sql of ['update teloa_artifact_publications set original_snapshot=\'{}\' where artifact_id=$1','delete from teloa_artifact_publications where artifact_id=$1','update teloa_artifact_versions set content=\'{}\' where artifact_id=$1'])await assert.rejects(pool.query(sql,[published.artifactId]),/immutable/)
})
test('记录与发布目标各自校验身份；错误摘要、越域、混用来源和已归档目标不留半份发布',async t=>{
 const f=await recordPublicationFixture(pool,t),input=await request(f)
 const before=(await pool.query('select count(*)::int n from teloa_artifact_snapshots where owner_id=$1',[f.owner])).rows[0].n
 await assert.rejects(f.publications.publish(f.owner,{...input,contentHash:'f'.repeat(64)}),{code:'teloa/version-conflict'})
 await assert.rejects(f.publications.previewRecord(randomUUID(),{reference:recordReference(f.record)}))
 await assert.rejects(f.publications.previewRecord(f.owner,{reference:{...recordReference(f.record),snapshotHash:'f'.repeat(64)}}),{code:'teloa/version-conflict'})
 const db=await pool.connect();try{await assert.rejects(f.records.publicationSourceInTransaction(db,{...f.actor,sessionId:f.originSession},recordReference(f.record)),{code:'teloa/forbidden'});await assert.rejects(f.records.publicationSourceInTransaction(db,{...f.actor,scopeIds:[]},recordReference(f.record)),{code:'teloa/forbidden'})}finally{db.release()}
 await f.projects.edit(f.owner,{projectId:f.target.id,expectedVersion:f.target.version,fields:{scope:f.scope,title:f.target.title,goal:f.target.goal,state:'archived',dueDate:null,links:[],references:[]}})
 await assert.rejects(f.publications.publish(f.owner,{...input,target:{kind:'project',scope:f.scope,projectId:f.target.id}}),{code:'teloa/conflict'})
 assert.equal((await pool.query('select count(*)::int n from teloa_artifact_publications where owner_id=$1',[f.owner])).rows[0].n,0);assert.equal((await pool.query('select count(*)::int n from teloa_artifact_snapshots where owner_id=$1',[f.owner])).rows[0].n,before)
})
test('团队发布按目标授权使用；源成员移出仍可读取，普通复制和业务记录派生随发布撤回停止',async t=>{
 const f=await recordPublicationFixture(pool,t),published=await f.publications.publish(f.owner,await request(f)),copy=(await f.artifacts.list(f.owner,{artifactId:published.artifactId}))[0]!
 await assert.rejects(f.records.get({...f.actor,sessionId:f.teamSession},{scope:f.scope,type:'ticket',id:f.record.id}),{code:'teloa/forbidden'})
 await f.members.change(f.owner,{requestId:randomUUID(),projectId:f.origin.id,expectedRevision:1,changes:[{roleId:f.role.id,state:'removed'}]})
 const lease=await f.inputs.admitInput(f.owner,{sessionId:f.teamSession,references:[{artifactId:copy.artifactId,version:1}]});await lease.release()
 const source={kind:'session' as const,id:f.teamSession,scope:f.scope,version:'team-copy',title:'发布后续分析'},derived=await f.artifacts.create(f.owner,{requestId:randomUUID(),source,content:{...copy.content,title:'发布版的普通复制'}})
 const record=await f.records.create({...f.actor,sessionId:f.teamSession},{requestId:randomUUID(),scope:f.scope,type:'ticket',title:'基于发布版的工单',summary:'',fields:[{name:'status',value:'待处理'}]})
 await f.artifacts.withdraw(f.owner,{requestId:randomUUID(),artifactId:copy.artifactId,expectedVersion:1,source:copy.source})
 await assert.rejects(f.inputs.admitInput(f.owner,{sessionId:f.teamSession,references:[{artifactId:derived.artifactId,version:1}]}),{code:'teloa/source-unavailable'})
 await assert.rejects(f.records.get({...f.actor,sessionId:f.teamSession},{scope:f.scope,type:'ticket',id:record.id}),{code:'teloa/source-unavailable'})
 assert.equal((await f.records.get(f.actor,{scope:f.scope,type:'ticket',id:f.record.id})).title,f.record.title)
 assert.equal((await f.artifacts.list(f.owner,{artifactId:copy.artifactId}))[0]!.content.snapshotIds[0],copy.content.snapshotIds[0])
})
test('同一记录发布请求并发只生成一份副本；事务后段失败不遗留快照并可原请求重试',async t=>{
 const f=await recordPublicationFixture(pool,t),input=await request(f),broken=new ArtifactPublicationService(pool,{...f.identity,id:()=>{throw Error('故障点')}},undefined,f.readRecord)
 await assert.rejects(broken.publish(f.owner,input),/故障点/)
 for(const table of ['teloa_artifacts','teloa_artifact_snapshots','teloa_artifact_publications'])assert.equal((await pool.query('select count(*)::int n from '+table+' where owner_id=$1',[f.owner])).rows[0].n,0)
 const results=await Promise.all(Array.from({length:5},()=>f.publications.publish(f.owner,input)));assert.equal(new Set(results.map(p=>p.artifactId)).size,1)
 assert.equal((await f.publications.list(f.owner,{record:recordReference(f.record)})).length,1)
 await assert.rejects(f.publications.publish(f.owner,{...input,target:{kind:'project',scope:f.scope,projectId:f.target.id}}),{code:'teloa/conflict'})
})
test('发布前撤回父成果阻止新发布；已准入发布与撤回串行，完成副本及原请求重放独立保留',async t=>{
 const f=await recordPublicationFixture(pool,t),source={kind:'session' as const,id:f.originSession,scope:f.scope,version:'source-v1',title:'来源报告'}
 const parent=await f.artifacts.create(f.owner,{requestId:randomUUID(),source,content:{title:'原始证据',sections:[{id:'body',title:'正文',text:'来源正文'}],snapshotIds:[],note:'保留来源'}})
 const lease=await f.inputs.admitInput(f.owner,{sessionId:f.originSession,references:[{artifactId:parent.artifactId,version:1}]});await lease.release()
 const record=await f.records.create({...f.actor,sessionId:f.originSession},{requestId:randomUUID(),scope:f.scope,type:'ticket',title:'来源派生工单',summary:'固定来源',fields:[{name:'status',value:'待处理'}]})
 const ref=recordReference(record),preview=await f.publications.previewRecord(f.owner,{reference:ref}),input={requestId:randomUUID(),source:preview.source,contentHash:preview.contentHash,target:{kind:'team' as const,scope:f.scope}}
 let admitted!:()=>void,release!:()=>void;const ready=new Promise<void>(resolve=>admitted=resolve),gate=new Promise<void>(resolve=>release=resolve);t.after(()=>release())
 const service=new ArtifactPublicationService(pool,f.identity,undefined,async(db,owner,reference)=>{const result=await f.readRecord(db,owner,reference);admitted();await gate;return result})
 const publishing=service.publish(f.owner,input);await ready
 let withdrawn=false;const withdrawing=f.artifacts.withdraw(f.owner,{requestId:randomUUID(),artifactId:parent.artifactId,expectedVersion:1,source}).then(value=>{withdrawn=true;return value})
 const until=Date.now()+3000;let waiting=false
 while(Date.now()<until){waiting=!!(await pool.query("select 1 from pg_stat_activity where wait_event_type='Lock' and query like '%teloa_artifacts%' limit 1")).rowCount;if(waiting)break;await new Promise(resolve=>setTimeout(resolve,10))}
 assert.equal(waiting,true,'撤回必须等待来源共享锁');assert.equal(withdrawn,false);release()
 const published=await publishing;await withdrawing
 assert.deepEqual(await f.publications.publish(f.owner,input),published)
 await assert.rejects(f.publications.publish(f.owner,{...input,requestId:randomUUID()}),{code:'teloa/source-unavailable'})
 await assert.rejects(f.publications.previewRecord(f.owner,{reference:ref}),{code:'teloa/source-unavailable'})
 const allowed=await f.inputs.admitInput(f.owner,{sessionId:f.teamSession,references:[{artifactId:published.artifactId,version:1}]});await allowed.release()
 assert.equal((await f.publications.list(f.owner,{record:ref})).length,1)
})
test('记录发布到项目后只按目标成员资格读取，不授予团队其他会话项目权限',async t=>{
 const f=await recordPublicationFixture(pool,t),input=await request(f),published=await f.publications.publish(f.owner,{...input,target:{kind:'project',scope:f.scope,projectId:f.target.id}})
 const lease=await f.inputs.admitInput(f.owner,{sessionId:f.targetSession,references:[{artifactId:published.artifactId,version:1}]});await lease.release()
 await assert.rejects(f.inputs.admitInput(f.owner,{sessionId:f.teamSession,references:[{artifactId:published.artifactId,version:1}]}),{code:'teloa/forbidden'})
 await f.members.change(f.owner,{requestId:randomUUID(),projectId:f.target.id,expectedRevision:1,changes:[{roleId:f.role.id,state:'removed'}]})
 await assert.rejects(f.inputs.admitInput(f.owner,{sessionId:f.targetSession,references:[{artifactId:published.artifactId,version:1}]}),{code:'teloa/forbidden'})
 assert.equal((await f.artifacts.list(f.owner,{artifactId:published.artifactId})).length,1)
})
test('关系字段只发布原始引用，不展开关联记录内容或连带生成发布副本',async t=>{
 const f=await recordPublicationFixture(pool,t),linked=await f.records.create(f.actor,{requestId:randomUUID(),scope:f.scope,type:'ticket',title:'关联记录的独立标题',summary:'不得连带公开的关联记录正文',fields:[{name:'status',value:'仅关联记录可见'}]})
 const record=await f.records.create(f.actor,{requestId:randomUUID(),scope:f.scope,type:'ticket',title:'包含关系的工单',summary:'只发布本记录',fields:[{name:'status',value:'待处理'},{name:'related',value:linked.id}]}),preview=await f.publications.previewRecord(f.owner,{reference:recordReference(record)})
 await f.records.edit(f.actor,{requestId:randomUUID(),scope:f.scope,type:'ticket',id:linked.id,expectedVersion:1,summary:'关联记录修改后仍不带入发布',fields:[{name:'status',value:'关联记录已修改'}]})
 const published=await f.publications.publish(f.owner,{requestId:randomUUID(),source:preview.source,contentHash:preview.contentHash,target:{kind:'team',scope:f.scope}}),copy=(await f.artifacts.list(f.owner,{artifactId:published.artifactId}))[0]!,file=await new ArtifactSnapshotStore(pool).read(f.owner,copy.content.snapshotIds[0]!)
 const text=Buffer.from(file.contentBase64,'base64').toString();assert.deepEqual(JSON.parse(text).record,record);assert.equal(JSON.parse(text).record.fields.find((field:{label:string})=>field.label==='关联工单').value,linked.id)
 assert.equal(text.includes(linked.summary),false);assert.equal(JSON.stringify(copy.content).includes(linked.title),false);assert.deepEqual(await f.publications.list(f.owner,{record:recordReference(linked)}),[])
})
test('完整字段快照超出正文展示限额时不丢数据，明确提示下载完整文件',async()=>{
 const original={scope:'SOC',type:'ticket',id:'record-large',version:1,title:'长'.repeat(240),source:'本地记录',observedAt:'2026-11-09T00:00:00.000Z',receivedAt:'2026-11-09T00:00:00.000Z',quality:'complete' as const,summary:'完整字段保留',fields:Array.from({length:50},(_,n)=>({label:'字段'+n,value:'长'.repeat(2000)}))},record={...original,snapshotHash:businessObjectSnapshotHash(original)},content=recordPublicationContent(record),file=recordPublicationFile(record)
 assert.ok(content.sections.reduce((n,s)=>n+s.text.length,0)<=64000);assert.match(content.sections.at(-1)!.text,/全部 50/);assert.deepEqual(JSON.parse(Buffer.from(file.contentBase64,'base64').toString()).record,record)
})
