import {createHash} from 'node:crypto'
import type {Pool,PoolClient} from 'pg'
import {WorkError,businessObjectReference,readBusinessRecordBatch,industryUpdateCanonical,type BusinessChangeSet,type BusinessObjectSnapshot} from '@teloa/contract'
import {readDerivedSourceProvenance,type ArtifactProvenance} from './artifact-provenance.ts'
import {mergeArtifactInputProvenance} from './artifact-input-backfill.ts'
import {captureBusinessRecordInputs} from './business-record-provenance.ts'
import {businessRecordInputOrigins,inheritBusinessRecordInputBackfill,recordInputKey} from './business-record-input-backfill.ts'
import {businessObjectSnapshotHash,readBusinessObjectSnapshot} from './business-data.ts'
import type {MemoryInputHistory} from './role-memory-input-backfill.ts'

type Db=Pick<PoolClient,'query'>
type Phase='definition'|'applied'
type Fixed={document:BusinessChangeSet;provenance:unknown}
export type ChangeInputExclusion={id:string;revision:number;sessionId:string}
const empty=():ArtifactProvenance=>({projects:[],parents:[]})
const restricted=(value:ArtifactProvenance)=>!!(value.projects.length||value.parents.length||value.resources?.length)
const unavailable=()=>new WorkError('teloa/source-unavailable','旧业务修改的实际输入依据无法核验，历史仍保留。')
const corrupt=()=>new WorkError('teloa/storage-corrupt','业务修改的输入登记与固定内容不一致。')
const phase=(document:BusinessChangeSet):Phase=>document.state==='applied'?'applied':'definition'
const hash=(value:unknown)=>createHash('sha256').update(industryUpdateCanonical(value)).digest('hex')
const at=(value:string)=>{if(typeof value!=='string')throw unavailable();const result=new Date(value);if(!Number.isFinite(result.getTime()))throw unavailable();return result}
export function businessChangeSourceHash(document:BusinessChangeSet,stage:Phase=phase(document)){
 const {schema,id,scope,revision,digest,sessionId,batch,preview,createdAt}=document
 return hash({schema,id,scope,revision,digest,sessionId,batch,preview,createdAt,...(stage==='applied'?{receipt:document.receipt,appliedAt:document.updatedAt}:{})})
}
export async function initializeBusinessChangeSources(pool:Pool){await pool.query(`
 create table if not exists teloa_business_change_source_snapshots(
  owner_id text not null,change_id text not null,revision integer not null,phase text not null check(phase in ('definition','applied')),
  snapshot_hash text not null,created_at timestamptz not null,origin text not null check(origin in ('captured','historical')),provenance jsonb,
  primary key(owner_id,change_id,revision,phase),foreign key(owner_id,change_id) references teloa_business_change_sets(owner_id,id),
  check(origin<>'captured' or provenance is not null)
 );
 create table if not exists teloa_business_change_input_versions(
  owner_id text not null,session_id text not null,change_id text not null,revision integer not null,phase text not null,
  snapshot_hash text not null,provenance jsonb not null,created_at timestamptz not null,
  primary key(owner_id,session_id,change_id,revision,phase),
  foreign key(owner_id,change_id,revision,phase) references teloa_business_change_source_snapshots(owner_id,change_id,revision,phase)
 );
 create index if not exists teloa_business_change_requests_revision on teloa_business_change_requests(owner_id,(document->>'id'),(document->>'revision'));
 drop trigger if exists teloa_business_change_source_snapshots_immutable on teloa_business_change_source_snapshots;
 create trigger teloa_business_change_source_snapshots_immutable before update or delete on teloa_business_change_source_snapshots for each row execute function teloa_reject_record_source_mutation();
 drop trigger if exists teloa_business_change_input_versions_immutable on teloa_business_change_input_versions;
 create trigger teloa_business_change_input_versions_immutable before update or delete on teloa_business_change_input_versions for each row execute function teloa_reject_record_source_mutation();
`)}
async function prepared(db:Db,owner:string,id:string,revision:number):Promise<Fixed>{
 const rows=(await db.query("select document,provenance from teloa_business_change_requests where owner_id=$1 and document->>'id'=$2 and document->>'revision'=$3 limit 2",[owner,id,String(revision)])).rows
 if(rows.length!==1)throw unavailable()
 readPrepared(rows[0].document,id,revision);return rows[0]
}
function readPrepared(draft:BusinessChangeSet,id:string,revision:number):BusinessChangeSet{
 if(!draft||draft.schema!=='teloa.business-change-set/v1'||draft.state!=='draft'||draft.receipt!==undefined||draft.id!==id||draft.revision!==revision||!Number.isSafeInteger(revision)||revision<1||typeof draft.sessionId!=='string'||!draft.sessionId.trim()||!Array.isArray(draft.preview?.targets)||!Array.isArray(draft.batch?.operations)||at(draft.updatedAt)<at(draft.createdAt))throw unavailable()
 return draft
}
async function recordSources(db:Db,owner:string,items:readonly BusinessObjectSnapshot[],before:Date,history:MemoryInputHistory){
 const refs=items.map(item=>{
  const {snapshotHash,...body}=item
  if(businessObjectSnapshotHash(readBusinessObjectSnapshot(body,item.scope))!==snapshotHash)throw unavailable()
  return businessObjectReference({scope:item.scope,type:item.type,id:item.id,version:item.version,snapshotHash})
 }),origins=await businessRecordInputOrigins(db,owner,refs)
 let result=empty()
 for(const ref of refs){
  const row=origins.get(recordInputKey(ref));if(!row||row.snapshot_hash!==ref.snapshotHash)throw unavailable()
  result=mergeArtifactInputProvenance(result,await inheritBusinessRecordInputBackfill(db,owner,row,empty(),history,before))
 }
 return result
}
/** 准备时固定真实输入与预览目标；输出草稿自身不能因毫秒时间相同而被算作输入。 */
export async function captureBusinessChangeDefinitionInputs(db:Db,owner:string,document:BusinessChangeSet,history:MemoryInputHistory={active:new Set(),sources:new Map()}){
 const before=at(document.updatedAt)
 return mergeArtifactInputProvenance(
  await captureBusinessRecordInputs(db,owner,document.scope,document.sessionId,before,history,{id:document.id,revision:document.revision,sessionId:document.sessionId}),
  await recordSources(db,owner,document.preview.targets,before,history),
 )
}
export async function captureBusinessChangeResultInputs(db:Db,owner:string,document:BusinessChangeSet,history:MemoryInputHistory={active:new Set(),sources:new Map()}){
 const receipt=document.receipt
 if(!receipt||receipt.requestId!==document.batch.requestId||receipt.scope!==document.scope||!Array.isArray(receipt.items)||receipt.items.length!==document.batch.operations.length)throw unavailable()
 const batch=(await db.query('select scope_id,request_hash,source,child_request_ids,created_at from teloa_business_record_batches where owner_id=$1 and request_id=$2',[owner,receipt.requestId])).rows[0]
 const head=(await db.query('select document,origin from teloa_business_change_sets where owner_id=$1 and id=$2',[owner,document.id])).rows[0],original=(await prepared(db,owner,document.id,document.revision)).document
 if(!head||businessChangeSourceHash(head.document,'definition')!==businessChangeSourceHash(document,'definition')||businessChangeSourceHash(original)!==businessChangeSourceHash(document,'definition'))throw unavailable()
 const {sessionId,messageId,seq}=head.origin??{},source={sessionId,messageId,seq}
 if(sessionId!==document.sessionId||typeof messageId!=='string'||!messageId.trim()||!Number.isSafeInteger(seq)||seq<1)throw unavailable()
 if(!batch||batch.scope_id!==document.scope||hash(batch.source)!==hash(source)||batch.request_hash!==createHash('sha256').update(JSON.stringify({input:readBusinessRecordBatch(document.batch),source})).digest('hex')||!(batch.created_at instanceof Date)||batch.created_at<at(original.updatedAt)||batch.created_at>at(document.updatedAt)||!Array.isArray(batch.child_request_ids)||batch.child_request_ids.length!==receipt.items.length)throw unavailable()
 const receipts=(await db.query('select request_id,result_reference from teloa_business_record_receipts where owner_id=$1 and request_id=any($2::uuid[])',[owner,batch.child_request_ids])).rows
 for(let i=0;i<receipt.items.length;i++){
  const item=receipt.items[i]!,fixed=receipts.find(row=>row.request_id===batch.child_request_ids[i])?.result_reference
  if(hash(fixed)!==hash({scope:item.scope,type:item.type,id:item.id,version:item.version,snapshotHash:item.snapshotHash}))throw unavailable()
 }
 return recordSources(db,owner,receipt.items,at(document.updatedAt),history)
}
async function captureHistorical(db:Db,owner:string,document:BusinessChangeSet,history:MemoryInputHistory):Promise<ArtifactProvenance>{
 const original=await prepared(db,owner,document.id,document.revision),draft=original.document
 if(businessChangeSourceHash(document,'definition')!==businessChangeSourceHash(draft,'definition'))throw unavailable()
 let source=original.provenance==null?empty():readDerivedSourceProvenance(original.provenance)
 if(draft.revision>1){
  const previous=(await prepared(db,owner,draft.id,draft.revision-1)).document
  if(previous.scope!==draft.scope||previous.createdAt!==draft.createdAt||at(previous.updatedAt)>at(draft.updatedAt))throw unavailable()
  source=mergeArtifactInputProvenance(source,await readBusinessChangeSources(db,owner,previous,history))
 }
 source=mergeArtifactInputProvenance(source,await captureBusinessChangeDefinitionInputs(db,owner,draft,history))
 if(phase(document)==='applied')source=mergeArtifactInputProvenance(source,await captureBusinessChangeResultInputs(db,owner,document,history))
 // 没有新捕获凭据的旧空来源，不是已证明的零输入。
 if(!restricted(source))throw unavailable()
 return source
}
type SourceSnapshot={snapshot_hash:string;created_at:Date;origin:string;provenance:unknown}
export function readFixedSource(document:BusinessChangeSet,fixed:SourceSnapshot):ArtifactProvenance{
 if(fixed.provenance==null)throw unavailable()
 if(fixed.snapshot_hash!==businessChangeSourceHash(document)||!['captured','historical'].includes(fixed.origin))throw corrupt()
 if(!(fixed.created_at instanceof Date)||fixed.created_at>at(document.updatedAt)||['draft','applied'].includes(document.state)&&fixed.created_at.getTime()!==at(document.updatedAt).getTime())throw corrupt()
 return readDerivedSourceProvenance(fixed.provenance)
}
/** 同时供迁移前的依赖回溯与迁移后的实际消费使用；不能依赖初始化器调用顺序。 */
export async function readBusinessChangeSources(db:Db,owner:string,document:BusinessChangeSet,history:MemoryInputHistory={active:new Set(),sources:new Map()}):Promise<ArtifactProvenance>{
 const stage=phase(document),present=(await db.query("select to_regclass('teloa_business_change_source_snapshots') is not null present")).rows[0]?.present
 const fixed=present?(await db.query('select * from teloa_business_change_source_snapshots where owner_id=$1 and change_id=$2 and revision=$3 and phase=$4',[owner,document.id,document.revision,stage])).rows[0]:undefined
 if(fixed)return readFixedSource(document,fixed)
 const key=JSON.stringify(['change',owner,document.id,document.revision,stage,businessChangeSourceHash(document)])
 if(history.active.has(key))throw unavailable()
 if(!history.sources.has(key)){
  if(history.sources.size+history.active.size>=4096)throw unavailable()
  history.active.add(key)
  try{history.sources.set(key,await captureHistorical(db,owner,document,history))}finally{history.active.delete(key)}
 }
 const source=history.sources.get(key);if(!source)throw unavailable();return source
}
export async function saveBusinessChangeSource(db:Db,owner:string,document:BusinessChangeSet,source:ArtifactProvenance){
 await db.query("insert into teloa_business_change_source_snapshots values($1,$2,$3,$4,$5,$6,'captured',$7)",[owner,document.id,document.revision,phase(document),businessChangeSourceHash(document),document.updatedAt,JSON.stringify(readDerivedSourceProvenance(source))])
}
export async function bindBusinessChangeInput(db:Db,owner:string,sessionId:string,document:BusinessChangeSet,source:ArtifactProvenance,now:string){
 await db.query('insert into teloa_business_change_input_versions values($1,$2,$3,$4,$5,$6,$7,$8) on conflict do nothing',[owner,sessionId,document.id,document.revision,phase(document),businessChangeSourceHash(document),JSON.stringify(source),now])
}
/** 旧输入不能把首次读取时间当作后来已采用回包的读取时间；不确定的混合历史停止新使用。 */
export async function readBusinessChangeInputs(db:Db,owner:string,sessions:readonly string[],before?:Date,history:MemoryInputHistory={active:new Set(),sources:new Map()},exclude?:ChangeInputExclusion):Promise<Array<{id:string;scope:string;provenance:ArtifactProvenance}>>{
 if(!sessions.length)return []
 const tables=new Set((await db.query('select name from unnest($1::text[]) name where to_regclass(name) is not null',[[ 'teloa_business_change_input_versions','teloa_business_change_input_sources','teloa_business_change_source_snapshots' ]])).rows.map(row=>row.name)),result:Array<{id:string;scope:string;provenance:ArtifactProvenance}>=[],inputs:any[]=[]
 for(const table of ['teloa_business_change_input_versions','teloa_business_change_input_sources'])if(tables.has(table)){
  const exact=table==='teloa_business_change_input_versions'
  const rows=(await db.query(`select i.* from ${table} i
   where i.owner_id=$1 and i.session_id=any($2::text[]) and ($3::timestamptz is null or i.created_at<=$3)
   and ($4::text is null or i.change_id<>$4 or i.revision<$5 or i.session_id<>$6) limit 4097`,[owner,sessions,before??null,exclude?.id??null,exclude?.revision??null,exclude?.sessionId??null])).rows
  if(rows.length+inputs.length>4096)throw unavailable()
  inputs.push(...rows.map(row=>({...row,exact})))
 }
 if(!inputs.length)return result
 const key=(row:{change_id:string;revision:number})=>JSON.stringify([row.change_id,row.revision]),wanted=[...new Map(inputs.map(row=>[key(row),{change_id:row.change_id,revision:row.revision}])).values()]
 const snapshots=tables.has('teloa_business_change_source_snapshots')
 const metadata=new Map((await db.query(`select wanted.change_id,wanted.revision,c.document current_document,p.documents
  ${snapshots?',d.snapshot_hash definition_hash,d.created_at definition_at,d.origin definition_origin,d.provenance definition_provenance,a.snapshot_hash applied_hash,a.created_at applied_at,a.origin applied_origin,a.provenance applied_provenance':''}
  from jsonb_to_recordset($2::jsonb) as wanted(change_id text,revision integer)
  left join teloa_business_change_sets c on c.owner_id=$1 and c.id=wanted.change_id
  left join lateral(select jsonb_agg(original.document) documents from (select r.document from teloa_business_change_requests r where r.owner_id=$1 and r.document->>'id'=wanted.change_id and r.document->>'revision'=wanted.revision::text limit 2) original) p on true
  ${snapshots?`left join teloa_business_change_source_snapshots d on d.owner_id=$1 and d.change_id=wanted.change_id and d.revision=wanted.revision and d.phase='definition'
   left join teloa_business_change_source_snapshots a on a.owner_id=$1 and a.change_id=wanted.change_id and a.revision=wanted.revision and a.phase='applied'`:''}`,[owner,JSON.stringify(wanted)])).rows.map(row=>[key(row),row]))
 for(const input of inputs){
   const stored=metadata.get(key(input)),current=stored?.current_document as BusinessChangeSet|undefined
   if(!current||!Array.isArray(stored.documents)||stored.documents.length!==1)throw unavailable()
   let document=readPrepared(stored.documents[0],input.change_id,input.revision)
   if(!(input.created_at instanceof Date)||input.created_at<at(document.updatedAt))throw unavailable()
   if(input.exact){
    if(!['definition','applied'].includes(input.phase))throw corrupt()
    if(input.phase==='applied'){if(current.revision!==input.revision||current.state!=='applied'||input.created_at<at(current.updatedAt))throw unavailable();document=current}
    if(input.snapshot_hash!==businessChangeSourceHash(document))throw corrupt()
   }else if(current.revision===input.revision&&current.state==='applied'&&(!before||before>=at(current.updatedAt))){
    if(input.created_at<=at(current.updatedAt))throw unavailable()
    document=current
   }
   const stage=phase(document),source=stored[stage+'_hash']!=null?readFixedSource(document,{snapshot_hash:stored[stage+'_hash'],created_at:stored[stage+'_at'],origin:stored[stage+'_origin'],provenance:stored[stage+'_provenance']}):await readBusinessChangeSources(db,owner,document,history)
   result.push({id:document.id,scope:document.scope,provenance:mergeArtifactInputProvenance(readDerivedSourceProvenance(input.provenance),source)})
 }
 return result
}
export async function migrateBusinessChangeSources(pool:Pool){
 const db=await pool.connect()
 try{
  await db.query('begin');await db.query("select pg_advisory_xact_lock(hashtextextended('teloa/business-change-sources/v1',0))")
  await db.query(`declare teloa_change_source_history no scroll cursor for
   with candidates as (
    select c.owner_id,c.id,c.document->>'revision' revision,'definition' phase from teloa_business_change_sets c
    union select r.owner_id,r.document->>'id',r.document->>'revision','definition' from teloa_business_change_requests r
    union select c.owner_id,c.id,c.document->>'revision','applied' from teloa_business_change_sets c where c.document->>'state'='applied'
   ) select * from candidates c where not exists(select 1 from teloa_business_change_source_snapshots s
    where s.owner_id=c.owner_id and s.change_id=c.id and s.revision=c.revision::integer and s.phase=c.phase)
   order by c.owner_id,c.id,c.revision::integer,c.phase desc`)
  for(;;){const rows=(await db.query('fetch forward 100 from teloa_change_source_history')).rows;if(!rows.length)break
   for(const row of rows){
    if((await db.query('select 1 from teloa_business_change_source_snapshots where owner_id=$1 and change_id=$2 and revision=$3 and phase=$4',[row.owner_id,row.id,row.revision,row.phase])).rowCount)continue
    let document:BusinessChangeSet|undefined,source:ArtifactProvenance|null=null
    const head=(await db.query('select document from teloa_business_change_sets where owner_id=$1 and id=$2 for update',[row.owner_id,row.id])).rows[0]?.document as BusinessChangeSet|undefined
    if(!head)continue
    try{
     document=row.phase==='applied'?head:(await prepared(db,row.owner_id,row.id,Number(row.revision))).document
     source=await readBusinessChangeSources(db,row.owner_id,document)
    }catch(error){if(!(error instanceof WorkError&&['teloa/source-unavailable','teloa/storage-corrupt','teloa/invalid-input'].includes(error.code)))throw error}
    document??=head
    await db.query("insert into teloa_business_change_source_snapshots values($1,$2,$3,$4,$5,$6,'historical',$7) on conflict do nothing",[row.owner_id,row.id,row.revision,row.phase,businessChangeSourceHash(document,row.phase),document.updatedAt,source===null?null:JSON.stringify(source)])
   }
  }
  await db.query('close teloa_change_source_history');await db.query('commit')
 }catch(error){await db.query('rollback');throw error}finally{db.release()}
}
