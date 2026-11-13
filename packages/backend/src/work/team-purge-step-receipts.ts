import type {PoolClient} from 'pg'
import {WorkError} from '@teloa/contract'
import {teamPurgeManifestEvidenceHash as hash} from './team-purge-manifests.ts'

export type TeamPurgeStep='artifact-records/v1'|'artifact-snapshots/v1'|'artifact-messages/v1'|'publication-rules/v1'|'task-records/v1'|'budget-records/v1'|'work-records/v1'|'run-records/v1'|'plan-records/v1'|'configuration-history/v1'|'native-sessions/v1'|'markdown-files/v1'|'team-scope/v1'
type Selection<S extends TeamPurgeStep=TeamPurgeStep>=Readonly<{ownerId:string;requestId:string;step:S;manifestHash:string;selectionHash:string;deletedCount:number}>
export type TeamPurgeStepReceipt<S extends TeamPurgeStep=TeamPurgeStep>=Selection<S>&Readonly<{completedAt:string;recordHash:string}>
const corrupt=()=>new WorkError('teloa/storage-corrupt','清除步骤的持久回执不完整。')

/** 调用方持有原清除请求事务锁；已有回执只按同一清单和选择读取，不能改成当前集合。 */
export async function readTeamPurgeStepReceipt<S extends TeamPurgeStep>(db:PoolClient,expected:Selection<S>):Promise<TeamPurgeStepReceipt<S>|undefined>{
 const {ownerId,requestId,step}=expected,row=(await db.query('select * from teloa_team_purge_step_receipts where owner_id=$1 and request_id=$2 and step=$3',[ownerId,requestId,step])).rows[0]
 if(!row)return undefined
 if(row.manifest_hash!==expected.manifestHash||row.selection_hash!==expected.selectionHash||row.deleted_count!==expected.deletedCount||!(row.completed_at instanceof Date)||!Number.isFinite(row.completed_at.getTime()))throw corrupt()
 const body={...expected,completedAt:row.completed_at.toISOString()}
 if(hash(body)!==row.record_hash)throw corrupt()
 return Object.freeze({...body,recordHash:row.record_hash})
}
export async function writeTeamPurgeStepReceipt<S extends TeamPurgeStep>(db:PoolClient,expected:Selection<S>,now:string,startedAt:string):Promise<TeamPurgeStepReceipt<S>>{
 if(typeof now!=='string'||!Number.isFinite(Date.parse(now))||!Number.isFinite(Date.parse(startedAt)))throw corrupt()
 const body={...expected,completedAt:new Date(Math.max(Date.parse(now),Date.parse(startedAt))).toISOString()},recordHash=hash(body)
 await db.query('insert into teloa_team_purge_step_receipts values($1,$2,$3,$4,$5,$6,$7,$8)',[body.ownerId,body.requestId,body.step,body.manifestHash,body.selectionHash,body.deletedCount,body.completedAt,recordHash])
 return Object.freeze({...body,recordHash})
}
