import type {Pool,PoolClient} from 'pg'
import {WorkError,type BusinessSyncRecovery} from '@teloa/contract'

export async function initializeBusinessSyncRecovery(pool:Pool):Promise<void>{
 await pool.query(`select pg_advisory_xact_lock(hashtextextended('teloa/business-sync-recovery-schema',0));
 create table if not exists teloa_business_sync_recoveries(
  owner_id text not null,scope_id text not null,mapping_id text not null default '',
  reason text not null check(reason in ('team','scope','rule')),request_id uuid not null,
  paused_at timestamptz not null,resumed_at timestamptz not null check(resumed_at>=paused_at),
  primary key(owner_id,scope_id,reason,request_id),check((reason='rule')=(mapping_id<>''))
 );
 create index if not exists teloa_business_sync_recovery_position
  on teloa_business_sync_recoveries(owner_id,scope_id,mapping_id,resumed_at desc,paused_at,request_id);`)
}

/** 持久化周期调度位置与停用范围，保留来源游标、失败退避和已受理同步。 */
export async function recordBusinessSyncRecovery(db:PoolClient,owner:string,scope:string,input:BusinessSyncRecovery&{requestId:string;mappingId?:string}):Promise<void>{
 const mappingId=input.mappingId??''
 await db.query(`insert into teloa_business_sync_recoveries(owner_id,scope_id,mapping_id,reason,request_id,paused_at,resumed_at)
  select $1,$2,$3,$4,$5,$6,greatest($6::timestamptz,$7::timestamptz,max(resumed_at))
  from teloa_business_sync_recoveries where owner_id=$1 and scope_id=$2 and mapping_id=$3`,
 [owner,scope,mappingId,input.reason,input.requestId,input.pausedAt,input.resumedAt])
}

export async function readBusinessSyncRecoveries(db:PoolClient,owner:string,scope:string,mappingId?:string):Promise<Map<string,BusinessSyncRecovery>>{
 const rows=(await db.query(`select distinct on(mapping_id) mapping_id,reason,paused_at,resumed_at
  from teloa_business_sync_recoveries where owner_id=$1 and scope_id=$2 and ($3::text is null or mapping_id in ('',$3))
  order by mapping_id,resumed_at desc,paused_at,request_id`,[owner,scope,mappingId??null])).rows
 return new Map(rows.map(row=>{
  if(!(row.paused_at instanceof Date)||!(row.resumed_at instanceof Date)||row.paused_at>row.resumed_at||
   !Number.isFinite(row.paused_at.getTime())||!Number.isFinite(row.resumed_at.getTime())||
   !['team','scope','rule'].includes(row.reason)||typeof row.mapping_id!=='string'||(row.reason==='rule')!==!!row.mapping_id)
   throw new WorkError('teloa/storage-corrupt','数据同步恢复位置不完整。')
  return [row.mapping_id,{reason:row.reason,pausedAt:row.paused_at.toISOString(),resumedAt:row.resumed_at.toISOString()}]
 }))
}

export function businessSyncRecoveryFor(recoveries:ReadonlyMap<string,BusinessSyncRecovery>,mappingId:string):BusinessSyncRecovery|undefined{
 const scope=recoveries.get(''),rule=recoveries.get(mappingId)
 return scope&&(!rule||scope.resumedAt>rule.resumedAt)?scope:rule
}
