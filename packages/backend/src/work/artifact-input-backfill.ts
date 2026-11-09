import type {Pool,PoolClient} from 'pg'
import {WorkError,savedArtifactSource,type SavedArtifactSource} from '@teloa/contract'
import {captureWorkSourceProvenance,readDerivedSourceProvenance,type ArtifactProvenance,type ArtifactSourceReference} from './artifact-provenance.ts'
import {uniqueDerivedResources} from './derived-resource-sources.ts'

type Db=Pick<PoolClient,'query'>
const empty=():ArtifactProvenance=>({projects:[],parents:[]})
const unavailable=()=>new WorkError('teloa/source-unavailable','旧成果的资料输入依据无法核验，不能用于新的工作；原件与历史仍可查看。')
const hasSources=(source:ArtifactProvenance)=>!!(source.projects.length||source.parents.length||source.resources?.length)
export function mergeArtifactInputProvenance(base:ArtifactProvenance,extra:ArtifactProvenance):ArtifactProvenance{
 return readDerivedSourceProvenance({projects:[...new Map([...base.projects,...extra.projects].map(item=>[JSON.stringify(item),item])).values()],parents:[...new Map([...base.parents,...extra.parents].map(item=>[item.artifactId+':'+item.version,item])).values()],resources:uniqueDerivedResources([...base.resources??[],...extra.resources??[]])})
}
/** 代次只表示已执行本次输入来源补迁，不宣称所有历史执行入口的来源都已补全。 */
export async function initializeArtifactInputBackfills(pool:Pool){await pool.query(`
 create table if not exists teloa_artifact_input_backfills(
  owner_id text not null,artifact_id uuid not null,number integer not null,generation integer not null,
  origin text not null check(origin in ('captured','historical')),provenance jsonb,
  primary key(owner_id,artifact_id,number,generation),
  foreign key(owner_id,artifact_id,number) references teloa_artifact_versions(owner_id,artifact_id,number),
  check(origin<>'captured' or provenance is not null)
 );
 create or replace function teloa_reject_artifact_input_backfill_mutation() returns trigger language plpgsql as $$ begin raise exception 'artifact input backfills are immutable'; end $$;
 drop trigger if exists teloa_artifact_input_backfills_immutable on teloa_artifact_input_backfills;
 create trigger teloa_artifact_input_backfills_immutable before update or delete on teloa_artifact_input_backfills for each row execute function teloa_reject_artifact_input_backfill_mutation();
`)}
/** 新版本与原来源快照同事务登记；零资料输入是已记录的结果，不与旧缺失证据混淆。 */
export async function recordArtifactInputCapture(db:Db,owner:string,ref:ArtifactSourceReference){
 await db.query("insert into teloa_artifact_input_backfills values($1,$2,$3,2,'captured',$4)",[owner,ref.artifactId,ref.version,JSON.stringify(empty())])
}
async function captureHistoricalInputs(db:Db,owner:string,ref:ArtifactSourceReference,source:SavedArtifactSource,base:ArtifactProvenance,before:Date,previousCaptured:boolean):Promise<ArtifactProvenance>{
 if(!(before instanceof Date)||!Number.isFinite(before.getTime()))throw unavailable()
 const sessions=new Set(base.projects.flatMap(project=>project.sessionId?[project.sessionId]:[]))
 const present=(await db.query("select to_regclass('teloa_artifact_revision_producers') is not null and to_regclass('teloa_task_runs') is not null present")).rows[0]?.present
 if(present)for(const row of (await db.query(`select r.session_id from teloa_artifact_revision_producers p join teloa_task_runs r on r.owner_id=p.owner_id and r.id=p.run_id
  where p.owner_id=$1 and p.artifact_id=$2 and p.number=$3 and r.created_at<=$4`,[owner,ref.artifactId,ref.version,before])).rows)sessions.add(row.session_id)
 // 只补实际工作输入，不重新猜测文件的最早原件：已读发布版的普通副本不能重新挂上原始资料。
 const captured=await captureWorkSourceProvenance(db,owner,source,[...sessions],before)
 captured.parents=captured.parents.filter(parent=>parent.artifactId!==ref.artifactId||parent.version<ref.version)
 if(!hasSources(mergeArtifactInputProvenance(base,captured))&&!previousCaptured)throw unavailable()
 return captured
}
/** 分批补充已冻结的旧快照；原正文、版本、原来源、成员资格及发布记录一律不改写。 */
export async function migrateArtifactInputBackfills(pool:Pool){
 const db=await pool.connect()
 try{
  await db.query('begin');await db.query("select pg_advisory_xact_lock(hashtextextended('teloa/artifact-input-backfills/v2',0))")
  await db.query(`declare teloa_artifact_inputs_history no scroll cursor for
   select v.owner_id,v.artifact_id,v.number,v.source,v.created_at,s.provenance,prior.origin previous_origin
   from teloa_artifact_versions v join teloa_artifact_source_snapshots s using(owner_id,artifact_id,number)
   left join teloa_artifact_input_backfills prior on prior.owner_id=v.owner_id and prior.artifact_id=v.artifact_id and prior.number=v.number and prior.generation=1
   where v.source->>'kind'<>'publication' and not exists(select 1 from teloa_artifact_input_backfills b where b.owner_id=v.owner_id and b.artifact_id=v.artifact_id and b.number=v.number and b.generation=2)
   order by v.created_at,v.owner_id,v.artifact_id,v.number`)
  for(;;){const rows=(await db.query('fetch forward 100 from teloa_artifact_inputs_history')).rows;if(!rows.length)break
   for(const row of rows){
    let provenance:ArtifactProvenance|null=null
    try{provenance=await captureHistoricalInputs(db,row.owner_id,{artifactId:row.artifact_id,version:row.number},savedArtifactSource(row.source),readDerivedSourceProvenance(row.provenance),row.created_at,row.previous_origin==='captured')}catch(error){if(!(error instanceof WorkError&&['teloa/source-unavailable','teloa/storage-corrupt','teloa/invalid-input'].includes(error.code)))throw error}
    // 已记录的零输入沿旧捕获凭据保留；新补齐的非空来源仍作为独立历史追加记录。
    const origin=provenance&&!hasSources(mergeArtifactInputProvenance(readDerivedSourceProvenance(row.provenance),provenance))&&row.previous_origin==='captured'?'captured':'historical'
    await db.query('insert into teloa_artifact_input_backfills values($1,$2,$3,2,$4,$5) on conflict do nothing',[row.owner_id,row.artifact_id,row.number,origin,provenance===null?null:JSON.stringify(provenance)])
   }
  }
  await db.query('close teloa_artifact_inputs_history');await db.query('commit')
 }catch(error){await db.query('rollback');throw error}finally{db.release()}
}
export function readArtifactInputBackfill(base:ArtifactProvenance,row:{input_origin?:unknown;input_provenance?:unknown}):ArtifactProvenance{
 if(row.input_provenance==null)throw unavailable()
 const extra=readDerivedSourceProvenance(row.input_provenance)
 if(row.input_origin==='captured'){
  if(hasSources(extra))throw new WorkError('teloa/storage-corrupt','成果的输入来源登记与原快照不一致。')
  return base
 }
 if(row.input_origin!=='historical')throw unavailable()
 const merged=mergeArtifactInputProvenance(base,extra)
 if(!hasSources(merged))throw unavailable()
 return merged
}
