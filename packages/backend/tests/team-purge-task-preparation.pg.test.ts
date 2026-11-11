import test,{before,after} from 'node:test'
import assert from 'node:assert/strict'
import {randomUUID} from 'node:crypto'
import {PostgreSqlContainer,type StartedPostgreSqlContainer} from '@testcontainers/postgresql'
import {Pool,stopTestContainer} from './postgres-test-lifecycle.ts'
import {useLocalContainerRuntime} from './testcontainers-env.ts'
import {initializeTeloaDatabase} from '../src/work/initialize-database.ts'
import {BusinessSpaceService} from '../src/work/business-spaces.ts'
import {MarketContentStore} from '../src/market/content-store.ts'
import {IndustryLoadService} from '../src/work/industry-loads.ts'
import {createIndustryLoadSource} from '../src/work/industry-load-source.ts'
import {TaskService} from '../src/work/tasks.ts'
import {TaskTransitions} from '../src/work/task-transitions.ts'
import {ArtifactService} from '../src/work/artifacts.ts'
import {taskArtifactSource} from '../src/work/artifact-task-source.ts'
import {MethodReuseService} from '../src/work/method-reuse.ts'
import {PageCreateDraftService} from '../src/work/page-create-drafts.ts'
import {prepareTeamPurgeTaskRecords} from '../src/work/team-purge-task-preparation.ts'
import {TeamPurgeManifestStore,teamPurgeManifestCommand} from '../src/work/team-purge-manifests.ts'
import {TeamPurgeCommandService} from '../src/work/team-purge-commands.ts'
import {applicationPackage} from './fixtures/application-package.ts'
import {WorkError,readPageCreateAtomicSkillDraft} from '@teloa/contract'
import type {WorkAccessLease} from '../src/work/work-access.ts'

let pool:Pool,container:StartedPostgreSqlContainer
const identity={id:randomUUID,now:()=>new Date().toISOString()},seal=Object.freeze({assertCurrent(){return undefined}}),signal=()=>new AbortController().signal
before(async()=>{useLocalContainerRuntime();container=await new PostgreSqlContainer('postgres:17-alpine').start();pool=new Pool({connectionString:container.getConnectionUri()});await initializeTeloaDatabase(pool)},{timeout:120000})
after(async()=>{await pool?.end();await stopTestContainer(container)})

/** 团队导入、任务创建／编辑／结项、方法复用和归档均走真实服务；当前本人许可及生成的 Skill 正文为明确夹具。 */
async function fixture(){
 const ownerId=randomUUID(),scope='task-purge',actor={ownerId,scopeIds:[scope]},space=await new BusinessSpaceService(pool,identity).ensurePersonal(ownerId)
 const market=new MarketContentStore(pool,identity),loads=new IndustryLoadService(pool,identity,createIndustryLoadSource(market)),pack=applicationPackage({packageId:scope,skill:false})
 const imported=await market.import({ownerId,kind:'human'},{kind:'industry-template',requestId:randomUUID(),source:{kind:'upload',name:'任务清除'},manifestPath:'teloa.json',files:[...pack.files.filter(f=>f.path!=='teloa.json'),{path:'teloa.json',bytes:Buffer.from(JSON.stringify({...pack.manifest,purpose:'team',scope}))}]})
 const load=await loads.create(ownerId,{requestId:randomUUID(),contentId:imported.content.id,contentHash:imported.content.hash,target:{kind:'existing',spaceId:space.id,expectedVersion:space.version}})
 const tasks=new TaskService(pool,identity),transitions=new TaskTransitions(pool,identity)
 const create=(s=scope)=>tasks.create(ownerId,{requestId:randomUUID(),fields:{title:'不可泄漏的任务标题',goal:'不可泄漏的工作目标',scope:s}})
 const cancel=(task:{id:string;version:number})=>transitions.change(ownerId,{requestId:randomUUID(),taskId:task.id,expectedVersion:task.version,action:'cancel'})
 const artifacts=new ArtifactService(pool,identity,async(_owner,source)=>({source:await taskArtifactSource(pool,ownerId,source.id,false),sessionIds:[]}))
 const complete=async(task:{id:string;version:number})=>{
  const running=await transitions.change(ownerId,{requestId:randomUUID(),taskId:task.id,expectedVersion:task.version,action:'start'}),source=await taskArtifactSource(pool,ownerId,task.id,false)
  const artifact=await artifacts.create(ownerId,{requestId:randomUUID(),source,content:{title:'不可泄漏的结项成果',sections:[{id:'body',title:'步骤',text:'不可泄漏的内容'}],snapshotIds:[],note:'不可泄漏的说明'}})
  const completed=await transitions.change(ownerId,{requestId:randomUUID(),taskId:task.id,expectedVersion:running.version,action:'complete',artifact:{id:artifact.artifactId,version:artifact.number},note:'本人认可'})
  return {artifact,completed}
 }
 const reuse=async(artifactId:string)=>{
  const drafts=new PageCreateDraftService(pool,identity,{skill:readPageCreateAtomicSkillDraft}),service=new MethodReuseService(pool,identity,{artifacts,drafts,assertSourceCurrent:async()=>{throw Error('结项沿固定回执核验')},readAcceptedMessage:async()=>{throw Error('人工结项已认可')},prepareBody:async()=>({id:'review-method',title:'不可泄漏的方法',version:'1.0.0',categories:[],files:[{path:'SKILL.md',base64:Buffer.from('---\nname: review-method\ndescription: Check the supplied evidence.\n---\n核对输入，保留未知。').toString('base64')}]})})
  const {source}=await service.readSource(ownerId,{artifactId});return service.prepareMethodReuse(ownerId,{requestId:randomUUID(),source,target:'skill'})
 }
 const archiveRequestId=randomUUID(),archive=()=>loads.unload(ownerId,{requestId:archiveRequestId,loadId:load.id,expectedMappingHash:load.mappingHash})
 const input={scope,archiveRequestId},prepare=(db=pool,lease:WorkAccessLease=seal,s=signal())=>prepareTeamPurgeTaskRecords(db,actor,input,lease,s)
 return {ownerId,scope,actor,input,tasks,transitions,create,cancel,complete,reuse,archive,prepare,archiveRequestId}
}
function observe(callback:(sql:string)=>void|Promise<void>):Pool{return new Proxy(pool,{get(target,key,receiver){
 if(key==='connect')return async()=>{const db=await target.connect();return new Proxy(db,{get(client,name,r){if(name==='query')return async(...args:unknown[])=>{const result=await Reflect.apply(client.query,client,args);await callback(String(args[0]));return result};const value=Reflect.get(client,name,r);return typeof value==='function'?value.bind(client):value}})}
 const value=Reflect.get(target,key,receiver);return typeof value==='function'?value.bind(target):value
}})}

test('真实任务全部台账与来源依赖分开准备，不把成果、草稿或外部工作自动列为删除',async()=>{
 const f=await fixture(),initial=await f.create(),edited=await f.tasks.edit(f.ownerId,{taskId:initial.id,expectedVersion:1,fields:{goal:'不可泄漏的新目标'}})
 const configured=await f.tasks.configure(f.ownerId,{requestId:randomUUID(),taskId:initial.id,expectedVersion:edited.version,fields:{title:'不可泄漏的新标题'}})
 const {artifact,completed}=await f.complete(configured),draft=await f.reuse(artifact.artifactId),cancelled=await f.cancel(await f.create()),foreign=await f.cancel(await f.create('general'))
 assert.equal((await f.archive()).status,'unloaded');const result=await f.prepare()
 assert.equal(result.area,'task-records');assert.deepEqual(result.blockedBy,[]);assert.deepEqual(result.taskIds,[initial.id,cancelled.id].sort())
 for(const table of ['teloa_tasks','teloa_task_edits','teloa_task_configuration_requests','teloa_task_transitions','teloa_task_completions'])assert.ok(result.rows.some(row=>row.table===table),table)
 assert.ok(result.rows.every(row=>row.action==='purge'));assert.ok(Object.isFrozen(result)&&Object.isFrozen(result.dependencies))
 assert.ok(result.dependencies.some(row=>row.table==='teloa_artifact_versions'&&row.key.artifact_id===artifact.artifactId&&row.taskIds.includes(initial.id)))
 const method=result.dependencies.filter(row=>row.table==='teloa_method_reuse_requests');assert.equal(method.length,1);assert.deepEqual(method[0]!.taskIds,[initial.id],'来源和人工认可同指任务时只记一个依赖')
 assert.ok(!result.rows.some(row=>row.table==='teloa_artifact_versions'||row.table==='teloa_method_reuse_requests'||row.table==='teloa_page_create_drafts'))
 assert.ok(!JSON.stringify(result).includes('不可泄漏'));assert.ok(!JSON.stringify(result).includes(foreign.id))
 assert.equal((await pool.query('select state from teloa_tasks where id=$1',[completed.id])).rows[0].state,'completed')
 assert.equal((await pool.query('select status from teloa_page_create_drafts where id=$1',[draft.id])).rows[0].status,'draft','准备不删除来源账本或草稿')
 const manifest=await new TeamPurgeManifestStore(pool,identity).save(f.actor,{schema:'teloa.team-purge-manifest/v1',ownerId:f.ownerId,requestId:randomUUID(),...f.input,impactHash:'a'.repeat(64),database:{evidenceHash:result.evidenceHash,blockedBy:result.blockedBy,rows:result.rows},native:{evidenceHash:'b'.repeat(64),blockedBy:[],sessions:[]},files:{evidenceHash:'c'.repeat(64),blockedBy:[],items:[]}})
 assert.equal(manifest.body.database.rows.length,result.rows.length)
})

test('空团队不扫描任务附表和外部正文；多任务仍只做一次台账查询和一次依赖查询',async()=>{
 const empty=await fixture();await empty.archive();const queries:string[]=[]
 assert.deepEqual((await empty.prepare(observe(sql=>{queries.push(sql)}))).taskIds,[])
 assert.ok(!queries.some(sql=>sql.startsWith('with facts as')||sql.includes('pg_constraint')))
 const f=await fixture();await f.cancel(await f.create());await f.cancel(await f.create());await f.archive();queries.length=0
 assert.equal((await f.prepare(observe(sql=>{queries.push(sql)}))).taskIds.length,2)
 assert.equal(queries.filter(sql=>sql.startsWith('with facts as')).length,2)
})

test('本人及原归档必须匹配，准备过程撤权或取消不返回清单且连接可复用',async()=>{
 const f=await fixture();await f.cancel(await f.create());await assert.rejects(f.prepare(),{code:'teloa/version-conflict'});await f.archive()
 await assert.rejects(prepareTeamPurgeTaskRecords(pool,{...f.actor,scopeIds:[]},f.input,seal,signal()),{code:'teloa/forbidden'})
 await assert.rejects(prepareTeamPurgeTaskRecords(pool,{...f.actor,ownerId:randomUUID()},f.input,seal,signal()),{code:'teloa/version-conflict'})
 await assert.rejects(prepareTeamPurgeTaskRecords(pool,f.actor,{...f.input,archiveRequestId:randomUUID()},seal,signal()),{code:'teloa/version-conflict'})
 await assert.rejects(f.prepare(pool,{assertCurrent:async()=>undefined} as never),{code:'teloa/forbidden'})
 for(const cancelled of [false,true]){
  let valid=true;const controller=new AbortController(),db=observe(sql=>{if(sql.startsWith('with facts as')){if(cancelled)controller.abort(Error('cancelled'));else valid=false}})
  await assert.rejects(f.prepare(db,{assertCurrent(){if(!valid)throw new WorkError('teloa/forbidden','撤权')}},controller.signal),cancelled?/cancelled/:{code:'teloa/forbidden'})
 }
 assert.equal((await f.prepare()).taskIds.length,1)
})

test('归档事实与实际任务状态不一致时明确阻塞，不把未结束任务作为可执行清单',async()=>{
 const f=await fixture(),task=await f.create();assert.equal((await f.archive()).status,'active')
 // 明确模拟不一致存储，不能把 SQL 注入归档状态算作实际归档验收。
 await pool.query("update teloa_team_work_gates set state='archived' where owner_id=$1 and scope=$2",[f.ownerId,f.scope])
 const result=await f.prepare();assert.deepEqual(result.blockedBy,['active-writer']);assert.deepEqual(result.taskIds,[task.id])
})

for(const kind of ['current','original','history','owner'] as const)test(`发现 ${kind} 归属不一致时不给出截断或跨团队删除集合`,async()=>{
 const f=await fixture(),task=await f.cancel(await f.create());await f.archive()
 if(kind==='current')await pool.query("update teloa_tasks set definition=jsonb_set(definition,'{scope}','\"general\"') where id=$1",[task.id])
 if(kind==='original')await pool.query("update teloa_tasks set request_spec=jsonb_set(request_spec,'{fields,scope}','\"general\"') where id=$1",[task.id])
 if(kind==='history')await pool.query("update teloa_task_transitions set result=jsonb_set(result,'{definition,scope}','\"general\"') where owner_id=$1 and task_id=$2",[f.ownerId,task.id])
 if(kind==='owner')await pool.query('insert into teloa_task_configuration_requests select $1,$2,task_id,request_spec,result from teloa_task_transitions where owner_id=$3 and task_id=$4',[randomUUID(),randomUUID(),f.ownerId,task.id])
 const result=await f.prepare();assert.deepEqual(result.blockedBy,['unknown-reference']);assert.deepEqual(result.rows,[]);assert.deepEqual(result.dependencies,[])
})

test('新增入站引用、级联及缺失已知外键都必须重新适配',async()=>{
 const f=await fixture();await f.cancel(await f.create());await f.archive()
 await pool.query('create table task_purge_unknown(id uuid primary key,task_id uuid references teloa_tasks(id) on delete cascade)')
 try{assert.deepEqual((await f.prepare()).blockedBy,['unknown-reference'])}finally{await pool.query('drop table task_purge_unknown')}
 await pool.query('alter table teloa_task_edits drop constraint teloa_task_edits_task_id_fkey')
 try{assert.deepEqual((await f.prepare()).blockedBy,['unknown-reference'])}finally{await pool.query('alter table teloa_task_edits add constraint teloa_task_edits_task_id_fkey foreign key(task_id) references teloa_tasks(id)')}
 assert.deepEqual((await f.prepare()).blockedBy,[])
})

test('没有外键的新任务引用列也不能被静默漏掉',async()=>{
 const f=await fixture();await f.cancel(await f.create());await f.archive()
 await pool.query('create table task_purge_unconstrained(id uuid primary key,task_id uuid)')
 try{assert.deepEqual((await f.prepare()).blockedBy,['unknown-reference'])}finally{await pool.query('drop table task_purge_unconstrained')}
 assert.deepEqual((await f.prepare()).blockedBy,[])
})

test('读取在同一只读可重复读快照内完成，之后的存储变化只影响下一次准备',async()=>{
 const f=await fixture(),task=await f.cancel(await f.create());await f.archive();const before=await f.prepare();let changed=false
 const db=observe(async sql=>{if(!changed&&sql.startsWith('select p.id,p.state')){changed=true;await pool.query("update teloa_tasks set definition=jsonb_set(definition,'{title}','\"并发变化\"') where id=$1",[task.id])}})
 assert.deepEqual(await f.prepare(db),before);assert.equal(changed,true);assert.notEqual((await f.prepare()).evidenceHash,before.evidenceHash)
})

test('任务数量和台账数量分别受限，超限不返回截断清单或继续扫描后续依赖',async()=>{
 for(const kind of ['tasks','rows'] as const){
  const f=await fixture(),task=await f.cancel(await f.create());await f.archive()
  // 只为数量边界造表内记录，不将这些 SQL 克隆当作合法任务创建／归档流程。
  if(kind==='tasks')await pool.query(`insert into teloa_tasks(id,owner_id,request_id,request_spec,definition,version,state,created_at,updated_at)
   select gen_random_uuid(),owner_id,gen_random_uuid(),request_spec,definition,version,state,created_at,updated_at from teloa_tasks cross join generate_series(1,10000) where id=$1`,[task.id])
  else await pool.query(`insert into teloa_task_transitions select owner_id,gen_random_uuid(),task_id,request_spec,result,created_at from teloa_task_transitions cross join generate_series(1,10000) where task_id=$1`,[task.id])
  const queries:string[]=[],result=await f.prepare(observe(sql=>{queries.push(sql)}))
  assert.deepEqual(result.blockedBy,['limit']);assert.deepEqual(result.rows,[]);assert.deepEqual(result.taskIds,[])
  assert.equal(queries.filter(sql=>sql.startsWith('with facts as')).length,kind==='tasks'?0:1)
 }
})

test('清除保留后不能重建准备清单；取消保留后仍按原归档身份重新准备',async()=>{
 const f=await fixture();await f.cancel(await f.create());await f.archive();const result=await f.prepare()
 const manifest=await new TeamPurgeManifestStore(pool,identity).save(f.actor,{schema:'teloa.team-purge-manifest/v1',ownerId:f.ownerId,requestId:randomUUID(),...f.input,impactHash:'a'.repeat(64),database:{evidenceHash:result.evidenceHash,blockedBy:[],rows:result.rows},native:{evidenceHash:'b'.repeat(64),blockedBy:[],sessions:[]},files:{evidenceHash:'c'.repeat(64),blockedBy:[],items:[]}})
 // 全局清单／本人许可为明确替身，此处只核对已有命令的准备冻结，不作为完整清除可执行证明。
 const commands=new TeamPurgeCommandService(pool,identity,{authorize:async()=>seal,verifyManifest:async()=>seal}),request=teamPurgeManifestCommand(manifest)
 await commands.reserve(f.actor,request);await assert.rejects(f.prepare(),{code:'teloa/conflict',details:{scope:f.scope,reason:'team-purge-reserved'}})
 await commands.cancel(f.actor,request);assert.equal((await f.prepare()).evidenceHash,result.evidenceHash)
})
