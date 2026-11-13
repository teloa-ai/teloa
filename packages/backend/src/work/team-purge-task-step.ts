import type {Pool,PoolClient} from 'pg'
import {WorkError} from '@teloa/contract'
import type {TeamConfigurationActor} from './team-configuration-revisions.ts'
import type {WorkAccessLease} from './work-access.ts'
import type {TeamPurgeArtifactStepPorts} from './team-purge-artifact-step.ts'
import {TeamPurgeCommandService} from './team-purge-commands.ts'
import {requireTeamPurgeManifest,teamPurgeManifestEvidenceHash as hash,type TeamPurgeManifest,type TeamPurgeDatabaseRow} from './team-purge-manifests.ts'
import {lockTeamWorkLifecycle} from './team-work-lifecycle.ts'
import {lockBusinessConfiguration} from './business-configuration-lock.ts'
import {teamPurgeTaskAdapters as adapters,teamPurgeTaskDependencies,teamPurgeTaskRows,teamPurgeTaskFactSql,teamPurgeTaskFactsSql} from './team-purge-task-adapters.ts'
import {taskPurgeSchema} from './team-purge-task-schema.ts'
import {teamPurgeArtifactRows} from './team-purge-artifact-adapters.ts'
import {lockTeamPurgeArtifactRecords} from './team-purge-artifact-transaction.ts'
import {readTeamPurgeStepReceipt,writeTeamPurgeStepReceipt,type TeamPurgeStepReceipt} from './team-purge-step-receipts.ts'
import {lockTeamPurgeWorkRecords,teamPurgeWorkReceiptSelection} from './team-purge-work-transaction.ts'
import {lockTeamPurgeRunRecords,teamPurgeRunReceiptSelection} from './team-purge-run-transaction.ts'
import {lockTeamPurgePlanRecords} from './team-purge-plan-transaction.ts'
import {teamPurgePlanReceiptSelection} from './team-purge-plan-adapters.ts'
import {lockTeamPurgeConfigurationHistory} from './team-purge-configuration-history.ts'
import {teamPurgeConfigurationReceiptSelection} from './team-purge-configuration-adapters.ts'
import {lockTeamPurgePackageRecords} from './team-purge-package-records.ts'
import {lockTeamPurgeEmployees} from './team-purge-employees.ts'
import {lockTeamPurgeProjects} from './team-purge-projects.ts'
import {lockTeamPurgeBusinessRecords} from './team-purge-business-records.ts'
import {lockTeamPurgeGroups} from './team-purge-groups.ts'

const step='task-records/v1' as const
export type TeamPurgeTaskReceipt=TeamPurgeStepReceipt<typeof step>
const conflict=()=>new WorkError('teloa/version-conflict','任务的完整台账、归属或固定删除集合已变化，请沿原清除请求核对。')
const uuid=(v:unknown):v is string=>typeof v==='string'&&/^[a-f0-9]{8}-[a-f0-9]{4}-[1-8][a-f0-9]{3}-[89ab][a-f0-9]{3}-[a-f0-9]{12}$/.test(v)
const key=(row:{table:string;key:TeamPurgeDatabaseRow['key']})=>row.table+':'+hash(row.key)
function current(lease:WorkAccessLease){
 if(!lease||typeof lease.assertCurrent!=='function')throw new WorkError('teloa/forbidden','任务清除需要当前本人和引用许可。')
 const value:unknown=lease.assertCurrent();if(value!==undefined){void Promise.resolve(value).catch(()=>{});throw new WorkError('teloa/forbidden','任务清除许可必须同步核验。')}
}

/** 只接受同事务明确删除的依赖；保留范围的草稿仍固定引用来源任务。 */
async function verifyReferences(db:PoolClient,manifest:TeamPurgeManifest,taskIds:readonly string[],allowed:readonly TeamPurgeDatabaseRow[],check:()=>void){
 if(!taskIds.length)return
 const {ownerId,scope}=manifest.body,references=(await db.query(teamPurgeTaskFactsSql(teamPurgeTaskDependencies,true),[ownerId,taskIds,scope])).rows
 check();if(references.length>10000)throw new WorkError('teloa/dependency-unavailable','任务当前引用超过单次清除上限。')
 const fixed=new Map(allowed.map(row=>[key(row),row])),blocked=references.filter(row=>!row.owner_valid||fixed.get(key({table:row.table_name,key:row.key}))?.rowHash!==row.row_hash)
 if(blocked.length)throw new WorkError('teloa/conflict','任务仍被运行、方法草稿或原清单之外的工作引用，请先完成对应处置。',{reason:'task-purge-dependencies',count:blocked.length,tables:[...new Set(blocked.map(row=>row.table_name))].sort()})
}

/** 原清单中的任务、运行、计划、配置历史、工作台账与成果同事务清除。协调器仍须提供全局引用许可并处理外部依赖。 */
export class TeamPurgeTaskStepService{
 readonly pool:Pool;readonly identity:{now:()=>string};readonly ports:TeamPurgeArtifactStepPorts|undefined
 constructor(pool:Pool,identity:{now:()=>string},ports?:TeamPurgeArtifactStepPorts){this.pool=pool;this.identity=identity;this.ports=ports}
 async execute(actor:TeamConfigurationActor,input:unknown,signal:AbortSignal):Promise<TeamPurgeTaskReceipt>{
  signal.throwIfAborted()
  if(!actor||typeof actor.ownerId!=='string'||!Array.isArray(actor.scopeIds))throw new WorkError('teloa/forbidden','需要当前本人范围。')
  actor=Object.freeze({ownerId:actor.ownerId,scopeIds:Object.freeze([...actor.scopeIds])})
  const command=await new TeamPurgeCommandService(this.pool,this.identity).get(actor,input)
  if(!command)throw new WorkError('teloa/not-found','原清除命令不存在。')
  Object.freeze(command)
  if(command.state!=='started')throw new WorkError('teloa/conflict','原清除命令尚未持久开始。')
  if(!this.ports?.authorize||!this.ports.verifyReferences)throw new WorkError('teloa/forbidden','任务清除尚未装配当前本人授权和全局引用核对。')
  const authorized=await this.ports.authorize(actor,command),check=()=>{signal.throwIfAborted();current(authorized);signal.throwIfAborted()};check()
  const db=await this.pool.connect(),{ownerId}=actor,{scope,requestId,manifestHash}=command.request
  try{
   await db.query('begin');await db.query('select pg_advisory_xact_lock(hashtextextended($1,0))',[JSON.stringify(['teloa/team-purge-request',ownerId,requestId])])
   await lockTeamWorkLifecycle(db,ownerId,scope);await lockBusinessConfiguration(db,ownerId,scope);check()
   const manifest=await requireTeamPurgeManifest(db,actor,command.request),rows=teamPurgeTaskRows(manifest),artifacts=teamPurgeArtifactRows(manifest)
   const expected={ownerId,requestId,step,manifestHash,selectionHash:hash(rows),deletedCount:rows.length},prior=await readTeamPurgeStepReceipt(db,expected)
   const artifactReceipt=await readTeamPurgeStepReceipt(db,{ownerId,requestId,step:'artifact-records/v1',manifestHash,selectionHash:hash(artifacts),deletedCount:artifacts.length})
   if(prior){
    if(!artifactReceipt)throw new WorkError('teloa/storage-corrupt','任务清除回执缺少同事务成果步骤。')
    for(const expected of [teamPurgeWorkReceiptSelection(manifest),teamPurgeRunReceiptSelection(manifest),teamPurgePlanReceiptSelection(manifest),teamPurgeConfigurationReceiptSelection(manifest)])if(expected.deletedCount>0&&!await readTeamPurgeStepReceipt(db,expected))throw new WorkError('teloa/storage-corrupt','任务清除回执缺少同事务工作、运行、计划或配置历史步骤。')
    check();await db.query('commit');check();return prior
   }
   if(artifactReceipt&&artifacts.length&&rows.length)throw new WorkError('teloa/storage-corrupt','任务与成果清除回执未原子保存。')
   const roots=rows.filter(row=>row.table==='teloa_tasks'),taskIds=roots.map(row=>row.key.id)
   if(taskIds.some(id=>!uuid(id)))throw new WorkError('teloa/invalid-input','任务清除身份不正确。')
   const ids=taskIds as string[],rootById=new Map(roots.map(row=>[row.key.id,row]))
   const byTable=new Map(adapters.map(adapter=>[adapter.table,rows.filter(row=>row.table===adapter.table)]))
   if(rows.length&&!ids.length)throw conflict()
   if(ids.length){
    // 阻止核对期间改变主键或添加级联外键；普通行事务仍能并发，按真实任务头串行。
    const tables=[...new Set([...adapters,...teamPurgeTaskDependencies].map(adapter=>adapter.table))].sort()
    await db.query(`lock table ${tables.map(table=>'public.'+table).join(',')} in row exclusive mode`);check()
    if(!await taskPurgeSchema(db,check))throw new WorkError('teloa/dependency-unavailable','任务主键或引用关系尚未完整适配。')
    const heads=(await db.query("select id,state,definition->>'scope' scope,request_spec->'fields'->>'scope' original_scope from teloa_tasks where owner_id=$1 and id=any($2::uuid[]) order by id for update",[ownerId,ids])).rows
    check();if(heads.length!==ids.length||heads.some(row=>row.scope!==scope||row.original_scope!==scope))throw conflict()
    if(heads.some(row=>!['completed','cancelled'].includes(row.state)))throw new WorkError('teloa/conflict','任务尚未结束，不能清除。',{reason:'task-work-outstanding'})
    // 所有头已锁定，随后批量核对每张附表；不按任务逐一发查询，也不只核对清单内现存行。
    let locked=0
    for(const adapter of [adapters.at(-1)!,...adapters.slice(0,-1)]){
     const actual=(await db.query(teamPurgeTaskFactSql(adapter,true),[ownerId,ids,scope])).rows,fixed=new Map(byTable.get(adapter.table)!.map(row=>[hash(row.key),row]))
     check();locked+=actual.length;if(locked>10000||actual.length!==fixed.size)throw conflict()
     for(const row of actual){const original=fixed.get(hash(row.key));if(!original||!row.owner_valid||!row.history_valid||original.rowHash!==row.row_hash||original.referenceHash!==rootById.get(row.task_id)?.referenceHash)throw conflict()}
    }
    if(locked!==rows.length)throw conflict()
   }
   // 正常结项也是先锁任务再读取成果，沿同一方向；在任何删除之前取得完整成果集合锁和全局许可。
   const runStep=await lockTeamPurgeRunRecords(db,manifest,ids,check),planStep=await lockTeamPurgePlanRecords(db,manifest,ids,check)
   const workStep=await lockTeamPurgeWorkRecords(db,manifest,ids,check,runStep.rows,planStep),recordStep=await lockTeamPurgeArtifactRecords(db,manifest,check)
   const packageStep=await lockTeamPurgePackageRecords(db,manifest,check),configurationStep=await lockTeamPurgeConfigurationHistory(db,manifest,check,packageStep.restorations)
   const employeeStep=await lockTeamPurgeEmployees(db,manifest,check)
   const projectStep=await lockTeamPurgeProjects(db,manifest,check)
   const businessStep=await lockTeamPurgeBusinessRecords(db,manifest,check)
   const groupStep=await lockTeamPurgeGroups(db,manifest,check)
   await verifyReferences(db,manifest,ids,[...artifacts,...workStep.rows,...runStep.rows,...planStep.rows,...projectStep.rows,...businessStep.rows,...groupStep.rows],check)
   await runStep.verify([...artifacts,...workStep.rows,...planStep.rows,...employeeStep.rows,...businessStep.rows,...groupStep.rows],check)
   await planStep.verify([...configurationStep.rows,...workStep.rows,...runStep.rows,...businessStep.rows],check)
   const verified=await this.ports.verifyReferences(db,actor,manifest),validate=()=>{check();current(verified);check()};validate()
   const remove=async(adapter:typeof adapters[number])=>{
    const selected=byTable.get(adapter.table)!;if(!selected.length)return
    validate()
    // 没有 owner_id 的编辑／交接回执仍沿真实父任务校验本人；不向行摘要补写虚构的 owner_id。
    const result=await db.query(`delete from public.${adapter.table} t using jsonb_to_recordset($2::jsonb) input(key jsonb,hash text),
     lateral jsonb_populate_record(null::public.${adapter.table},input.key) fixed
     where ${adapter.keys.map(column=>`t.${column}=fixed.${column}`).join(' and ')} and encode(sha256(convert_to(to_jsonb(t)::text,'UTF8')),'hex')=input.hash
      and exists(select 1 from teloa_tasks p ${adapter.table==='teloa_handoff_resolutions'?'join teloa_task_handoffs h on h.task_id=p.id and h.id=t.handoff_id':''}
       where p.owner_id=$1 and p.id=any($3::uuid[]) and p.definition->>'scope'=$4 and p.id${adapter.textTask?'::text':''}=${adapter.task}${adapter.owner?' and '+adapter.owner+'=p.owner_id':''})`,[ownerId,JSON.stringify(selected.map(row=>({key:row.key,hash:row.rowHash}))),ids,scope])
    validate();if(result.rowCount!==selected.length)throw conflict()
   }
   // 结项外键先解除；仍在同一事务内，外部读者不会看到“任务已结项但成果已丢失”的中间态。
   for(const adapter of adapters.slice(0,-1))await remove(adapter)
   await businessStep.removeArtifactReferences(validate)
   const completed=recordStep.prior??await recordStep.remove!(validate,this.identity.now(),command.phaseAt!)
   await packageStep.removeRestorations(validate)
   await configurationStep.remove(validate,this.identity.now(),command.phaseAt!)
   await planStep.remove(validate,this.identity.now(),command.phaseAt!)
   await businessStep.removeRunReferences(validate)
   await packageStep.remove(validate)
   await projectStep.remove(validate)
   await groupStep.remove(validate)
   await employeeStep.removeRecords(validate)
   await packageStep.removeKnowledge(validate)
   await runStep.remove(validate,this.identity.now(),command.phaseAt!)
   await workStep.remove(validate,this.identity.now(),command.phaseAt!)
   await businessStep.remove(validate)
   await runStep.verify([],validate)
   await planStep.verify([],validate)
   await verifyReferences(db,manifest,ids,[],validate)
   await remove(adapters.at(-1)!)
   await employeeStep.removeEmployees(validate)
   const receipt=await writeTeamPurgeStepReceipt(db,expected,this.identity.now(),completed.completedAt)
   validate();await db.query('commit');check();return receipt
  }catch(error){await db.query('rollback').catch(()=>{});if((error as {code?:unknown})?.code==='55P03')throw new WorkError('teloa/conflict','工作记录正在变化，请沿原清除请求重试。',{reason:'work-records-changing'});throw error}finally{db.release()}
 }
}
