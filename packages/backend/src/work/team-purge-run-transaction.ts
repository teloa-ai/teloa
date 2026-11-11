import type {PoolClient} from 'pg'
import {WorkError} from '@teloa/contract'
import {teamPurgeManifestEvidenceHash as hash,type TeamPurgeManifest,type TeamPurgeDatabaseRow} from './team-purge-manifests.ts'
import {teamPurgeRunAdapters as adapters,teamPurgeRunRows} from './team-purge-run-adapters.ts'
import {selectTeamPurgeRuns,readTeamPurgeRunFacts} from './team-purge-run-records.ts'
import {assertTeamPurgeRunSchema} from './team-purge-run-schema.ts'
import {teamPurgeRunDependencies,verifyTeamPurgeRunReferences} from './team-purge-run-references.ts'
import {readTeamPurgeStepReceipt,writeTeamPurgeStepReceipt} from './team-purge-step-receipts.ts'

export function teamPurgeRunReceiptSelection(manifest:TeamPurgeManifest){const rows=teamPurgeRunRows(manifest);return {ownerId:manifest.body.ownerId,requestId:manifest.body.requestId,step:'run-records/v1' as const,manifestHash:manifest.manifestHash,selectionHash:hash(rows),deletedCount:rows.length}}
const conflict=()=>new WorkError('teloa/version-conflict','运行、重试、恢复或执行来源与原清除清单不一致。')
/** 调用者持原命令、团队和任务锁；与任务、工作台账及成果一起提交。 */
export async function lockTeamPurgeRunRecords(db:PoolClient,manifest:TeamPurgeManifest,taskIds:readonly string[],check:()=>void){
 const rows=teamPurgeRunRows(manifest),expected=teamPurgeRunReceiptSelection(manifest),{ownerId,scope,requestId}=manifest.body,{manifestHash}=manifest
 if(!rows.length)return {rows,verify:async(_allowed:readonly TeamPurgeDatabaseRow[],_validate:()=>void)=>{},remove:async(_validate:()=>void,_now:string,_startedAt:string)=>undefined}
 if(!taskIds.length)throw conflict()
 if(await readTeamPurgeStepReceipt(db,expected))throw new WorkError('teloa/storage-corrupt','运行与任务清除必须同事务完成。')
 const tables=[...new Set([...adapters,...teamPurgeRunDependencies].map(a=>'public.'+a.table))].sort()
 await db.query(`lock table ${tables.join(',')} in row exclusive mode`);check();await assertTeamPurgeRunSchema(db,check)
 const selection=await selectTeamPurgeRuns(db,ownerId,scope,check,true),actual=await readTeamPurgeRunFacts(db,ownerId,scope,selection.runIds,check,true)
 const tasks=new Set(taskIds);if(selection.taskIds.some(id=>!tasks.has(id)))throw conflict()
 if(selection.blockedBy.length||actual.blockedBy.length)throw new WorkError('teloa/conflict','运行或恢复、外部调用尚未结清。',{reason:'run-records-outstanding'})
 const fixed=new Map(rows.map(r=>[r.table+':'+hash(r.key),hash(r)]))
 if(rows.length!==actual.rows.length||actual.rows.some(r=>fixed.get(r.table+':'+hash(r.key))!==hash(r)))throw conflict()
 // 运行及子执行的原生会话必须已有明确处置；此处不删除原生内容，也不以数据库终态代替原生静止证明。
 const sessions=(await db.query(`select session_id from teloa_task_runs where owner_id=$1 and id=any($2::uuid[])
  union select session_id from teloa_task_run_runtime_links where owner_id=$1 and run_id=any($2::uuid[])
  union select child_session_id from teloa_task_run_subagents where owner_id=$1 and run_id=any($2::uuid[]) and child_session_id is not null limit 10001`,[ownerId,selection.runIds])).rows
 check();const native=new Set(manifest.body.native.sessions.map(s=>s.sessionId))
 if(sessions.length>10000||sessions.some(s=>!native.has(s.session_id)))throw new WorkError('teloa/conflict','原清单缺少运行或子执行会话的全局处置。',{reason:'run-native-manifest-required'})
 return {rows,verify:(allowed:readonly TeamPurgeDatabaseRow[],validate:()=>void)=>verifyTeamPurgeRunReferences(db,ownerId,selection.runIds,allowed,validate),remove:async(validate:()=>void,now:string,startedAt:string)=>{
  validate();await db.query("select set_config('teloa.team_purge_owner',$1,true),set_config('teloa.team_purge_request',$2,true),set_config('teloa.team_purge_manifest',$3,true),set_config('teloa.team_purge_step','run-records/v1',true)",[ownerId,requestId,manifestHash])
  for(const a of adapters){
   const selected=rows.filter(r=>r.table===a.table);if(!selected.length)continue
   const result=await db.query(`delete from public.${a.table} t using jsonb_to_recordset($2::jsonb) input(key jsonb,hash text),lateral jsonb_populate_record(null::public.${a.table},input.key) fixed
    where t.owner_id=$1 and ${a.keys.map(k=>`t.${k}=fixed.${k}`).join(' and ')} and encode(sha256(convert_to(to_jsonb(t)::text,'UTF8')),'hex')=input.hash`,[ownerId,JSON.stringify(selected.map(r=>({key:r.key,hash:r.rowHash})))])
   validate();if(result.rowCount!==selected.length)throw conflict()
  }
  const receipt=await writeTeamPurgeStepReceipt(db,expected,now,startedAt);validate();return receipt
 }}
}
