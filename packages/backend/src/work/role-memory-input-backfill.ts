import type {Pool,PoolClient} from 'pg'
import {WorkError,roleMemorySource} from '@teloa/contract'
import {readDerivedSourceProvenance,type ArtifactProvenance} from './artifact-provenance.ts'
import {mergeArtifactInputProvenance} from './artifact-input-backfill.ts'
import {captureRoleMemorySources,readRoleMemoryProducer} from './role-memory-sources.ts'
import {captureRoleMemoryLogSources} from './role-memory-log-sources.ts'

type Db=Pick<PoolClient,'query'>
export type MemoryInputHistory={active:Set<string>;sources:Map<string,ArtifactProvenance|null>}
export type MemoryInputOrigin={memory_id:string;source_snapshot:any;candidate_at:Date;role_id:string;role_version:number;proposed_by:any;source_recorded?:boolean;memory_provenance:unknown;input_origin?:unknown;input_provenance?:unknown;previous?:Array<{origin:string;provenance:unknown}>;input_at?:Date;content_at?:Date;input_hash?:string;version_hash?:string}
export const roleMemoryInputGeneration=3
const empty=():ArtifactProvenance=>({projects:[],parents:[]})
const unavailable=()=>new WorkError('teloa/source-unavailable','旧员工经验的实际输入依据无法核验，历史仍保留。')
const hasSources=(value:ArtifactProvenance)=>!!(value.projects.length||value.parents.length||value.resources?.length)
export async function initializeRoleMemoryInputBackfills(pool:Pool){await pool.query(`
 create table if not exists teloa_role_memory_input_backfills(
  owner_id text not null,memory_id uuid not null,generation integer not null,
  origin text not null check(origin in ('captured','historical')),provenance jsonb,
  primary key(owner_id,memory_id,generation),foreign key(owner_id,memory_id) references teloa_role_memories(owner_id,id),
  check(origin<>'captured' or provenance is not null)
 );
 drop trigger if exists teloa_role_memory_input_backfills_immutable on teloa_role_memory_input_backfills;
 create trigger teloa_role_memory_input_backfills_immutable before update or delete on teloa_role_memory_input_backfills for each row execute function teloa_reject_memory_source_mutation();
`)}
export async function recordRoleMemoryInputCapture(db:Db,owner:string,memoryId:string){
 await db.query("insert into teloa_role_memory_input_backfills values($1,$2,$3,'captured',$4)",[owner,memoryId,roleMemoryInputGeneration,JSON.stringify(empty())])
}
/** 原候选身份和时间来自数据库。旧员工自报的依据不能冒充尚未登记的实际生成运行。 */
async function captureHistoricalMemory(db:Db,owner:string,row:MemoryInputOrigin,history:MemoryInputHistory):Promise<ArtifactProvenance>{
 if(!(row.candidate_at instanceof Date)||!Number.isFinite(row.candidate_at.getTime()))throw unavailable()
 const source=roleMemorySource(row.source_snapshot?.source),producer=row.source_snapshot?.producer===undefined?undefined:readRoleMemoryProducer(row.source_snapshot.producer)
 if(row.proposed_by?.kind!=='self'&&row.proposed_by?.kind!=='role'||row.proposed_by.kind==='role'&&!producer)throw unavailable()
 if(row.source_recorded&&row.memory_provenance==null)throw unavailable()
 if(producer){
  const run=(await db.query('select session_id,role_id,role_version,created_at from teloa_task_runs where owner_id=$1 and id=$2',[owner,producer.runId])).rows[0]
  if(!run||run.session_id!==producer.sessionId||run.role_id!==row.role_id||run.role_version!==row.role_version||!(run.created_at instanceof Date)||run.created_at>row.candidate_at)throw unavailable()
 }
 let result=await captureRoleMemorySources(db,owner,source,row.source_snapshot?.scopeIds,row.candidate_at,producer,{title:row.source_snapshot?.title,history})
 if(source.kind==='daily-digest'||source.kind==='habit-digest')result=mergeArtifactInputProvenance(result,(await captureRoleMemoryLogSources(db,owner,source,row.candidate_at,history)).provenance)
 if(row.memory_provenance!=null)result=mergeArtifactInputProvenance(readDerivedSourceProvenance(row.memory_provenance),result)
 const previous=row.previous??[],captured=previous.some(entry=>entry.origin==='captured')&&previous.at(-1)?.provenance!=null
 for(const entry of previous)if(entry.provenance!=null)result=mergeArtifactInputProvenance(readDerivedSourceProvenance(entry.provenance),result)
 if(!hasSources(result)&&source.kind!=='self-feedback'&&!captured)throw unavailable()
 return result
}
/** 同时用于旧经验读取和旧会话输入继承；补齐来源，不改写原输入账本。 */
export async function inheritRoleMemoryInputBackfill(db:Db,owner:string,row:MemoryInputOrigin,base:ArtifactProvenance,history:MemoryInputHistory={active:new Set(),sources:new Map()}):Promise<ArtifactProvenance>{
 if(row.input_at!==undefined&&(!(row.input_at instanceof Date)||!(row.content_at instanceof Date)||row.input_at<row.content_at||row.input_at<row.candidate_at||row.input_hash!==row.version_hash))throw unavailable()
 if(row.input_origin!==undefined&&row.input_origin!==null){
  if(row.input_provenance==null)throw unavailable()
  const extra=readDerivedSourceProvenance(row.input_provenance)
  if(row.input_origin==='historical')return mergeArtifactInputProvenance(base,extra)
  if(row.input_origin!=='captured'||hasSources(extra)||row.memory_provenance==null)throw new WorkError('teloa/storage-corrupt','员工经验的输入登记与固定来源不一致。')
  return mergeArtifactInputProvenance(base,readDerivedSourceProvenance(row.memory_provenance))
 }
 const key=JSON.stringify([owner,row.memory_id])
 if(history.active.has(key))throw unavailable()
 if(!history.sources.has(key)){
  if(history.sources.size+history.active.size>=4096)throw unavailable()
  history.active.add(key)
  try{history.sources.set(key,await captureHistoricalMemory(db,owner,row,history))}finally{history.active.delete(key)}
 }
 const source=history.sources.get(key);if(!source)throw unavailable()
 return mergeArtifactInputProvenance(base,source)
}
export async function migrateRoleMemoryInputBackfills(db:Db){
 await db.query(`declare teloa_memory_input_history no scroll cursor for
  select m.*,m.id memory_id,s.provenance memory_provenance,prior.previous from teloa_role_memories m
  left join teloa_role_memory_source_snapshots s on s.owner_id=m.owner_id and s.memory_id=m.id
  left join lateral(select jsonb_agg(jsonb_build_object('origin',b.origin,'provenance',b.provenance) order by b.generation) previous from teloa_role_memory_input_backfills b where b.owner_id=m.owner_id and b.memory_id=m.id and b.generation<${roleMemoryInputGeneration}) prior on true
  where not exists(select 1 from teloa_role_memory_input_backfills b where b.owner_id=m.owner_id and b.memory_id=m.id and b.generation=${roleMemoryInputGeneration})
  order by m.candidate_at,m.id`)
 for(;;){const rows=(await db.query('fetch forward 100 from teloa_memory_input_history')).rows;if(!rows.length)break
  for(const row of rows){
   let provenance:ArtifactProvenance|null=null
   try{provenance=await inheritRoleMemoryInputBackfill(db,row.owner_id,row,empty())}catch(error){if(!(error instanceof WorkError&&['teloa/source-unavailable','teloa/storage-corrupt','teloa/invalid-input'].includes(error.code)))throw error}
   await db.query("insert into teloa_role_memory_input_backfills values($1,$2,$3,'historical',$4) on conflict do nothing",[row.owner_id,row.memory_id,roleMemoryInputGeneration,provenance===null?null:JSON.stringify(provenance)])
  }
 }
 await db.query('close teloa_memory_input_history')
}
