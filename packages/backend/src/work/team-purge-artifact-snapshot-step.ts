import type {Pool,PoolClient} from 'pg'
import {WorkError,artifactFileMaxBytes} from '@teloa/contract'
import type {TeamConfigurationActor} from './team-configuration-revisions.ts'
import type {WorkAccessLease} from './work-access.ts'
import {TeamPurgeCommandService} from './team-purge-commands.ts'
import type {TeamPurgeArtifactStepPorts} from './team-purge-artifact-step.ts'
import {teamPurgeArtifactRows} from './team-purge-artifact-adapters.ts'
import {requireTeamPurgeManifest,teamPurgeManifestEvidenceHash as hash,type TeamPurgeManifest} from './team-purge-manifests.ts'
import {readTeamPurgeStepReceipt,writeTeamPurgeStepReceipt,type TeamPurgeStepReceipt} from './team-purge-step-receipts.ts'
import {lockTeamWorkLifecycle} from './team-work-lifecycle.ts'
import {lockBusinessConfiguration} from './business-configuration-lock.ts'
import {readStoredArtifactSnapshot} from './artifact-snapshots.ts'
import {artifactSnapshotReferencesSql} from './artifact-snapshot-references.ts'

const step='artifact-snapshots/v1' as const
export type TeamPurgeArtifactSnapshotReceipt=TeamPurgeStepReceipt<typeof step>
const conflict=()=>new WorkError('teloa/version-conflict','成果文件、共享引用或原清除集合已变化。')
function current(lease:WorkAccessLease){
 if(!lease||typeof lease.assertCurrent!=='function')throw new WorkError('teloa/forbidden','清除成果文件需要当前执行许可。')
 const result:unknown=lease.assertCurrent();if(result!==undefined){void Promise.resolve(result).catch(()=>{});throw new WorkError('teloa/forbidden','清除成果文件需要同步许可。')}
}
function selected(manifest:TeamPurgeManifest){
 const rows=manifest.body.database.rows.filter(row=>row.table==='teloa_artifact_snapshots'),items=manifest.body.files.items.filter(item=>item.store==='artifact-snapshot')
 const byId=new Map(items.map(item=>[item.id,item]))
 if(rows.length!==items.length)throw new WorkError('teloa/invalid-input','成果文件与数据库行清单必须逐项对应。')
 for(const row of rows){
  const item=byId.get(row.key.snapshot_id as string)
  if(Object.keys(row.key).sort().join(',')!=='owner_id,snapshot_id'||row.key.owner_id!==manifest.body.ownerId||!item||row.action!==item.action||row.referenceHash!==item.referenceHash)throw new WorkError('teloa/invalid-input','成果文件的身份、处置或引用证据不一致。')
 }
 return {rows,items,byId}
}
async function schema(db:PoolClient,check:()=>void){
 const foreignKeys=(await db.query(`select n.nspname,c.relname,fk.confdeltype,fk.confupdtype,fk.condeferrable,fk.convalidated,fk.confmatchtype,
  array(select a.attname::text from unnest(fk.conkey) with ordinality k(attnum,ord) join pg_attribute a on a.attrelid=c.oid and a.attnum=k.attnum order by k.ord) columns,
  array(select a.attname::text from unnest(fk.confkey) with ordinality k(attnum,ord) join pg_attribute a on a.attrelid=fk.confrelid and a.attnum=k.attnum order by k.ord) target_columns
  from pg_constraint fk join pg_class c on c.oid=fk.conrelid join pg_namespace n on n.oid=c.relnamespace
  where fk.contype='f' and fk.confrelid='public.teloa_artifact_snapshots'::regclass`)).rows
 check()
 const key=foreignKeys[0]
 if(foreignKeys.length!==1||key.nspname!=='public'||key.relname!=='teloa_artifact_files'||key.columns.join(',')!=='owner_id,snapshot_id'||key.target_columns.join(',')!=='owner_id,snapshot_id'||key.confdeltype!=='a'||key.confupdtype!=='a'||key.condeferrable||!key.convalidated||key.confmatchtype!=='s')throw new WorkError('teloa/dependency-unavailable','成果文件存在尚未适配的数据库引用。')
 const triggers=(await db.query(`select c.relname,t.tgname,t.tgenabled,t.tgtype,p.proname,pn.nspname from pg_trigger t
  join pg_class c on c.oid=t.tgrelid join pg_namespace n on n.oid=c.relnamespace join pg_proc p on p.oid=t.tgfoid join pg_namespace pn on pn.oid=p.pronamespace
  where n.nspname='public' and not t.tgisinternal and (c.relname,t.tgname) in (
   ('teloa_artifact_versions','teloa_version_snapshot_references'),('teloa_artifact_publications','teloa_publication_snapshot_references'),
   ('teloa_artifact_snapshots','teloa_snapshot_storage_guard'),('teloa_artifact_snapshot_lifecycle','teloa_snapshot_lifecycle_guard'))`)).rows
 check()
 const expected=new Map([
  ['teloa_version_snapshot_references',{type:23,fn:'teloa_check_version_snapshot_references'}],['teloa_publication_snapshot_references',{type:7,fn:'teloa_check_publication_snapshot_references'}],
  ['teloa_snapshot_storage_guard',{type:23,fn:'teloa_guard_snapshot_storage'}],['teloa_snapshot_lifecycle_guard',{type:31,fn:'teloa_guard_snapshot_lifecycle'}]
 ])
 if(triggers.length!==expected.size||triggers.some(row=>row.tgenabled!=='O'||row.nspname!=='public'||row.tgtype!==expected.get(row.tgname)?.type||row.proname!==expected.get(row.tgname)?.fn))throw new WorkError('teloa/dependency-unavailable','成果文件的并发引用与永久清除保护未就绪。')
}

/** 原成果步骤已落定后，按同一清单原子删除文件快照并保留共享项；不触碰原生附件或消息快照。 */
export class TeamPurgeArtifactSnapshotStepService{
 readonly pool:Pool;readonly identity:{now:()=>string};readonly ports:TeamPurgeArtifactStepPorts|undefined
 constructor(pool:Pool,identity:{now:()=>string},ports?:TeamPurgeArtifactStepPorts){this.pool=pool;this.identity=identity;this.ports=ports}
 async execute(actor:TeamConfigurationActor,input:unknown,signal:AbortSignal):Promise<TeamPurgeArtifactSnapshotReceipt>{
  signal.throwIfAborted()
  if(!actor||typeof actor.ownerId!=='string'||!Array.isArray(actor.scopeIds))throw new WorkError('teloa/forbidden','需要当前本人范围。')
  actor=Object.freeze({ownerId:actor.ownerId,scopeIds:Object.freeze([...actor.scopeIds])})
  const command=await new TeamPurgeCommandService(this.pool,this.identity).get(actor,input)
  if(!command)throw new WorkError('teloa/not-found','原清除命令不存在。')
  Object.freeze(command)
  if(command.state!=='started')throw new WorkError('teloa/conflict','原清除命令尚未持久开始。')
  if(!this.ports?.authorize||!this.ports.verifyReferences)throw new WorkError('teloa/forbidden','成果文件清除尚未装配当前授权与全局引用核对。')
  const authorized=await this.ports.authorize(actor,command),check=()=>{signal.throwIfAborted();current(authorized);signal.throwIfAborted()};check()
  const db=await this.pool.connect(),{ownerId}=actor,{scope,requestId,manifestHash}=command.request
  try{
   check();await db.query('begin');await db.query('select pg_advisory_xact_lock(hashtextextended($1,0))',[JSON.stringify(['teloa/team-purge-request',ownerId,requestId])])
   await lockTeamWorkLifecycle(db,ownerId,scope);await lockBusinessConfiguration(db,ownerId,scope);check()
   const manifest=await requireTeamPurgeManifest(db,actor,command.request),{rows,items,byId}=selected(manifest),targets=rows.filter(row=>row.action==='purge')
   const expected={ownerId,requestId,step,manifestHash,selectionHash:hash({rows,items}),deletedCount:targets.length},prior=await readTeamPurgeStepReceipt(db,expected)
   if(prior){check();await db.query('commit');check();return prior}
   const records=teamPurgeArtifactRows(manifest),recordReceipt=await readTeamPurgeStepReceipt(db,{ownerId,requestId,step:'artifact-records/v1',manifestHash,selectionHash:hash(records),deletedCount:records.length})
   if(!recordReceipt)throw new WorkError('teloa/conflict','请先完成同一原清单的成果记录清除。',{reason:'artifact-records-pending'})
   // 生命周期先于正文加锁；共享键锁允许普通读写并行，清除的排他锁阻止迟到引用或重复保存。
   await db.query('lock table public.teloa_artifact_snapshot_lifecycle,public.teloa_artifact_snapshots,public.teloa_artifact_versions,public.teloa_artifact_publications in row exclusive mode');check()
   if(rows.length)await schema(db,check)
   const lifecycle=rows.length?(await db.query(`select snapshot_id,state from public.teloa_artifact_snapshot_lifecycle where owner_id=$1 and snapshot_id=any($2::text[]) order by snapshot_id for update`,[ownerId,items.map(item=>item.id)])).rows:[]
   check();if(lifecycle.length!==rows.length||lifecycle.some(row=>row.state!=='live'))throw conflict()
   const actual=rows.length?(await db.query(`select snapshot_id,encode(sha256(convert_to(to_jsonb(s)::text,'UTF8')),'hex') row_hash,octet_length(content::text) content_size
    from public.teloa_artifact_snapshots s where owner_id=$1 and snapshot_id=any($2::text[]) order by snapshot_id for update of s`,[ownerId,items.map(item=>item.id)])).rows:[]
   check();if(actual.length!==rows.length)throw conflict()
   const fixed=new Map(rows.map(row=>[row.key.snapshot_id,row]))
   for(const row of actual)if(fixed.get(row.snapshot_id)?.rowHash!==row.row_hash||!Number.isSafeInteger(row.content_size)||row.content_size<1||row.content_size>artifactFileMaxBytes*2)throw conflict()
   const verified=await this.ports.verifyReferences(db,actor,manifest),validate=()=>{check();current(verified);check()};validate()
   if(targets.length){
    const references=(await db.query(`with reference_facts as (${artifactSnapshotReferencesSql(true)}) select snapshot_id from reference_facts limit 1`,[ownerId,targets.map(row=>row.key.snapshot_id)])).rows
    validate();if(references.length)throw new WorkError('teloa/version-conflict','原清单中的待清除文件仍被成果或独立发布使用。',{reason:'artifact-snapshot-retained'})
   }
   const nativeIds=new Set(manifest.body.native.sessions.filter(row=>row.action==='purge').map(row=>row.sessionId)),rootIds=new Set(records.filter(row=>row.table==='teloa_artifacts').map(row=>row.key.id))
   const indexed=new Set(records.filter(row=>row.table==='teloa_artifact_files'&&rootIds.has(row.key.artifact_id)).map(row=>row.key.snapshot_id))
   for(let offset=0;offset<actual.length;){
    validate();let bytes=0;const batch:typeof actual=[]
    while(offset<actual.length&&batch.length<8&&(batch.length===0||bytes+actual[offset]!.content_size<=16*1024*1024)){const row=actual[offset++]!;batch.push(row);bytes+=row.content_size}
    const contents=(await db.query('select snapshot_id,content from teloa_artifact_snapshots where owner_id=$1 and snapshot_id=any($2::text[]) order by snapshot_id',[ownerId,batch.map(row=>row.snapshot_id)])).rows
    validate();if(contents.length!==batch.length)throw conflict()
    for(let i=0;i<contents.length;i++){
     validate();const content=contents[i]!,id=batch[i]!.snapshot_id;if(content.snapshot_id!==id)throw conflict()
     const file=readStoredArtifactSnapshot(id,content.content),item=byId.get(id)!
     if(file.bytes!==item.bytes||file.sha256!==item.sha256)throw conflict()
     if(item.action==='purge'&&!nativeIds.has(file.sessionId)&&!indexed.has(id))throw new WorkError('teloa/version-conflict','文件不属于已完成的原成果集合或原生清除集合。')
    }
   }
   if(targets.length){
    validate();await db.query("select set_config('teloa.team_purge_owner',$1,true),set_config('teloa.team_purge_request',$2,true),set_config('teloa.team_purge_manifest',$3,true),set_config('teloa.team_purge_step',$4,true)",[ownerId,requestId,manifestHash,step]);validate()
    const fixed=JSON.stringify(targets.map(row=>({id:row.key.snapshot_id,hash:row.rowHash})))
    const sealed=await db.query(`update public.teloa_artifact_snapshot_lifecycle s set state='purged',request_id=$3,manifest_hash=$4,row_hash=fixed.hash
     from jsonb_to_recordset($2::jsonb) fixed(id text,hash text) where s.owner_id=$1 and s.snapshot_id=fixed.id and s.state='live'`,[ownerId,fixed,requestId,manifestHash])
    validate();if(sealed.rowCount!==targets.length)throw conflict()
    const removed=await db.query(`delete from public.teloa_artifact_snapshots s using jsonb_to_recordset($2::jsonb) fixed(id text,hash text)
     where s.owner_id=$1 and s.snapshot_id=fixed.id and encode(sha256(convert_to(to_jsonb(s)::text,'UTF8')),'hex')=fixed.hash`,[ownerId,fixed])
    validate();if(removed.rowCount!==targets.length)throw conflict()
   }
   validate();const receipt=await writeTeamPurgeStepReceipt(db,expected,this.identity.now(),recordReceipt.completedAt)
   validate();await db.query('commit');check();return receipt
  }catch(error){await db.query('rollback').catch(()=>{});throw error}finally{db.release()}
 }
}
