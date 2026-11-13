import type {Pool,PoolClient} from 'pg'
import {WorkError} from '@teloa/contract'
import type {TeamConfigurationActor} from './team-configuration-revisions.ts'
import type {WorkAccessLease} from './work-access.ts'
import {readTeamPurgePreparationContext,assertTeamPurgePreparationArchive} from './team-purge-preparation-context.ts'
import {assertTeamPurgeBudgetLease} from './team-purge-budget-records.ts'
import {teamPurgeManifestEvidenceHash as hash,type TeamPurgeManifest,type TeamPurgeDatabaseRow,type TeamPurgeManifestBody} from './team-purge-manifests.ts'
import {teamPurgeConfigurationAdapters as adapters,teamPurgeConfigurationRows,teamPurgeConfigurationReceiptSelection} from './team-purge-configuration-adapters.ts'
import {assertTeamPurgeConfigurationSchema} from './team-purge-plan-schema.ts'
import {readTeamPurgeStepReceipt,writeTeamPurgeStepReceipt} from './team-purge-step-receipts.ts'

type Dependency=Readonly<{table:string;key:TeamPurgeDatabaseRow['key'];rowHash:string}>
export type TeamPurgeConfigurationHistory=Readonly<{area:'configuration-history';rows:readonly TeamPurgeDatabaseRow[];dependencies:readonly Dependency[];blockedBy:TeamPurgeManifestBody['database']['blockedBy'];evidenceHash:string}>
async function dependencies(db:PoolClient,owner:string,scope:string,check:()=>void):Promise<Dependency[]>{
 const rows=(await db.query("select jsonb_build_object('load_id',t.load_id) key,encode(sha256(convert_to(to_jsonb(t)::text,'UTF8')),'hex') row_hash from teloa_industry_load_restorations t where owner_id=$1 and scope=$2 order by load_id limit 10001",[owner,scope])).rows;check()
 return rows.map(r=>({table:'teloa_industry_load_restorations',key:r.key,rowHash:r.row_hash}))
}
async function facts(db:PoolClient,owner:string,scope:string,check:()=>void,lock=false){
 const rows:TeamPurgeDatabaseRow[]=[],referenceHash=hash({schema:'teloa.configuration-history-purge/v1',owner,scope})
 for(const a of adapters){
  const actual=(await db.query(`select jsonb_build_object(${a.keys.map(k=>`'${k}',t.${k}`).join(',')}) key,encode(sha256(convert_to(to_jsonb(t)::text,'UTF8')),'hex') row_hash from public.${a.table} t where owner_id=$1 and scope=$2 order by ${a.keys.map(k=>'t.'+k).join(',')} limit 10001${lock?' for update of t nowait':''}`,[owner,scope])).rows;check()
  if(rows.length+actual.length>10000)return {rows:[],blockedBy:['limit' as const]}
  rows.push(...actual.map(r=>({table:a.table,key:r.key,rowHash:r.row_hash,referenceHash,action:'purge' as const})))
 }
 const chain=(await db.query(`with revisions as(select version,parent_hash,record_hash,lag(record_hash) over(order by version) prior_hash from teloa_team_configuration_revisions where owner_id=$1 and scope=$2), history as(select count(*) n,min(version) first,max(version) last,bool_and(parent_hash is not distinct from prior_hash) valid from revisions)
 select h.n,h.first,h.last,h.valid,head.version head_version,head.record_hash head_hash,r.record_hash last_hash from history h left join teloa_team_configuration_heads head on head.owner_id=$1 and head.scope=$2 left join revisions r on r.version=h.last`,[owner,scope])).rows[0];check()
 const n=Number(chain.n),valid=n===0?chain.head_version===null:chain.first===1&&chain.last===n&&chain.head_version===n&&chain.valid&&chain.head_hash===chain.last_hash
 return {rows,blockedBy:valid?[]:['unknown-reference' as const]}
}
export async function prepareTeamPurgeConfigurationHistory(pool:Pool,actor:TeamConfigurationActor,input:unknown,lease:WorkAccessLease,signal:AbortSignal):Promise<TeamPurgeConfigurationHistory>{
 const context=readTeamPurgePreparationContext(actor,input),check=()=>{signal.throwIfAborted();assertTeamPurgeBudgetLease(lease);signal.throwIfAborted()};check();const db=await pool.connect()
 try{
  await db.query('begin isolation level repeatable read read only');await assertTeamPurgePreparationArchive(db,context);check();await assertTeamPurgeConfigurationSchema(db,check)
  const current=await facts(db,context.ownerId,context.scope,check),refs=await dependencies(db,context.ownerId,context.scope,check),limit=current.rows.length+refs.length>10000
  const rows=Object.freeze((limit?[]:current.rows).map(r=>Object.freeze({...r,key:Object.freeze({...r.key})}))),fixed=Object.freeze((limit?[]:refs).map(r=>Object.freeze({...r,key:Object.freeze({...r.key})}))),blockedBy=Object.freeze([...new Set([...current.blockedBy,...(limit?['limit' as const]:[])])])
  const result=Object.freeze({area:'configuration-history' as const,rows,dependencies:fixed,blockedBy,evidenceHash:hash({context,rows,dependencies:fixed,blockedBy})});check();await db.query('commit');check();return result
 }catch(e){await db.query('rollback').catch(()=>{});throw e}finally{db.release()}
}
/** 只在同一组合事务清除恢复点；独立资源及实际加载仍须由其所属步骤处置。 */
export async function lockTeamPurgeConfigurationHistory(db:PoolClient,manifest:TeamPurgeManifest,check:()=>void,restorations:readonly TeamPurgeDatabaseRow[]=[]){
 const rows=teamPurgeConfigurationRows(manifest),expected=teamPurgeConfigurationReceiptSelection(manifest),{ownerId,scope,requestId}=manifest.body,{manifestHash}=manifest
 if(!rows.length)return {rows,remove:async(_validate:()=>void,_now:string,_startedAt:string)=>undefined}
 if(await readTeamPurgeStepReceipt(db,expected))throw new WorkError('teloa/storage-corrupt','配置历史与相关工作清除必须同事务完成。')
 await db.query(`lock table ${[...adapters.map(a=>'public.'+a.table),'public.teloa_industry_load_restorations'].sort().join(',')} in row exclusive mode`);check();await assertTeamPurgeConfigurationSchema(db,check)
 const current=await facts(db,ownerId,scope,check,true),fixed=new Map(rows.map(r=>[r.table+':'+hash(r.key),hash(r)]))
 if(current.blockedBy.length||rows.length!==current.rows.length||current.rows.some(r=>fixed.get(r.table+':'+hash(r.key))!==hash(r)))throw new WorkError('teloa/version-conflict','配置历史或完整恢复点集合与原清单不一致。')
 const remaining=await dependencies(db,ownerId,scope,check),fixedRestorations=new Map(restorations.map(row=>[hash(row.key),row.rowHash]))
 const dependent=()=>new WorkError('teloa/conflict','实际恢复加载仍引用这些配置恢复点，须先完成其清除处置。',{reason:'configuration-history-dependencies'})
 if(remaining.length!==fixedRestorations.size||remaining.some(row=>fixedRestorations.get(hash(row.key))!==row.rowHash))throw dependent()
 return {rows,remove:async(validate:()=>void,now:string,startedAt:string)=>{
  if(remaining.length&&(await dependencies(db,ownerId,scope,validate)).length)throw dependent()
  validate();await db.query("select set_config('teloa.team_purge_owner',$1,true),set_config('teloa.team_purge_request',$2,true),set_config('teloa.team_purge_manifest',$3,true),set_config('teloa.team_purge_step','configuration-history/v1',true)",[ownerId,requestId,manifestHash])
  for(const a of adapters){
   const selected=rows.filter(r=>r.table===a.table);if(!selected.length)continue
   const result=await db.query(`delete from public.${a.table} t using jsonb_to_recordset($3::jsonb) input(key jsonb,hash text),lateral jsonb_populate_record(null::public.${a.table},input.key) fixed where t.owner_id=$1 and t.scope=$2 and ${a.keys.map(k=>`t.${k}=fixed.${k}`).join(' and ')} and encode(sha256(convert_to(to_jsonb(t)::text,'UTF8')),'hex')=input.hash`,[ownerId,scope,JSON.stringify(selected.map(r=>({key:r.key,hash:r.rowHash})))])
   validate();if(result.rowCount!==selected.length)throw new WorkError('teloa/version-conflict','配置历史清除集合已变化。')
  }
  const receipt=await writeTeamPurgeStepReceipt(db,expected,now,startedAt);validate();return receipt
 }}
}
