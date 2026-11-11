import type {Pool} from 'pg'
import {WorkError} from '@teloa/contract'
import type {TeamConfigurationActor} from './team-configuration-revisions.ts'
import type {WorkAccessLease} from './work-access.ts'
import {TeamPurgeCommandService} from './team-purge-commands.ts'
import type {TeamPurgeArtifactStepPorts} from './team-purge-artifact-step.ts'
import {teamPurgeArtifactRows} from './team-purge-artifact-adapters.ts'
import {requireTeamPurgeManifest,teamPurgeManifestEvidenceHash as hash,type TeamPurgeManifest} from './team-purge-manifests.ts'
import {readTeamPurgeStepReceipt,writeTeamPurgeStepReceipt,type TeamPurgeStepReceipt} from './team-purge-step-receipts.ts'
import {lockTeamWorkLifecycle} from './team-work-lifecycle.ts'
import {lockBusinessConfiguration} from './business-configuration-lock.ts'
import {readStoredArtifactMessage} from './artifact-messages.ts'
import {artifactSnapshotReferencesSql} from './artifact-snapshot-references.ts'
import {assertArtifactSnapshotPurgeSchema} from './team-purge-snapshot-schema.ts'

const step='artifact-messages/v1' as const
export type TeamPurgeArtifactMessageReceipt=TeamPurgeStepReceipt<typeof step>
const conflict=()=>new WorkError('teloa/version-conflict','成果消息、共享引用或原清除集合已变化。')
function current(lease:WorkAccessLease){
 if(!lease||typeof lease.assertCurrent!=='function')throw new WorkError('teloa/forbidden','清除成果消息需要当前执行许可。')
 const result:unknown=lease.assertCurrent();if(result!==undefined){void Promise.resolve(result).catch(()=>{});throw new WorkError('teloa/forbidden','清除成果消息需要同步许可。')}
}
function selected(manifest:TeamPurgeManifest){
 const rows=manifest.body.database.rows.filter(row=>row.table==='teloa_artifact_message_snapshots')
 for(const row of rows)if(Object.keys(row.key).sort().join(',')!=='owner_id,snapshot_id'||row.key.owner_id!==manifest.body.ownerId||typeof row.key.snapshot_id!=='string'||!/^[a-f0-9]{64}$/.test(row.key.snapshot_id))throw new WorkError('teloa/invalid-input','成果消息清除主键或本人身份不正确。')
 return rows
}

/** 只清除原成果步骤之后的消息正文；图片附件及团队最终身份由各自固定步骤处理。 */
export class TeamPurgeArtifactMessageStepService{
 readonly pool:Pool;readonly identity:{now:()=>string};readonly ports:TeamPurgeArtifactStepPorts|undefined
 constructor(pool:Pool,identity:{now:()=>string},ports?:TeamPurgeArtifactStepPorts){this.pool=pool;this.identity=identity;this.ports=ports}
 async execute(actor:TeamConfigurationActor,input:unknown,signal:AbortSignal):Promise<TeamPurgeArtifactMessageReceipt>{
  signal.throwIfAborted()
  if(!actor||typeof actor.ownerId!=='string'||!Array.isArray(actor.scopeIds))throw new WorkError('teloa/forbidden','需要当前本人范围。')
  actor=Object.freeze({ownerId:actor.ownerId,scopeIds:Object.freeze([...actor.scopeIds])})
  const command=await new TeamPurgeCommandService(this.pool,this.identity).get(actor,input)
  if(!command)throw new WorkError('teloa/not-found','原清除命令不存在。')
  Object.freeze(command)
  if(command.state!=='started')throw new WorkError('teloa/conflict','原清除命令尚未持久开始。')
  if(!this.ports?.authorize||!this.ports.verifyReferences)throw new WorkError('teloa/forbidden','成果消息清除尚未装配当前授权与全局引用核对。')
  const authorized=await this.ports.authorize(actor,command),check=()=>{signal.throwIfAborted();current(authorized);signal.throwIfAborted()};check()
  const db=await this.pool.connect(),{ownerId}=actor,{scope,requestId,manifestHash}=command.request
  try{
   check();await db.query('begin');await db.query('select pg_advisory_xact_lock(hashtextextended($1,0))',[JSON.stringify(['teloa/team-purge-request',ownerId,requestId])])
   await lockTeamWorkLifecycle(db,ownerId,scope);await lockBusinessConfiguration(db,ownerId,scope);check()
   const manifest=await requireTeamPurgeManifest(db,actor,command.request),rows=selected(manifest),targets=rows.filter(row=>row.action==='purge')
   const expected={ownerId,requestId,step,manifestHash,selectionHash:hash(rows),deletedCount:targets.length},prior=await readTeamPurgeStepReceipt(db,expected)
   if(prior){check();await db.query('commit');check();return prior}
   const records=teamPurgeArtifactRows(manifest),recordReceipt=await readTeamPurgeStepReceipt(db,{ownerId,requestId,step:'artifact-records/v1',manifestHash,selectionHash:hash(records),deletedCount:records.length})
   if(!recordReceipt)throw new WorkError('teloa/conflict','请先完成同一原清单的成果记录清除。',{reason:'artifact-records-pending'})
   await db.query('lock table public.teloa_artifact_message_lifecycle,public.teloa_artifact_message_snapshots,public.teloa_artifact_versions,public.teloa_artifact_publications in row exclusive mode');check()
   if(rows.length)await assertArtifactSnapshotPurgeSchema(db,'message',check)
   const ids=rows.map(row=>row.key.snapshot_id),lifecycle=rows.length?(await db.query('select snapshot_id,state from public.teloa_artifact_message_lifecycle where owner_id=$1 and snapshot_id=any($2::text[]) order by snapshot_id for update',[ownerId,ids])).rows:[]
   check();if(lifecycle.length!==rows.length||lifecycle.some(row=>row.state!=='live'))throw conflict()
   const actual=rows.length?(await db.query(`select snapshot_id,encode(sha256(convert_to(to_jsonb(s)::text,'UTF8')),'hex') row_hash,octet_length(content::text) content_size
    from public.teloa_artifact_message_snapshots s where owner_id=$1 and snapshot_id=any($2::text[]) order by snapshot_id for update of s`,[ownerId,ids])).rows:[]
   check();if(actual.length!==rows.length)throw conflict()
   const fixed=new Map(rows.map(row=>[row.key.snapshot_id,row]))
   for(const row of actual)if(fixed.get(row.snapshot_id)?.rowHash!==row.row_hash||!Number.isSafeInteger(row.content_size)||row.content_size<1||row.content_size>512*1024)throw conflict()
   const verified=await this.ports.verifyReferences(db,actor,manifest),validate=()=>{check();current(verified);check()};validate()
   if(targets.length){
    const references=(await db.query(`with reference_facts as (${artifactSnapshotReferencesSql(true,'message')}) select snapshot_id from reference_facts limit 1`,[ownerId,targets.map(row=>row.key.snapshot_id)])).rows
    validate();if(references.length)throw new WorkError('teloa/version-conflict','原清单中的待清除消息仍被成果或独立发布使用。',{reason:'artifact-message-retained'})
   }
   const nativeIds=new Set(manifest.body.native.sessions.filter(row=>row.action==='purge').map(row=>row.sessionId)),rootIds=new Set(records.filter(row=>row.table==='teloa_artifacts').map(row=>row.key.id))
   const indexed=new Set(records.filter(row=>row.table==='teloa_artifact_messages'&&rootIds.has(row.key.artifact_id)).map(row=>row.key.snapshot_id))
   for(let offset=0;offset<actual.length;){
    validate();let bytes=0;const batch:typeof actual=[]
    while(offset<actual.length&&batch.length<64&&(batch.length===0||bytes+actual[offset]!.content_size<=4*1024*1024)){const row=actual[offset++]!;batch.push(row);bytes+=row.content_size}
    const contents=(await db.query('select snapshot_id,content from teloa_artifact_message_snapshots where owner_id=$1 and snapshot_id=any($2::text[]) order by snapshot_id',[ownerId,batch.map(row=>row.snapshot_id)])).rows
    validate();if(contents.length!==batch.length)throw conflict()
    for(let i=0;i<contents.length;i++){
     validate();const content=contents[i]!,id=batch[i]!.snapshot_id;if(content.snapshot_id!==id)throw conflict()
     const message=readStoredArtifactMessage(id,content.content)
     if(fixed.get(id)!.action==='purge'&&!nativeIds.has(message.sessionId)&&!indexed.has(id))throw new WorkError('teloa/version-conflict','消息不属于已完成的原成果集合或原生清除集合。')
    }
   }
   if(targets.length){
    validate();await db.query("select set_config('teloa.team_purge_owner',$1,true),set_config('teloa.team_purge_request',$2,true),set_config('teloa.team_purge_manifest',$3,true),set_config('teloa.team_purge_step',$4,true)",[ownerId,requestId,manifestHash,step]);validate()
    const fixed=JSON.stringify(targets.map(row=>({id:row.key.snapshot_id,hash:row.rowHash})))
    const sealed=await db.query(`update public.teloa_artifact_message_lifecycle s set state='purged',request_id=$3,manifest_hash=$4,row_hash=fixed.hash
     from jsonb_to_recordset($2::jsonb) fixed(id text,hash text) where s.owner_id=$1 and s.snapshot_id=fixed.id and s.state='live'`,[ownerId,fixed,requestId,manifestHash])
    validate();if(sealed.rowCount!==targets.length)throw conflict()
    const removed=await db.query(`delete from public.teloa_artifact_message_snapshots s using jsonb_to_recordset($2::jsonb) fixed(id text,hash text)
     where s.owner_id=$1 and s.snapshot_id=fixed.id and encode(sha256(convert_to(to_jsonb(s)::text,'UTF8')),'hex')=fixed.hash`,[ownerId,fixed])
    validate();if(removed.rowCount!==targets.length)throw conflict()
   }
   validate();const receipt=await writeTeamPurgeStepReceipt(db,expected,this.identity.now(),recordReceipt.completedAt)
   validate();await db.query('commit');check();return receipt
  }catch(error){await db.query('rollback').catch(()=>{});throw error}finally{db.release()}
 }
}
