import type {Pool,PoolClient} from 'pg'
import {createHash} from 'node:crypto'
import {WorkError,artifactInput,isResourceSpec,projectRuntimeUuid,projectRuntimeVersion,projectRuntimeSession,type ResourceSpec} from '@teloa/contract'
import {assertFixedRunKnowledgeReadInTransaction,type FixedRunKnowledgeRead} from '../capabilities/fixed-run-knowledge-read.ts'
import {assertDerivedKnowledgeSources} from './derived-knowledge-sources.ts'
import {artifactPurgeDeleteAdmission} from './team-purge-database-admission.ts'

type Db=Pick<PoolClient,'query'>
export type DerivedResourceSource=ResourceSpec&{id:string;version:number;kind?:'knowledge'}
export type DerivedResourceTarget={scope:string;scopes?:readonly string[];ids?:readonly string[];fixedKnowledgeRead?:FixedRunKnowledgeRead}
const corrupt=()=>new WorkError('teloa/storage-corrupt','派生内容的固定资料来源不完整。')
const unavailable=()=>new WorkError('teloa/source-unavailable','派生内容使用的资料已不可用，请核对原资料。')
const denied=()=>new WorkError('teloa/forbidden','当前工作未获准使用派生内容的原资料。')
export function readDerivedResourceSource(value:unknown):DerivedResourceSource{
 try{
  const row=artifactInput(value,['id','version','title','sourceId','sourceVersion','scopeIds','kind'])
  const id=projectRuntimeUuid(row.id),version=projectRuntimeVersion(row.version,1),kind=row.kind
  if(!isResourceSpec(row))throw corrupt()
  if(kind!==undefined&&(kind!=='knowledge'||row.sourceId!=='knowledge_'+id||!/^[a-f0-9]{64}$/.test(row.sourceVersion)))throw corrupt()
  return {id,version,title:row.title,sourceId:row.sourceId,sourceVersion:row.sourceVersion,scopeIds:[...row.scopeIds].sort(),...(kind==='knowledge'?{kind:'knowledge' as const}:{})}
 }catch{throw corrupt()}
}
export function uniqueDerivedResources(values:readonly DerivedResourceSource[]):DerivedResourceSource[]{
 const result=new Map<string,DerivedResourceSource>()
 for(const value of values){const ref=readDerivedResourceSource(value);result.set(JSON.stringify(ref),ref)}
 if(result.size>4096)throw new WorkError('teloa/conflict','派生内容的资料来源过多，请缩小本次工作范围。')
 return [...result.entries()].sort(([left],[right])=>left.localeCompare(right)).map(([,ref])=>ref)
}
/** 只登记实际提供的正文/摘录；资料目录和本人历史查看不产生模型输入。 */
export async function initializeDerivedResourceSources(pool:Pool){await pool.query(`
 create table if not exists teloa_derived_resource_inputs(
  owner_id text not null,session_id text not null,resource_id uuid not null,resource_version integer not null,
  source_version text not null,resource jsonb not null,created_at timestamptz not null,
  primary key(owner_id,session_id,resource_id,resource_version,source_version)
 );
 create table if not exists teloa_derived_resource_receipts(owner_id text not null,read_id uuid not null,primary key(owner_id,read_id));
 create or replace function teloa_reject_resource_input_mutation() returns trigger language plpgsql as $$ begin
  ${artifactPurgeDeleteAdmission(['owner_id','session_id','resource_id','resource_version','source_version'])}
  raise exception 'resource inputs are immutable'; end $$;
 drop trigger if exists teloa_derived_resource_inputs_immutable on teloa_derived_resource_inputs;
 create trigger teloa_derived_resource_inputs_immutable before update or delete on teloa_derived_resource_inputs for each row execute function teloa_reject_resource_input_mutation();
`)
 if(!(await pool.query("select to_regclass('teloa_resource_reads') is not null and to_regclass('teloa_message_snapshots') is not null present")).rows[0]?.present)return
 // 已有成功引用只按原读取时间补记一次。最终外发仅查询摘要，不反复读取历史全文。
 const db=await pool.connect()
 try{
  await db.query('begin');await db.query("select pg_advisory_xact_lock(hashtextextended('teloa/derived-resource-receipts/v1',0))")
  await db.query(`declare teloa_resource_receipts no scroll cursor for select r.id,r.result,r.created_at,s.owner_id,s.session_id
   from teloa_resource_reads r join teloa_message_snapshots s on s.id=r.snapshot_id
   where r.outcome='provided' and not exists(select 1 from teloa_derived_resource_receipts done where done.owner_id=s.owner_id and done.read_id=r.id)
   order by r.created_at,r.id`)
  for(;;){const rows=(await db.query('fetch forward 100 from teloa_resource_receipts')).rows;if(!rows.length)break
   for(const row of rows){
    if(!Array.isArray(row.result?.contents)||!(row.created_at instanceof Date))throw corrupt()
    const refs=row.result.contents.map((content:unknown)=>{const row=artifactInput(content,['id','version','title','sourceId','sourceVersion','scopeIds','text']);if(typeof row.text!=='string'||createHash('sha256').update(row.text).digest('hex')!==row.sourceVersion)throw corrupt();const {text:_text,...ref}=row;return readDerivedResourceSource(ref)})
    await bindDerivedResourceInputs(db,row.owner_id,row.session_id,refs,row.created_at.toISOString())
    await db.query('insert into teloa_derived_resource_receipts values($1,$2)',[row.owner_id,row.id])
   }
  }
  await db.query('close teloa_resource_receipts');await db.query('commit')
 }catch(error){await db.query('rollback');throw error}finally{db.release()}
}
export async function bindDerivedResourceInputs(db:Db,owner:string,sessionId:string,references:readonly DerivedResourceSource[],at:string):Promise<void>{
 projectRuntimeSession(sessionId)
 const refs=uniqueDerivedResources(references);if(!refs.length)return
 const fixed=JSON.stringify(refs)
 // 多份资料和重复组装固定为两次访问，不为每份正文单独往返数据库。
 await db.query(`insert into teloa_derived_resource_inputs
  select $1,$2,(value->>'id')::uuid,(value->>'version')::integer,value->>'sourceVersion',value,$4::timestamptz
  from jsonb_array_elements($3::jsonb) item(value) on conflict do nothing`,[owner,sessionId,fixed,at])
 // 独立语句能看见刚结束的并发冲突写入；不能在同一 CTE 的旧快照里漏掉它。
 const row=(await db.query(`select count(*)::integer total,bool_and(stored.resource=expected.value) same
  from jsonb_array_elements($3::jsonb) expected(value) join teloa_derived_resource_inputs stored
  on stored.owner_id=$1 and stored.session_id=$2 and stored.resource_id=(expected.value->>'id')::uuid
  and stored.resource_version=(expected.value->>'version')::integer and stored.source_version=expected.value->>'sourceVersion'`,[owner,sessionId,fixed])).rows[0]
 if(row?.total!==refs.length||row.same!==true)throw corrupt()
}
export async function readDerivedResourceInputs(db:Db,owner:string,sessions:readonly string[],before?:Date):Promise<DerivedResourceSource[]>{
 if(!sessions.length)return []
 const present=new Set((await db.query('select name from unnest($1::text[]) name where to_regclass(name) is not null',[['teloa_derived_resource_inputs','teloa_task_runs']])).rows.map(row=>row.name))
 const refs:DerivedResourceSource[]=[]
 if(present.has('teloa_derived_resource_inputs')){
  const rows=(await db.query('select resource from teloa_derived_resource_inputs where owner_id=$1 and session_id=any($2::text[]) and ($3::timestamptz is null or created_at<=$3) limit 4097',[owner,sessions,before??null])).rows
  if(rows.length>4096)throw corrupt();refs.push(...rows.map(row=>readDerivedResourceSource(row.resource)))
 }
 if(present.has('teloa_task_runs')){
  // 兼容本人和员工的旧全量输入，只返回固定摘要；按需目录没有 text，不能算作已读来源。
  const rows=(await db.query(`select k-'text'-'citationPath' resource from teloa_task_runs r,
   lateral (select input_text::jsonb input) fixed,
   lateral jsonb_array_elements(case when jsonb_typeof(input->'knowledge')='array' then input->'knowledge' else coalesce(input->'knowledge'->'contents','[]') end) k
   where r.owner_id=$1 and r.session_id=any($2::text[]) and r.state in ('submitting','accepted','active','ended')
    and ($3::timestamptz is null or r.created_at<=$3) and jsonb_typeof(k->'text')='string' limit 4097`,[owner,sessions,before??null])).rows
  if(rows.length>4096)throw corrupt()
  refs.push(...rows.map(row=>readDerivedResourceSource(row.resource)))
 }
 return uniqueDerivedResources(refs)
}
/** 不重新加载正文；固定输入保留内容，当前资料行及知识状态决定是否仍允许消费。 */
export async function assertDerivedResourceSources(db:Db,owner:string,references:readonly DerivedResourceSource[],target?:DerivedResourceTarget):Promise<void>{
 const all=uniqueDerivedResources(references),refs=all.filter(ref=>ref.kind===undefined),direct=all.filter(ref=>ref.kind==='knowledge')
 if(!all.length)return
 const scopes=target?.scopes??(target?[target.scope]:[])
 const ids=[...new Set([...refs.map(ref=>ref.id),...direct.length?target?.ids??[]:[]])].sort()
 const rows=new Map(ids.length?(await db.query('select id,revision,status,spec from teloa_resources where owner_id=$1 and id=any($2::uuid[]) order by id for share',[owner,ids])).rows.map(row=>[row.id,row]):[])
 const present=new Set((await db.query('select name from unnest($1::text[]) name where to_regclass(name) is not null',[['teloa_employee_knowledge_archives','teloa_employee_knowledge_source_retirements','teloa_knowledge_items']])).rows.map(row=>row.name))
 const knowledgeId=(sourceId:string)=>/^knowledge_([a-f0-9-]{36})$/i.exec(sourceId)?.[1]?.toLowerCase()
 const knowledgeIds=[...new Set(all.flatMap(ref=>{const id=knowledgeId(ref.sourceId);return id?[id]:[]}))].sort()
 if(knowledgeIds.length&&!present.has('teloa_knowledge_items'))throw unavailable()
 // 真正消费先由调用方锁定员工/运行，再锁知识；无目标的目录可用性不反向等待员工写锁。
 const knowledge=new Map(knowledgeIds.length?(await db.query('select id,status,current_version,scope_ids from teloa_knowledge_items where owner_id=$1 and id=any($2::uuid[]) order by id'+(target?' for share':''),[owner,knowledgeIds])).rows.map(row=>[row.id,row]):[])
 const storedVersions=knowledgeIds.length?(await db.query('select knowledge_id,number,content_hash from teloa_knowledge_versions where owner_id=$1 and knowledge_id=any($2::uuid[]) and content_hash=any($3::text[])',[owner,knowledgeIds,all.map(ref=>ref.sourceVersion)])).rows:[]
 const versions=new Set(storedVersions.map(row=>row.knowledge_id+':'+row.content_hash))
 const archives=new Set(target&&knowledgeIds.length&&present.has('teloa_employee_knowledge_archives')?(await db.query('select knowledge_id from teloa_employee_knowledge_archives where owner_id=$1 and knowledge_id=any($2::uuid[])',[owner,knowledgeIds])).rows.map(row=>row.knowledge_id):[])
 const retirements=new Set(target&&present.has('teloa_employee_knowledge_source_retirements')?(await db.query('select source_id,source_version from teloa_employee_knowledge_source_retirements where owner_id=$1 and source_id=any($2::text[]) and source_version=any($3::text[])',[owner,all.map(ref=>ref.sourceId),all.map(ref=>ref.sourceVersion)])).rows.map(row=>row.source_id+':'+row.source_version):[])
 await assertDerivedKnowledgeSources(db,owner,direct,{items:knowledge,resources:[...rows.values()],versions:new Map(storedVersions.map(row=>[row.knowledge_id+':'+row.number,row.content_hash])),archives,retirements},target)
 for(const ref of refs){
  const row=rows.get(ref.id)
  if(!row||row.status!=='active'||!Number.isSafeInteger(row.revision)||row.revision<ref.version)throw unavailable()
  if(!isResourceSpec(row.spec))throw corrupt()
  if(target&&(target.ids&&!target.ids.includes(ref.id)||ref.scopeIds.some(scope=>!scopes.includes(scope))||row.spec.scopeIds.some((scope:string)=>!scopes.includes(scope))))throw denied()
  let checked=false
  const fixed=async()=>{if(checked)return;await assertFixedRunKnowledgeReadInTransaction(db,target?.fixedKnowledgeRead,owner,ref.id,ref.sourceId,ref.sourceVersion).catch(error=>{if(error instanceof WorkError&&error.code==='teloa/not-found')throw unavailable();throw error});checked=true}
  if(target&&(row.revision!==ref.version||row.spec.sourceId!==ref.sourceId||row.spec.sourceVersion!==ref.sourceVersion))await fixed()
  if(retirements.has(ref.sourceId+':'+ref.sourceVersion))await fixed()
  const id=knowledgeId(ref.sourceId)
  if(id){
   const item=knowledge.get(id)
   if(!item||item.status!=='active')throw unavailable()
   if(!Array.isArray(item.scope_ids)||item.scope_ids.some((scope:unknown)=>typeof scope!=='string'))throw corrupt()
   if(target&&item.scope_ids.some((scope:string)=>!scopes.includes(scope)))throw denied()
   if(!versions.has(id+':'+ref.sourceVersion))throw unavailable()
   if(archives.has(id))await fixed()
  }
 }
}
