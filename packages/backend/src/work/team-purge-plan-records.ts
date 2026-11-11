import type {Pool,PoolClient} from 'pg'
import type {TeamConfigurationActor} from './team-configuration-revisions.ts'
import type {WorkAccessLease} from './work-access.ts'
import {WorkError} from '@teloa/contract'
import {readTeamPurgePreparationContext,assertTeamPurgePreparationArchive} from './team-purge-preparation-context.ts'
import {teamPurgeManifestEvidenceHash as hash,type TeamPurgeDatabaseRow,type TeamPurgeManifestBody} from './team-purge-manifests.ts'
import {assertTeamPurgeBudgetLease} from './team-purge-budget-records.ts'
import {teamPurgePlanAdapters,planPurgeFactSql,planPurgeKeySql,planPurgeValues,type TeamPurgePlanSelection} from './team-purge-plan-adapters.ts'
import {selectTeamPurgePlans} from './team-purge-plan-selection.ts'
import {assertTeamPurgePlanSchema} from './team-purge-plan-schema.ts'

export type TeamPurgePlanRecords=Readonly<{area:'plan-records';rows:readonly TeamPurgeDatabaseRow[];dependencies:readonly PlanDependency[];blockedBy:TeamPurgeManifestBody['database']['blockedBy'];evidenceHash:string}>
type PlanDependency=Readonly<{table:string;key:TeamPurgeDatabaseRow['key'];rowHash:string}>
export const teamPurgePlanDependencies=[
 {table:'teloa_team_configuration_plan_refs',keys:['owner_id','scope','version','plan_id'],where:'t.plan_id=any($2::uuid[])'},
 {table:'teloa_team_configuration_plan_source_refs',keys:['owner_id','scope','version','plan_id'],where:'t.plan_id=any($2::uuid[])'},
 {table:'teloa_business_task_source_updates',keys:['id'],where:'t.plan_id=any($2::uuid[])'},
 {table:'teloa_task_work_lineage',keys:['owner_id','task_id'],where:"t.lineage->'definition'->>'planId'=any($2::text[]) or t.source->>'claimId'=any($3::text[])"},
 {table:'teloa_task_runs',keys:['id'],where:"t.input_text::jsonb->'lineage'->'definition'->>'planId'=any($2::text[]) or t.input_text::jsonb->'planContext'->>'occurrenceId'=any($3::text[])"},
] as const
for(const a of teamPurgePlanDependencies){Object.freeze(a.keys);Object.freeze(a)}Object.freeze(teamPurgePlanDependencies)
export async function readTeamPurgePlanReferences(db:PoolClient,owner:string,s:TeamPurgePlanSelection,check:()=>void):Promise<PlanDependency[]>{
 if(!s.planIds.length)return []
 const sql=teamPurgePlanDependencies.map(a=>`(select '${a.table}' table_name,${planPurgeKeySql(a)} key,encode(sha256(convert_to(to_jsonb(t)::text,'UTF8')),'hex') row_hash from public.${a.table} t where (${a.where}) order by ${a.keys.map(k=>'t.'+k).join(',')} limit 10001)`)
 const rows=(await db.query(`with input as(select $1::text owner) select * from (${sql.join(' union all ')}) refs limit 10001`,[owner,s.planIds,s.claimIds])).rows;check()
 return rows.map(r=>({table:r.table_name,key:r.key,rowHash:r.row_hash}))
}
export async function verifyTeamPurgePlanReferences(db:PoolClient,owner:string,s:TeamPurgePlanSelection,allowed:readonly TeamPurgeDatabaseRow[],check:()=>void){
 const rows=await readTeamPurgePlanReferences(db,owner,s,check),fixed=new Map(allowed.map(r=>[r.table+':'+hash(r.key),r.rowHash]))
 if(rows.length>10000)throw new WorkError('teloa/dependency-unavailable','计划引用超过单次清除上限。')
 const blocked=rows.filter(r=>fixed.get(r.table+':'+hash(r.key))!==r.rowHash)
 if(blocked.length)throw new WorkError('teloa/conflict','计划仍被配置恢复点或其他工作引用，请先明确对应处置。',{reason:'plan-purge-dependencies',tables:[...new Set(blocked.map(r=>r.table))].sort()})
}
export async function readTeamPurgePlanFacts(db:PoolClient,owner:string,scope:string,s:TeamPurgePlanSelection,check:()=>void,lock=false){
 const rows:TeamPurgeDatabaseRow[]=[],blocked=new Set<TeamPurgePlanRecords['blockedBy'][number]>(),referenceHash=hash({schema:'teloa.plan-purge-references/v1',owner,scope,...s})
 if(!s.planIds.length)return {rows,blockedBy:[]}
 for(const a of teamPurgePlanAdapters){
  const facts=(await db.query(planPurgeFactSql(a,lock),planPurgeValues(owner,scope,s))).rows;check()
  if(rows.length+facts.length>10000)return {rows:[],blockedBy:['limit' as const]}
  if(facts.some(r=>!r.valid))return {rows:[],blockedBy:['unknown-reference' as const]}
  if(facts.some(r=>!r.settled))blocked.add('active-writer')
  rows.push(...facts.map(r=>({table:r.table_name,key:r.key,rowHash:r.row_hash,referenceHash,action:'purge' as const})))
 }
 return {rows,blockedBy:[...blocked]}
}
export async function prepareTeamPurgePlanRecords(pool:Pool,actor:TeamConfigurationActor,input:unknown,lease:WorkAccessLease,signal:AbortSignal):Promise<TeamPurgePlanRecords>{
 const context=readTeamPurgePreparationContext(actor,input),check=()=>{signal.throwIfAborted();assertTeamPurgeBudgetLease(lease);signal.throwIfAborted()};check();const db=await pool.connect()
 try{
  await db.query('begin isolation level repeatable read read only');await assertTeamPurgePreparationArchive(db,context);check();await assertTeamPurgePlanSchema(db,check)
  const {blockedBy,...selected}=await selectTeamPurgePlans(db,context.ownerId,context.scope,check),facts=await readTeamPurgePlanFacts(db,context.ownerId,context.scope,selected,check),references=await readTeamPurgePlanReferences(db,context.ownerId,selected,check)
  const limit=facts.rows.length+references.length>10000,rows=Object.freeze((limit?[]:facts.rows).map(r=>Object.freeze({...r,key:Object.freeze({...r.key})}))),dependencies=Object.freeze((limit?[]:references).map(r=>Object.freeze({...r,key:Object.freeze({...r.key})}))),blocked=Object.freeze([...new Set([...blockedBy,...facts.blockedBy,...(limit?['limit' as const]:[])])])
  const result=Object.freeze({area:'plan-records' as const,rows,dependencies,blockedBy:blocked,evidenceHash:hash({context,selected,rows,dependencies,blockedBy:blocked})});check();await db.query('commit');check();return result
 }catch(e){await db.query('rollback').catch(()=>{});throw e}finally{db.release()}
}
