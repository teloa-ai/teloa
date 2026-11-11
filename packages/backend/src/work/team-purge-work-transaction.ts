import type {PoolClient} from 'pg'
import {WorkError} from '@teloa/contract'
import {teamPurgeManifestEvidenceHash as hash,type TeamPurgeManifest,type TeamPurgeDatabaseRow} from './team-purge-manifests.ts'
import {teamPurgeWorkAdapters as adapters,teamPurgeWorkRows,selectTeamPurgeWork,readTeamPurgeWorkFacts} from './team-purge-work-records.ts'
import {assertTeamPurgeWorkSchema} from './team-purge-work-schema.ts'
import {readTeamPurgeStepReceipt,writeTeamPurgeStepReceipt} from './team-purge-step-receipts.ts'

export function teamPurgeWorkReceiptSelection(manifest:TeamPurgeManifest){
 const rows=teamPurgeWorkRows(manifest)
 return {ownerId:manifest.body.ownerId,requestId:manifest.body.requestId,step:'work-records/v1' as const,manifestHash:manifest.manifestHash,selectionHash:hash(rows),deletedCount:rows.length}
}
const conflict=()=>new WorkError('teloa/version-conflict','工作谱系、控制、进展或独占预算账户与原清单不一致。')

/** 只能由持有原命令、团队及完整任务集合锁的组合事务调用；不独立提交，也不替代全局许可。 */
export async function lockTeamPurgeWorkRecords(db:PoolClient,manifest:TeamPurgeManifest,taskIds:readonly string[],check:()=>void,runRows:readonly TeamPurgeDatabaseRow[]=[],plans:{planIds:readonly string[];rows:readonly TeamPurgeDatabaseRow[]}={planIds:[],rows:[]}){
 const rows=teamPurgeWorkRows(manifest),expected=teamPurgeWorkReceiptSelection(manifest)
 if(!rows.length)return {rows,remove:async(_validate:()=>void,_now:string,_startedAt:string)=>undefined}
 if(!taskIds.length&&!plans.planIds.length)throw conflict()
 if(await readTeamPurgeStepReceipt(db,expected))throw new WorkError('teloa/storage-corrupt','工作台账与任务清除必须同事务完成。')
 const {ownerId,scope,requestId}=manifest.body,{manifestHash}=manifest
 // 普通恢复会先持 control／budget／progress；组合事务已持任务锁，不能反向等待它们。
 const keys=['teloa/work-budget/'+ownerId,...taskIds.map(id=>'teloa/work-progress/'+ownerId+'/'+id)].sort()
 const locks=(await db.query('select pg_try_advisory_xact_lock(hashtextextended(k,0)) locked from unnest($1::text[]) k',[keys])).rows
 check();if(locks.some(l=>l.locked!==true))throw new WorkError('teloa/conflict','工作台账正在变化，请沿原清除请求重试。',{reason:'work-records-changing'})
 await db.query(`lock table ${adapters.map(a=>'public.'+a.table).join(',')} in row exclusive mode`);check()
 await assertTeamPurgeWorkSchema(db,check)
 const {blockedBy,...selected}=await selectTeamPurgeWork(db,ownerId,scope,check,true,plans.planIds)
 if(blockedBy.length)throw new WorkError('teloa/conflict','工作台账尚未结束或仍有跨范围关系。',{reason:'work-records-outstanding',blockedBy})
 if(JSON.stringify([...taskIds].sort())!==JSON.stringify(selected.taskIds))throw conflict()
 const actual=await readTeamPurgeWorkFacts(db,ownerId,scope,selected,check,true),fixed=new Map(rows.map(row=>[row.table+':'+hash(row.key),hash(row)]))
 if(actual.blockedBy.length||actual.rows.length!==rows.length||actual.rows.some(row=>fixed.get(row.table+':'+hash(row.key))!==hash(row)))throw conflict()
 const budgetRows=manifest.body.database.rows.filter(r=>r.table==='teloa_work_budget_reservations'&&r.action==='purge')
 if(budgetRows.length&&!await readTeamPurgeStepReceipt(db,{ownerId,requestId,step:'budget-records/v1',manifestHash,selectionHash:hash(budgetRows),deletedCount:budgetRows.length}))throw new WorkError('teloa/conflict','请先完成原清单中的预算回执清除。',{reason:'budget-records-required'})
 const budgetPending=(await db.query('select 1 from teloa_work_budget_reservations where owner_id=$1 and (round_control_id=any($2::uuid[]) or budget_account_id=any($3::uuid[])) limit 1',[ownerId,selected.controlIds,selected.budgetIds])).rowCount;check()
 const dependencies=(await db.query(`select 'teloa_work_retries' table_name,jsonb_build_object('owner_id',t.owner_id,'operation_id',t.operation_id) key,encode(sha256(convert_to(to_jsonb(t)::text,'UTF8')),'hex') row_hash from teloa_work_retries t where t.owner_id=$1 and t.budget_account_id=any($3::uuid[])
  union all select 'teloa_work_recovery_tickets',jsonb_build_object('owner_id',t.owner_id,'request_id',t.request_id,'run_id',t.run_id),encode(sha256(convert_to(to_jsonb(t)::text,'UTF8')),'hex') from teloa_work_recovery_tickets t join teloa_work_recovery_requests r on r.owner_id=t.owner_id and r.request_id=t.request_id where t.owner_id=$1 and r.control_id=any($2::uuid[])
  union all select 'teloa_work_plan_bindings',jsonb_build_object('owner_id',t.owner_id,'plan_id',t.plan_id,'config_version',t.config_version),encode(sha256(convert_to(to_jsonb(t)::text,'UTF8')),'hex') from teloa_work_plan_bindings t where t.owner_id=$1 and (t.definition_control_id=any($2::uuid[]) or t.budget_account_id=any($3::uuid[])) limit 10001`,[ownerId,selected.controlIds,selected.budgetIds])).rows
 check();const allowed=new Map([...runRows,...plans.rows].map(r=>[r.table+':'+hash(r.key),r.rowHash]))
 if(budgetPending||dependencies.length>10000||dependencies.some(r=>allowed.get(r.table_name+':'+hash(r.key))!==r.row_hash))throw new WorkError('teloa/conflict','工作仍有预算、模型重试或恢复票据，须先完成对应处置。',{reason:'work-records-dependencies'})
 return {rows,remove:async(validate:()=>void,now:string,startedAt:string)=>{
  validate();await db.query("select set_config('teloa.team_purge_owner',$1,true),set_config('teloa.team_purge_request',$2,true),set_config('teloa.team_purge_manifest',$3,true),set_config('teloa.team_purge_step','work-records/v1',true)",[ownerId,requestId,manifestHash])
  for(const adapter of adapters){
   const selected=rows.filter(row=>row.table===adapter.table);if(!selected.length)continue
   const result=await db.query(`delete from public.${adapter.table} t using jsonb_to_recordset($2::jsonb) input(key jsonb,hash text),lateral jsonb_populate_record(null::public.${adapter.table},input.key) fixed
    where t.owner_id=$1 and ${adapter.keys.map(column=>`t.${column}=fixed.${column}`).join(' and ')} and encode(sha256(convert_to(to_jsonb(t)::text,'UTF8')),'hex')=input.hash`,[ownerId,JSON.stringify(selected.map(row=>({key:row.key,hash:row.rowHash})))])
   validate();if(result.rowCount!==selected.length)throw conflict()
  }
  const receipt=await writeTeamPurgeStepReceipt(db,expected,now,startedAt);validate();return receipt
 }}
}
