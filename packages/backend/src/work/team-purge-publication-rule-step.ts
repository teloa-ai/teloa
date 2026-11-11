import type {Pool,PoolClient} from 'pg'
import {WorkError} from '@teloa/contract'
import type {TeamConfigurationActor} from './team-configuration-revisions.ts'
import type {TeamPurgeArtifactStepPorts} from './team-purge-artifact-step.ts'
import {TeamPurgeCommandService} from './team-purge-commands.ts'
import {requireTeamPurgeManifest,teamPurgeManifestEvidenceHash as hash,type TeamPurgeDatabaseRow} from './team-purge-manifests.ts'
import {lockTeamWorkLifecycle} from './team-work-lifecycle.ts'
import {lockBusinessConfiguration} from './business-configuration-lock.ts'
import {teamPurgeArtifactRows} from './team-purge-artifact-adapters.ts'
import {readTeamPurgeStepReceipt,writeTeamPurgeStepReceipt,type TeamPurgeStepReceipt} from './team-purge-step-receipts.ts'
import {teamPurgePublicationRuleAdapters as adapters,publicationRulePurgeCandidates,readPublicationRulePurgeRows,publicationRulePurgeReferenceHash,assertPublicationRulePurgeLease as current} from './team-purge-publication-rules.ts'
import {assertPublicationRulePurgeSchema} from './team-purge-publication-rule-schema.ts'

const step='publication-rules/v1' as const
export type TeamPurgePublicationRuleReceipt=TeamPurgeStepReceipt<typeof step>
const conflict=()=>new WorkError('teloa/version-conflict','发布规则的完整历史、归属或删除集合已变化，请沿原清除请求核对。')
const rowKey=(row:TeamPurgeDatabaseRow)=>row.table+':'+hash(row.key)

/** 删除集合严格不变；保留规则可追加正常历史，不能因其他团队继续维护而使原请求无法恢复。 */
async function verifyRows(db:PoolClient,owner:string,scope:string,fixed:readonly TeamPurgeDatabaseRow[],actual:readonly TeamPurgeDatabaseRow[],check:()=>void){
 const byKey=new Map(actual.map(row=>[rowKey(row),row])),fixedByKey=new Map(fixed.map(row=>[rowKey(row),row])),purge=fixed.filter(row=>row.action==='purge')
 if(actual.filter(row=>row.action==='purge').length!==purge.length)throw conflict()
 for(const row of purge){const current=byKey.get(rowKey(row));if(!current||hash(current)!==hash(row))throw conflict()}
 const heads=fixed.filter(row=>row.table==='teloa_artifact_publication_rules'),currentHeads=actual.filter(row=>row.table==='teloa_artifact_publication_rules')
 if(heads.length!==currentHeads.length||heads.some(row=>byKey.get(rowKey(row))?.action!==row.action))throw conflict()
 const retained=fixed.filter(row=>row.action==='retain'),retainedKeys=new Set(retained.map(rowKey)),originalHeads:{id:string;version:number;hash:string}[]=[]
 const groups=new Map<string,TeamPurgeDatabaseRow[]>()
 for(const row of actual){const group=groups.get(row.referenceHash)??[];group.push(row);groups.set(row.referenceHash,group)}
 for(const head of heads.filter(row=>row.action==='retain')){
  const id=head.key.rule_id as string,versions=retained.filter(row=>row.table==='teloa_artifact_publication_rule_versions'&&row.key.rule_id===id).sort((a,b)=>Number(a.key.version)-Number(b.key.version))
  if(!versions.length||versions.some((row,i)=>row.key.version!==i+1))throw conflict()
  originalHeads.push({id,version:versions.length,hash:head.rowHash})
  // 实际读取器按规则输出“头、版本、命令”；只取原清单中的不可变部分即可恢复原引用摘要。
  const group=(groups.get(byKey.get(rowKey(head))!.referenceHash)??[]).filter(row=>retainedKeys.has(rowKey(row)))
  const original=group.map(row=>row.table==='teloa_artifact_publication_rules'?head:row)
  const referenceHash=publicationRulePurgeReferenceHash(owner,scope,id,'retain',original.map(({action:_,referenceHash:__,...row})=>row))
  for(const row of original){const previous=fixedByKey.get(rowKey(row));if(!previous||previous.referenceHash!==referenceHash||previous.rowHash!==row.rowHash)throw conflict()}
 }
 for(const row of retained){const current=byKey.get(rowKey(row));if(!current||current.action!=='retain'||row.table!=='teloa_artifact_publication_rules'&&current.rowHash!==row.rowHash)throw conflict()}
 if(originalHeads.length){
  const confirmed=(await db.query(`select h.rule_id from teloa_artifact_publication_rules h join jsonb_to_recordset($2::jsonb) fixed(id uuid,version integer,hash text) on h.rule_id=fixed.id
   where h.owner_id=$1 and h.version>=fixed.version
    and encode(sha256(convert_to(jsonb_set(to_jsonb(h),'{version}',to_jsonb(fixed.version))::text,'UTF8')),'hex')=fixed.hash`,[owner,JSON.stringify(originalHeads)])).rows
  check();if(confirmed.length!==originalHeads.length)throw conflict()
 }
}

/** 成果及其待办先删除；规则正文、永久身份和步骤回执在同一事务提交。 */
export class TeamPurgePublicationRuleStepService{
 readonly pool:Pool;readonly identity:{now:()=>string};readonly ports:TeamPurgeArtifactStepPorts|undefined
 constructor(pool:Pool,identity:{now:()=>string},ports?:TeamPurgeArtifactStepPorts){this.pool=pool;this.identity=identity;this.ports=ports}
 async execute(actor:TeamConfigurationActor,input:unknown,signal:AbortSignal):Promise<TeamPurgePublicationRuleReceipt>{
  signal.throwIfAborted()
  if(!actor||typeof actor.ownerId!=='string'||!Array.isArray(actor.scopeIds))throw new WorkError('teloa/forbidden','需要当前本人范围。')
  actor=Object.freeze({ownerId:actor.ownerId,scopeIds:Object.freeze([...actor.scopeIds])})
  const command=await new TeamPurgeCommandService(this.pool,this.identity).get(actor,input)
  if(!command)throw new WorkError('teloa/not-found','原清除命令不存在。')
  Object.freeze(command)
  if(command.state!=='started')throw new WorkError('teloa/conflict','原清除命令尚未持久开始。')
  if(!this.ports?.authorize||!this.ports.verifyReferences)throw new WorkError('teloa/forbidden','发布规则清除尚未装配当前授权与全局引用核对。')
  const authorized=await this.ports.authorize(actor,command),check=()=>{signal.throwIfAborted();current(authorized);signal.throwIfAborted()};check()
  const db=await this.pool.connect(),{ownerId}=actor,{scope,requestId,manifestHash}=command.request
  try{
   await db.query('begin');await db.query('select pg_advisory_xact_lock(hashtextextended($1,0))',[JSON.stringify(['teloa/team-purge-request',ownerId,requestId])])
   // 规则命令本来按本人串行；沿相同方向取得该锁，避免保存和清除反向持有头／生命周期锁。
   await db.query('select pg_advisory_xact_lock(hashtextextended($1,0))',[JSON.stringify(['publication-rules',ownerId])])
   await lockTeamWorkLifecycle(db,ownerId,scope);await lockBusinessConfiguration(db,ownerId,scope);check()
   const manifest=await requireTeamPurgeManifest(db,actor,command.request),known=new Map<string,readonly string[]>(adapters)
   const rows=manifest.body.database.rows.filter(row=>known.has(row.table))
   for(const row of rows)if(Object.keys(row.key).sort().join(',')!==[...known.get(row.table)!].sort().join(',')||row.key.owner_id!==ownerId)throw new WorkError('teloa/invalid-input','发布规则清除主键或本人身份不正确。')
   const targets=rows.filter(row=>row.action==='purge'),expected={ownerId,requestId,step,manifestHash,selectionHash:hash(rows),deletedCount:targets.length}
   const prior=await readTeamPurgeStepReceipt(db,expected)
   if(prior){check();await db.query('commit');check();return prior}
   const records=teamPurgeArtifactRows(manifest),recordReceipt=await readTeamPurgeStepReceipt(db,{ownerId,requestId,step:'artifact-records/v1',manifestHash,selectionHash:hash(records),deletedCount:records.length})
   if(!recordReceipt)throw new WorkError('teloa/conflict','请先完成同一原清单的成果记录及发布待办清除。',{reason:'artifact-records-pending'})
   await db.query(`lock table public.teloa_artifact_publication_rule_lifecycle,public.teloa_artifact_publication_jobs,${adapters.map(([table])=>'public.'+table).join(',')} in row exclusive mode`);check()
   await assertPublicationRulePurgeSchema(db,check)
   const ids=await publicationRulePurgeCandidates(db,ownerId,scope);check();if(ids.length>10000)throw conflict()
   const lifecycle=(await db.query('select rule_id,state from teloa_artifact_publication_rule_lifecycle where owner_id=$1 and rule_id=any($2::uuid[]) order by rule_id for update',[ownerId,ids])).rows
   check();if(lifecycle.length!==ids.length||lifecycle.some(row=>row.state!=='live'))throw conflict()
   const actual=await readPublicationRulePurgeRows(db,ownerId,scope,ids,check,true)
   if(actual.blockedBy.length)throw conflict()
   await verifyRows(db,ownerId,scope,rows,actual.rows,check)
   if((await db.query('select 1 from teloa_artifact_publication_jobs where owner_id=$1 and rule_id=any($2::uuid[]) limit 1',[ownerId,actual.purgeIds])).rowCount)throw new WorkError('teloa/conflict','发布规则仍有原成果步骤之外的执行记录，不能删除。',{reason:'publication-rule-jobs-retained'})
   const verified=await this.ports.verifyReferences(db,actor,manifest),validate=()=>{check();current(verified);check()};validate()
   await db.query("select set_config('teloa.team_purge_owner',$1,true),set_config('teloa.team_purge_request',$2,true),set_config('teloa.team_purge_manifest',$3,true),set_config('teloa.team_purge_step',$4,true)",[ownerId,requestId,manifestHash,step])
   const heads=targets.filter(row=>row.table==='teloa_artifact_publication_rules')
   if(heads.length){
    const marked=await db.query(`update public.teloa_artifact_publication_rule_lifecycle l set state='purged',request_id=$3,manifest_hash=$4,row_hash=fixed.hash
     from jsonb_to_recordset($2::jsonb) fixed(id uuid,hash text) where l.owner_id=$1 and l.rule_id=fixed.id and l.state='live'`,[ownerId,JSON.stringify(heads.map(row=>({id:row.key.rule_id,hash:row.rowHash}))),requestId,manifestHash])
    validate();if(marked.rowCount!==heads.length)throw conflict()
   }
   for(const [table,keys]of adapters){
    const selected=targets.filter(row=>row.table===table);if(!selected.length)continue
    validate();const removed=await db.query(`delete from public.${table} t using jsonb_to_recordset($2::jsonb) input(key jsonb,hash text),
     lateral jsonb_populate_record(null::public.${table},input.key) fixed
     where t.owner_id=$1 and ${keys.map(key=>`t.${key}=fixed.${key}`).join(' and ')} and encode(sha256(convert_to(to_jsonb(t)::text,'UTF8')),'hex')=input.hash`,[ownerId,JSON.stringify(selected.map(row=>({key:row.key,hash:row.rowHash})))])
    validate();if(removed.rowCount!==selected.length)throw conflict()
   }
   validate();const receipt=await writeTeamPurgeStepReceipt(db,expected,this.identity.now(),recordReceipt.completedAt)
   validate();await db.query('commit');check();return receipt
  }catch(error){await db.query('rollback').catch(()=>{});throw error}finally{db.release()}
 }
}
