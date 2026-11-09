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
import {recordPublicationFixture,recordReference} from './record-publication-fixture.ts'
let pool:Pool,container:StartedPostgreSqlContainer
before(async()=>{container=await new PostgreSqlContainer('postgres:17-alpine').start();pool=new Pool({connectionString:container.getConnectionUri()});await initializeTeloaDatabase(pool)},{timeout:120000})
after(async()=>{await pool?.end();await stopTestContainer(container)})
const request=async(f:Awaited<ReturnType<typeof recordPublicationFixture>>,target={kind:'team' as const,scope:f.scope})=>{const preview=await f.publications.previewRecord(f.owner,{reference:recordReference(f.record)});return {requestId:randomUUID(),source:preview.source,contentHash:preview.contentHash,target}}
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
