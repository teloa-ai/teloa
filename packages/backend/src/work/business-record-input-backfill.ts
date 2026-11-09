import type {Pool,PoolClient} from 'pg'
import {WorkError,businessObjectReference,type BusinessObjectReference} from '@teloa/contract'
import {readDerivedSourceProvenance,type ArtifactProvenance} from './artifact-provenance.ts'
import {mergeArtifactInputProvenance} from './artifact-input-backfill.ts'
import {captureBusinessRecordInputs} from './business-record-provenance.ts'
import type {MemoryInputHistory} from './role-memory-input-backfill.ts'

type Db=Pick<PoolClient,'query'>
type Ref=Pick<BusinessObjectReference,'scope'|'type'|'id'|'version'>
export type RecordInputOrigin={scope_id:string;object_type:string;object_id:string;object_version:number;snapshot_hash:string;first_seen_at:Date;source_restricted:boolean;provenance:unknown;local:boolean;input_origin?:unknown;input_provenance?:unknown;input_hash?:unknown;previous?:Array<{origin:string;provenance:unknown;snapshotHash:string}>}
export const recordInputGeneration=2
const empty=():ArtifactProvenance=>({projects:[],parents:[]})
const restricted=(source:ArtifactProvenance)=>!!(source.projects.length||source.parents.length||source.resources?.length)
const unavailable=()=>new WorkError('teloa/source-unavailable','旧业务记录的实际输入依据无法核验，历史仍保留。')
const corrupt=()=>new WorkError('teloa/storage-corrupt','业务记录的输入登记与固定版本不一致。')
export const recordInputKey=(ref:Ref)=>JSON.stringify([ref.scope,ref.type,ref.id,ref.version])
const reference=(row:RecordInputOrigin):BusinessObjectReference=>({scope:row.scope_id,type:row.object_type,id:row.object_id,version:row.object_version,snapshotHash:row.snapshot_hash})
export async function initializeBusinessRecordInputBackfills(pool:Pool){await pool.query(`
 create table if not exists teloa_business_record_input_backfills(
  owner_id text not null,scope_id text not null,object_type text not null,object_id text not null,object_version integer not null,
  generation integer not null,origin text not null check(origin in ('captured','historical')),snapshot_hash text not null,provenance jsonb,
  -- 登记本身不钉住正文：已明确为零输入的无引用旧版本仍可按原保留规则清理，登记历史继续保留。
  primary key(owner_id,scope_id,object_type,object_id,object_version,generation),
  check(origin<>'captured' or provenance is not null)
 );
 drop trigger if exists teloa_business_record_input_backfills_immutable on teloa_business_record_input_backfills;
 create trigger teloa_business_record_input_backfills_immutable before update or delete on teloa_business_record_input_backfills for each row execute function teloa_reject_record_source_mutation();
`)}
export async function recordBusinessRecordInputCapture(db:Db,owner:string,ref:BusinessObjectReference){
 await db.query("insert into teloa_business_record_input_backfills values($1,$2,$3,$4,$5,$6,'captured',$7,$8)",[owner,ref.scope,ref.type,ref.id,ref.version,recordInputGeneration,ref.snapshotHash,JSON.stringify(empty())])
}
/** 一次取一组固定版本的来源元数据；初始化前的旧库允许尚无追加表。 */
export async function businessRecordInputOrigins(db:Db,owner:string,refs:Ref[]):Promise<Map<string,RecordInputOrigin>>{
 if(!refs.length)return new Map()
 const tables=(await db.query("select to_regclass('teloa_business_record_input_backfills') is not null backfills,to_regclass('teloa_business_record_heads') is not null heads")).rows[0]
 const rows=(await db.query(`select s.scope_id,s.object_type,s.object_id,s.object_version,s.snapshot_hash,s.first_seen_at,s.source_restricted,p.provenance,
  ${tables.heads?'h.object_id is not null':'false'} local,${tables.backfills?'b.origin':'null::text'} input_origin,${tables.backfills?'b.provenance':'null::jsonb'} input_provenance,${tables.backfills?'b.snapshot_hash':'null::text'} input_hash,${tables.backfills?'prior.previous':'null::jsonb'} previous
  from jsonb_to_recordset($2::jsonb) as wanted(scope text,type text,id text,version integer)
  join teloa_business_object_snapshots s on s.owner_id=$1 and s.scope_id=wanted.scope and s.object_type=wanted.type and s.object_id=wanted.id and s.object_version=wanted.version
  left join teloa_business_record_source_snapshots p using(owner_id,scope_id,object_type,object_id,object_version)
  ${tables.heads?'left join teloa_business_record_heads h using(owner_id,scope_id,object_type,object_id)':''}
  ${tables.backfills?`left join teloa_business_record_input_backfills b on b.owner_id=s.owner_id and b.scope_id=s.scope_id and b.object_type=s.object_type and b.object_id=s.object_id and b.object_version=s.object_version and b.generation=${recordInputGeneration}
   left join lateral(select jsonb_agg(jsonb_build_object('origin',p.origin,'provenance',p.provenance,'snapshotHash',p.snapshot_hash) order by p.generation) previous from teloa_business_record_input_backfills p where p.owner_id=s.owner_id and p.scope_id=s.scope_id and p.object_type=s.object_type and p.object_id=s.object_id and p.object_version=s.object_version and p.generation<${recordInputGeneration}) prior on true`:''}`,[owner,JSON.stringify(refs)])).rows as RecordInputOrigin[]
 return new Map(rows.map(row=>[recordInputKey(reference(row)),row]))
}
/** 列表复用同一批查询的追加记录，不逐条重新扫描原工作。 */
export function readBusinessRecordInputBackfill(row:RecordInputOrigin):ArtifactProvenance{
 if(row.input_origin!=null){
  if(row.input_hash!==row.snapshot_hash)throw corrupt()
  if(row.input_provenance==null){if(row.input_origin!=='historical'||!row.source_restricted)throw corrupt();throw unavailable()}
 }
 const base=row.provenance==null?empty():readDerivedSourceProvenance(row.provenance)
 if(row.input_origin==null){if(row.local||row.source_restricted)throw unavailable();if(restricted(base))throw corrupt();return base}
 const extra=readDerivedSourceProvenance(row.input_provenance)
 if(row.input_origin==='captured'&&restricted(extra)||!['captured','historical'].includes(String(row.input_origin)))throw corrupt()
 const result=mergeArtifactInputProvenance(base,extra)
 if(row.source_restricted!==restricted(result)||row.input_origin==='captured'&&row.source_restricted&&row.provenance==null)throw corrupt()
 return result
}
async function captureHistoricalRecord(db:Db,owner:string,row:RecordInputOrigin,history:MemoryInputHistory):Promise<ArtifactProvenance>{
 const previous=row.previous??[]
 let retained=row.provenance==null?empty():readDerivedSourceProvenance(row.provenance)
 for(const entry of previous){if(entry.snapshotHash!==row.snapshot_hash)throw unavailable();if(entry.provenance!=null)retained=mergeArtifactInputProvenance(retained,readDerivedSourceProvenance(entry.provenance))}
 // 之前明确捕获且没有旧草稿输入的工作，保留其已记录的零输入；缺少生成身份时不猜测所属会话。
 if(previous.some(entry=>entry.origin==='captured')&&previous.at(-1)?.provenance!=null){
  const changes=(await db.query("select to_regclass('teloa_business_change_input_sources') is not null present")).rows[0]?.present
  if(!changes||!(await db.query('select 1 from teloa_business_change_input_sources where owner_id=$1 and created_at<=$2 limit 1',[owner,row.first_seen_at])).rowCount){if(row.source_restricted&&!restricted(retained))throw unavailable();return retained}
 }
 const present=(await db.query("select to_regclass('teloa_business_record_receipts') is not null and to_regclass('teloa_business_record_batches') is not null present")).rows[0]?.present
 if(!present||!(row.first_seen_at instanceof Date)||!Number.isFinite(row.first_seen_at.getTime()))throw unavailable()
 const rows=(await db.query(`select r.result_reference,r.previous_reference,r.operation,r.created_at receipt_at,b.source,b.created_at batch_at from teloa_business_record_receipts r
  left join teloa_business_record_batches b on b.owner_id=r.owner_id and b.scope_id=r.scope_id and b.child_request_ids @> array[r.request_id]
  where r.owner_id=$1 and r.scope_id=$2 and r.result_reference->>'type'=$3 and r.result_reference->>'id'=$4 and r.result_reference->>'version'=$5 limit 2`,[owner,row.scope_id,row.object_type,row.object_id,String(row.object_version)])).rows
 if(rows.length!==1)throw unavailable()
 const origin=rows[0],ref=businessObjectReference(origin.result_reference),source=origin.source
 if(recordInputKey(ref)!==recordInputKey(reference(row))||ref.snapshotHash!==row.snapshot_hash||!(origin.receipt_at instanceof Date)||origin.receipt_at.getTime()!==row.first_seen_at.getTime()||!(origin.batch_at instanceof Date)||origin.batch_at<origin.receipt_at)throw unavailable()
 if(!source||Object.keys(source).length!==3||typeof source.sessionId!=='string'||!source.sessionId.trim()||typeof source.messageId!=='string'||!source.messageId.trim()||!Number.isSafeInteger(source.seq)||source.seq<1)throw unavailable()
 let result=retained
 if(row.object_version>1){
  const prior=businessObjectReference(origin.previous_reference)
  if(!['edit','archive'].includes(origin.operation)||prior.scope!==ref.scope||prior.type!==ref.type||prior.id!==ref.id||prior.version!==ref.version-1)throw unavailable()
  const previous=(await businessRecordInputOrigins(db,owner,[prior])).get(recordInputKey(prior))
  if(!previous||previous.snapshot_hash!==prior.snapshotHash||previous.first_seen_at>row.first_seen_at)throw unavailable()
  result=mergeArtifactInputProvenance(result,await inheritBusinessRecordInputBackfill(db,owner,previous,empty(),history))
 }else if(origin.operation!=='create'||origin.previous_reference!=null)throw unavailable()
 result=mergeArtifactInputProvenance(result,await captureBusinessRecordInputs(db,owner,row.scope_id,source.sessionId,row.first_seen_at,history))
 if(!restricted(result))throw unavailable()
 return result
}
/** 旧会话沿实际固定记录版本继承补齐后的来源，输入账本保持原样。 */
export async function inheritBusinessRecordInputBackfill(db:Db,owner:string,row:RecordInputOrigin,base:ArtifactProvenance,history:MemoryInputHistory={active:new Set(),sources:new Map()},inputAt?:Date):Promise<ArtifactProvenance>{
 if(inputAt!==undefined&&(!(inputAt instanceof Date)||!(row.first_seen_at instanceof Date)||inputAt<row.first_seen_at))throw unavailable()
 if(row.input_origin!=null||!row.local&&!row.source_restricted)return mergeArtifactInputProvenance(base,readBusinessRecordInputBackfill(row))
 const key=JSON.stringify(['record',owner,recordInputKey(reference(row))])
 if(history.active.has(key))throw unavailable()
 if(!history.sources.has(key)){
  if(history.sources.size+history.active.size>=4096)throw unavailable()
  history.active.add(key)
  try{history.sources.set(key,await captureHistoricalRecord(db,owner,row,history))}finally{history.active.delete(key)}
 }
 const source=history.sources.get(key);if(!source)throw unavailable()
 return mergeArtifactInputProvenance(base,source)
}
export async function migrateBusinessRecordInputBackfills(pool:Pool){
 const db=await pool.connect()
 try{
  await db.query('begin');await db.query("select pg_advisory_xact_lock(hashtextextended('teloa/business-record-input-backfills/v2',0))")
  await db.query(`declare teloa_record_input_history no scroll cursor for
   select s.owner_id,s.scope_id,s.object_type,s.object_id,s.object_version,s.snapshot_hash,s.first_seen_at,s.source_restricted,p.provenance,h.object_id is not null local,prior.previous from teloa_business_object_snapshots s
   left join teloa_business_record_source_snapshots p using(owner_id,scope_id,object_type,object_id,object_version)
   left join teloa_business_record_heads h using(owner_id,scope_id,object_type,object_id)
   left join lateral(select jsonb_agg(jsonb_build_object('origin',b.origin,'provenance',b.provenance,'snapshotHash',b.snapshot_hash) order by b.generation) previous from teloa_business_record_input_backfills b where b.owner_id=s.owner_id and b.scope_id=s.scope_id and b.object_type=s.object_type and b.object_id=s.object_id and b.object_version=s.object_version and b.generation<${recordInputGeneration}) prior on true
   where (s.source_restricted or h.object_id is not null)
    and not exists(select 1 from teloa_business_record_input_backfills b where b.owner_id=s.owner_id and b.scope_id=s.scope_id and b.object_type=s.object_type and b.object_id=s.object_id and b.object_version=s.object_version and b.generation=${recordInputGeneration})
   order by s.owner_id,s.scope_id,s.object_type,s.object_id,s.object_version for key share of s`)
  const scopes=new Set<string>()
  for(;;){const rows=(await db.query('fetch forward 100 from teloa_record_input_history')).rows;if(!rows.length)break
   for(const row of rows){
    const ref=reference(row)
    let provenance:ArtifactProvenance|null=null
    try{provenance=await inheritBusinessRecordInputBackfill(db,row.owner_id,row,empty())}catch(error){if(!(error instanceof WorkError&&['teloa/source-unavailable','teloa/storage-corrupt','teloa/invalid-input'].includes(error.code)))throw error}
    if(!row.source_restricted&&(provenance===null||restricted(provenance)))await db.query('update teloa_business_object_snapshots set source_restricted=true where owner_id=$1 and scope_id=$2 and object_type=$3 and object_id=$4 and object_version=$5',[row.owner_id,ref.scope,ref.type,ref.id,ref.version])
    const origin=provenance&&!restricted(provenance)&&row.previous?.some((entry:any)=>entry.origin==='captured')?'captured':'historical'
    await db.query('insert into teloa_business_record_input_backfills values($1,$2,$3,$4,$5,$6,$7,$8,$9) on conflict do nothing',[row.owner_id,ref.scope,ref.type,ref.id,ref.version,recordInputGeneration,origin,row.snapshot_hash,provenance===null?null:JSON.stringify(provenance)])
    scopes.add(JSON.stringify([row.owner_id,ref.scope]))
   }
  }
  await db.query('close teloa_record_input_history')
  for(const scope of scopes)await db.query('insert into teloa_business_data_changes(owner_id,scope_id,revision) values($1,$2,1) on conflict(owner_id,scope_id) do update set revision=teloa_business_data_changes.revision+1',JSON.parse(scope))
  await db.query('commit')
 }catch(error){await db.query('rollback');throw error}finally{db.release()}
}
