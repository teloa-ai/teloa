import {taskPurgeSchema} from './team-purge-task-schema.ts'
import type {Pool} from 'pg'
import {WorkError} from '@teloa/contract'
import type {TeamConfigurationActor} from './team-configuration-revisions.ts'
import type {WorkAccessLease} from './work-access.ts'
import {readTeamPurgePreparationContext,assertTeamPurgePreparationArchive} from './team-purge-preparation-context.ts'
import {teamPurgeManifestEvidenceHash as hash,type TeamPurgeDatabaseRow,type TeamPurgeManifestBody} from './team-purge-manifests.ts'
import {teamPurgeTaskAdapters,teamPurgeTaskDependencies,teamPurgeTaskFactsSql} from './team-purge-task-adapters.ts'

export type TeamPurgeTaskDependency=Readonly<{table:string;key:TeamPurgeDatabaseRow['key'];rowHash:string;taskIds:readonly string[]}>
/** 只准备任务台账。运行、计划、群、成果、工作控制及全局原生关系仍由各自步骤处理。 */
export type TeamPurgeTaskRecords=Readonly<{
 area:'task-records';taskIds:readonly string[];evidenceHash:string;blockedBy:TeamPurgeManifestBody['database']['blockedBy']
 rows:readonly TeamPurgeDatabaseRow[];dependencies:readonly TeamPurgeTaskDependency[]
}>
function freeze<T>(value:T):T{if(value&&typeof value==='object'){for(const child of Object.values(value))freeze(child);Object.freeze(value)}return value}
const historyTables=['teloa_task_edits','teloa_task_draft_requests','teloa_task_configuration_requests','teloa_task_transitions'] as const


export async function prepareTeamPurgeTaskRecords(pool:Pool,actor:TeamConfigurationActor,input:unknown,lease:WorkAccessLease,signal:AbortSignal):Promise<TeamPurgeTaskRecords>{
 const context=readTeamPurgePreparationContext(actor,input),check=()=>{
  signal.throwIfAborted();if(!lease||typeof lease.assertCurrent!=='function')throw new WorkError('teloa/forbidden','任务清单准备需要当前本人许可。')
  const result:unknown=lease.assertCurrent();if(result!==undefined){void Promise.resolve(result).catch(()=>{});throw new WorkError('teloa/forbidden','任务清单准备需要同步许可。')}signal.throwIfAborted()
 }
 check();const db=await pool.connect()
 try{
  await db.query('begin isolation level repeatable read read only');await assertTeamPurgePreparationArchive(db,context);check()
  const observations:unknown[]=[],{ownerId,scope}=context
  const finish=async(blockedBy:TeamPurgeTaskRecords['blockedBy'],taskIds:string[]=[],rows:TeamPurgeDatabaseRow[]=[],dependencies:TeamPurgeTaskDependency[]=[]):Promise<TeamPurgeTaskRecords>=>{
   const body={area:'task-records' as const,blockedBy:[...blockedBy],taskIds,rows,dependencies},prepared=freeze({...body,evidenceHash:hash({context,observations,...body})})
   check();await db.query('commit');check();return prepared
  }
  const tasks=(await db.query(`select p.id,p.state,p.definition->>'scope' scope,p.request_spec->'fields'->>'scope' original_scope
   from teloa_tasks p where p.owner_id=$1 and (p.definition->>'scope'=$2 or p.request_spec->'fields'->>'scope'=$2
    ${historyTables.map(table=>`or exists(select 1 from ${table} h where h.task_id=p.id and h.result->'definition'->>'scope'=$2)`).join(' ')}) order by p.id limit 10001`,[ownerId,scope])).rows
  check();observations.push(tasks);if(tasks.length>10000)return await finish(['limit'])
  const taskIds=tasks.map(row=>row.id as string);if(!taskIds.length)return await finish([])
  if(tasks.some(row=>row.scope!==scope||row.original_scope!==scope))return await finish(['unknown-reference'])
  if(!await taskPurgeSchema(db,check))return await finish(['unknown-reference'])
  const facts=(await db.query(teamPurgeTaskFactsSql(teamPurgeTaskAdapters),[ownerId,taskIds,scope])).rows
  check();observations.push(facts);if(facts.length>10000)return await finish(['limit'])
  if(facts.some(row=>!row.owner_valid||!row.history_valid))return await finish(['unknown-reference'])
  const references=(await db.query(teamPurgeTaskFactsSql(teamPurgeTaskDependencies,true),[ownerId,taskIds,scope])).rows
  check();observations.push(references);if(facts.length+references.length>10000)return await finish(['limit'])
  if(references.some(row=>!row.owner_valid))return await finish(['unknown-reference'])
  const dependencies:TeamPurgeTaskDependency[]=references.map(row=>({table:row.table_name,key:row.key,rowHash:row.row_hash,taskIds:row.task_ids}))
  const byTask=new Map<string,TeamPurgeTaskDependency[]>()
  for(const dependency of dependencies)for(const id of dependency.taskIds){const group=byTask.get(id)??[];group.push(dependency);byTask.set(id,group)}
  const referenceHashes=new Map(taskIds.map(taskId=>[taskId,hash({schema:'teloa.task-purge-references/v1',ownerId,scope,taskId,dependencies:byTask.get(taskId)??[]})]))
  const rows:TeamPurgeDatabaseRow[]=facts.map(row=>({table:row.table_name,key:row.key,rowHash:row.row_hash,action:'purge',referenceHash:referenceHashes.get(row.task_id)!}))
  return await finish(tasks.some(row=>!['completed','cancelled'].includes(row.state))?['active-writer']:[],taskIds,rows,dependencies)
 }catch(error){await db.query('rollback').catch(()=>{});throw error}finally{db.release()}
}
