import type {PoolClient} from 'pg'
import {WorkError} from '@teloa/contract'
import {teamPurgeManifestEvidenceHash as hash,type TeamPurgeManifest,type TeamPurgeDatabaseRow} from './team-purge-manifests.ts'
import {teamPurgePlanAdapters as adapters,teamPurgePlanRows,teamPurgePlanReceiptSelection} from './team-purge-plan-adapters.ts'
import {selectTeamPurgePlans} from './team-purge-plan-selection.ts'
import {readTeamPurgePlanFacts,teamPurgePlanDependencies,verifyTeamPurgePlanReferences} from './team-purge-plan-records.ts'
import {assertTeamPurgePlanSchema} from './team-purge-plan-schema.ts'
import {readTeamPurgeStepReceipt,writeTeamPurgeStepReceipt} from './team-purge-step-receipts.ts'

const conflict=()=>new WorkError('teloa/version-conflict','计划、领取、补跑或原工作集合与原清除清单不一致。')
/** 调用者持团队、配置及任务锁；计划与相关工作一起提交，不独立删除父计划。 */
export async function lockTeamPurgePlanRecords(db:PoolClient,manifest:TeamPurgeManifest,taskIds:readonly string[],check:()=>void){
 const rows=teamPurgePlanRows(manifest),expected=teamPurgePlanReceiptSelection(manifest),{ownerId,scope,requestId}=manifest.body,{manifestHash}=manifest
 if(!rows.length)return {rows,planIds:[] as string[],verify:async(_allowed:readonly TeamPurgeDatabaseRow[],_validate:()=>void)=>{},remove:async(_validate:()=>void,_now:string,_startedAt:string)=>undefined}
 if(await readTeamPurgeStepReceipt(db,expected))throw new WorkError('teloa/storage-corrupt','计划与相关工作清除必须同事务完成。')
 await db.query(`lock table ${[...new Set([...adapters,...teamPurgePlanDependencies].map(a=>'public.'+a.table))].sort().join(',')} in row exclusive mode`);check();await assertTeamPurgePlanSchema(db,check)
 const {blockedBy,...selected}=await selectTeamPurgePlans(db,ownerId,scope,check,true),facts=await readTeamPurgePlanFacts(db,ownerId,scope,selected,check,true)
 if(blockedBy.length||facts.blockedBy.length)throw new WorkError('teloa/conflict','计划仍有未结清工作或跨范围关系。',{reason:'plan-records-outstanding'})
 const tasks=new Set(taskIds),fixed=new Map(rows.map(r=>[r.table+':'+hash(r.key),hash(r)]))
 if(selected.taskIds.some(id=>!tasks.has(id))||rows.length!==facts.rows.length||facts.rows.some(r=>fixed.get(r.table+':'+hash(r.key))!==hash(r)))throw conflict()
 return {rows,planIds:selected.planIds,verify:(allowed:readonly TeamPurgeDatabaseRow[],validate:()=>void)=>verifyTeamPurgePlanReferences(db,ownerId,selected,allowed,validate),remove:async(validate:()=>void,now:string,startedAt:string)=>{
  validate();await db.query("select set_config('teloa.team_purge_owner',$1,true),set_config('teloa.team_purge_request',$2,true),set_config('teloa.team_purge_manifest',$3,true),set_config('teloa.team_purge_step','plan-records/v1',true)",[ownerId,requestId,manifestHash])
  for(const a of adapters){
   const selected=rows.filter(r=>r.table===a.table);if(!selected.length)continue
   const result=await db.query(`delete from public.${a.table} t using jsonb_to_recordset($2::jsonb) input(key jsonb,hash text),lateral jsonb_populate_record(null::public.${a.table},input.key) fixed where t.owner_id=$1 and ${a.keys.map(k=>`t.${k}=fixed.${k}`).join(' and ')} and encode(sha256(convert_to(to_jsonb(t)::text,'UTF8')),'hex')=input.hash`,[ownerId,JSON.stringify(selected.map(r=>({key:r.key,hash:r.rowHash})))])
   validate();if(result.rowCount!==selected.length)throw conflict()
  }
  const receipt=await writeTeamPurgeStepReceipt(db,expected,now,startedAt);validate();return receipt
 }}
}
