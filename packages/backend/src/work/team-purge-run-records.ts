import type {Pool,PoolClient} from 'pg'
import type {TeamConfigurationActor} from './team-configuration-revisions.ts'
import type {WorkAccessLease} from './work-access.ts'
import {readTeamPurgePreparationContext,assertTeamPurgePreparationArchive} from './team-purge-preparation-context.ts'
import {teamPurgeManifestEvidenceHash as hash,type TeamPurgeDatabaseRow,type TeamPurgeManifestBody} from './team-purge-manifests.ts'
import {assertTeamPurgeBudgetLease} from './team-purge-budget-records.ts'
import {teamPurgeRunAdapters,runPurgeFactSql} from './team-purge-run-adapters.ts'
import {assertTeamPurgeRunSchema} from './team-purge-run-schema.ts'
import {readTeamPurgeRunReferences,type TeamPurgeRunDependency} from './team-purge-run-references.ts'

export type TeamPurgeRunRecords=Readonly<{area:'run-records';rows:readonly TeamPurgeDatabaseRow[];dependencies:readonly TeamPurgeRunDependency[];blockedBy:TeamPurgeManifestBody['database']['blockedBy'];evidenceHash:string}>
export async function selectTeamPurgeRuns(db:PoolClient,ownerId:string,scope:string,check:()=>void,lock=false){
 const rows=(await db.query(`select r.id,r.task_id,r.session_id,r.state,r.owner_result_pending,r.group_publication,
  coalesce(t.owner_id=r.owner_id and t.definition->>'scope'=$2 and t.request_spec->'fields'->>'scope'=$2
   and r.input_text::jsonb->'task'->>'id'=t.id::text and r.input_text::jsonb->'task'->>'scope'=$2
   and r.input_text::jsonb->'lineage'->>'ownerId'=r.owner_id
   and r.input_text::jsonb->'lineage'->>'roundControlId'=l.round_control_id::text,false) valid,
  t.state task_state,case when r.state='ended' then r.evidence->>'state'='ended' else true end ended
  from teloa_task_runs r join teloa_tasks t on t.id=r.task_id left join teloa_task_work_lineage l on l.owner_id=t.owner_id and l.task_id=t.id
  where t.owner_id=$1 and (t.definition->>'scope'=$2 or t.request_spec->'fields'->>'scope'=$2)
  order by r.id limit 10001${lock?' for update of r nowait':''}`,[ownerId,scope])).rows
 check();const blocked:TeamPurgeManifestBody['database']['blockedBy']=rows.length>10000?['limit']:rows.some(r=>!r.valid)?['unknown-reference']:
  rows.some(r=>!['ended','withdrawn','configuration_failed'].includes(r.state)||!r.ended||!['completed','cancelled'].includes(r.task_state)||r.owner_result_pending||r.group_publication!==null)?['active-writer']:[]
 return {runIds:blocked.includes('limit')||blocked.includes('unknown-reference')?[]:rows.map(r=>r.id as string),taskIds:[...new Set(rows.map(r=>r.task_id as string))].sort(),sessionIds:[...new Set(rows.map(r=>r.session_id as string))].sort(),blockedBy:blocked}
}
export async function readTeamPurgeRunFacts(db:PoolClient,ownerId:string,scope:string,runIds:readonly string[],check:()=>void,lock=false):Promise<{rows:TeamPurgeDatabaseRow[];blockedBy:TeamPurgeRunRecords['blockedBy']}>{
 if(!runIds.length)return {rows:[],blockedBy:[]}
 const rows:TeamPurgeDatabaseRow[]=[],blocked=new Set<TeamPurgeRunRecords['blockedBy'][number]>(),referenceHash=hash({schema:'teloa.run-purge-references/v1',ownerId,scope,runIds})
 for(const a of teamPurgeRunAdapters){
  const actual=(await db.query(runPurgeFactSql(a,lock),[ownerId,runIds])).rows;check()
  if(rows.length+actual.length>10000)return {rows:[],blockedBy:['limit']}
  if(actual.some(r=>!r.valid))return {rows:[],blockedBy:['unknown-reference']}
  if(actual.some(r=>!r.settled))blocked.add('active-writer')
  rows.push(...actual.map(r=>({table:r.table_name,key:r.key,rowHash:r.row_hash,action:'purge' as const,referenceHash})))
 }
 return {rows,blockedBy:[...blocked]}
}
export async function prepareTeamPurgeRunRecords(pool:Pool,actor:TeamConfigurationActor,input:unknown,lease:WorkAccessLease,signal:AbortSignal):Promise<TeamPurgeRunRecords>{
 const context=readTeamPurgePreparationContext(actor,input),check=()=>{signal.throwIfAborted();assertTeamPurgeBudgetLease(lease);signal.throwIfAborted()};check()
 const db=await pool.connect()
 try{
  await db.query('begin isolation level repeatable read read only');await assertTeamPurgePreparationArchive(db,context);check()
  await assertTeamPurgeRunSchema(db,check)
  const selection=await selectTeamPurgeRuns(db,context.ownerId,context.scope,check),facts=await readTeamPurgeRunFacts(db,context.ownerId,context.scope,selection.runIds,check)
  const references=facts.blockedBy.includes('limit')?[]:await readTeamPurgeRunReferences(db,context.ownerId,selection.runIds,check)
  const limit=facts.rows.length+references.length>10000,rows=Object.freeze((limit?[]:facts.rows).map(row=>Object.freeze({...row,key:Object.freeze({...row.key})})))
  const dependencies=Object.freeze((limit?[]:references).map(row=>Object.freeze({...row,key:Object.freeze({...row.key})}))),blockedBy=Object.freeze([...new Set([...selection.blockedBy,...facts.blockedBy,...(limit?['limit' as const]:[])])])
  const result=Object.freeze({area:'run-records' as const,rows,dependencies,blockedBy,evidenceHash:hash({context,selection,rows,dependencies,blockedBy})});check();await db.query('commit');check();return result
 }catch(error){await db.query('rollback').catch(()=>{});throw error}finally{db.release()}
}
