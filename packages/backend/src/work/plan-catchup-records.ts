import {createHash} from 'node:crypto'
import type {Pool,PoolClient} from 'pg'
import {initializeTeamPurgeDatabaseAdmission,artifactPurgeDeleteAdmission} from './team-purge-database-admission.ts'
import {WorkError,readPlanCatchupConfirm,readPlanCatchupReceipt,readPlanCatchupReceiptItem,type PlanCatchupConfirm,type PlanCatchupReceipt} from '@teloa/contract'

export const catchupHash=(value:unknown)=>createHash('sha256').update(JSON.stringify(value)).digest('hex')
export const catchupOriginKey=(owner:string,planId:string,configVersion:number,occurrenceId:string)=>catchupHash(['teloa/plan-catchup-origin',owner,planId,configVersion,occurrenceId])
export const catchupCorrupt=()=>new WorkError('teloa/storage-corrupt','补跑批次或原发生身份损坏，已停止处理。')
export type StoredCatchupBatch={id:string;ownerId:string;planId:string;planVersion:number;configVersion:number;createdAt:string;request:PlanCatchupConfirm}
const uuid=(v:unknown):v is string=>typeof v==='string'&&/^[0-9a-f]{8}-[0-9a-f]{4}-[1-8][a-f0-9]{3}-[89ab][a-f0-9]{3}-[a-f0-9]{12}$/i.test(v)
const positive=(v:unknown):v is number=>Number.isSafeInteger(v)&&Number(v)>0

export async function initializePlanCatchupRecords(pool:Pool):Promise<void>{await initializeTeamPurgeDatabaseAdmission(pool);await pool.query(`
 create unique index if not exists teloa_plan_occurrences_owner_identity on teloa_plan_occurrences(owner_id,id);
 create unique index if not exists teloa_plan_recovery_owner_identity on teloa_plan_recovery_boundaries(owner_id,id);
 create table if not exists teloa_plan_catchup_batches(
  id uuid primary key,owner_id text not null,request_id uuid not null,plan_id uuid not null,
  plan_version integer not null check(plan_version>0),config_version integer not null check(config_version>0 and config_version<=plan_version),
  request_spec jsonb not null check(jsonb_typeof(request_spec)='object'),request_hash text not null check(request_hash ~ '^[a-f0-9]{64}$'),created_at timestamptz not null,
  unique(owner_id,request_id),unique(owner_id,id),foreign key(plan_id,owner_id) references teloa_plans(id,owner_id)
 );
 create table if not exists teloa_plan_catchup_claims(
  owner_id text not null,batch_id uuid not null,boundary_id uuid not null,origin_key text not null check(origin_key ~ '^[a-f0-9]{64}$'),claim_id uuid not null,
  origin jsonb not null check(jsonb_typeof(origin)='object'),origin_hash text not null check(origin_hash ~ '^[a-f0-9]{64}$'),
  primary key(owner_id,batch_id,origin_key),unique(owner_id,claim_id),
  foreign key(owner_id,batch_id) references teloa_plan_catchup_batches(owner_id,id),foreign key(owner_id,claim_id) references teloa_plan_occurrences(owner_id,id),foreign key(owner_id,boundary_id) references teloa_plan_recovery_boundaries(owner_id,id)
 );
 create index if not exists teloa_plan_catchup_plan_history on teloa_plan_catchup_batches(owner_id,plan_id,created_at desc,id desc);
 create or replace function teloa_plan_catchup_immutable() returns trigger language plpgsql as $$ begin
  if TG_TABLE_NAME='teloa_plan_catchup_batches' then ${artifactPurgeDeleteAdmission(['id'])} else ${artifactPurgeDeleteAdmission(['owner_id','batch_id','origin_key'])} end if;
  raise exception 'catchup identity and authorization are immutable'; end $$;
 create or replace trigger teloa_plan_catchup_batches_immutable before update or delete on teloa_plan_catchup_batches for each row execute function teloa_plan_catchup_immutable();
 create or replace trigger teloa_plan_catchup_claims_immutable before update or delete on teloa_plan_catchup_claims for each row execute function teloa_plan_catchup_immutable();
`)}

export function readStoredCatchupBatch(row:Record<string,unknown>):StoredCatchupBatch{
 try{
  const request=readPlanCatchupConfirm(row.request_spec)
  if(!uuid(row.id)||typeof row.owner_id!=='string'||!row.owner_id.trim()||row.owner_id.length>128||row.request_id!==request.requestId||row.plan_id!==request.request.planId||!positive(row.plan_version)||!positive(row.config_version)||row.config_version>row.plan_version||!(row.created_at instanceof Date)||!Number.isFinite(row.created_at.getTime())||catchupHash(request)!==row.request_hash)throw Error()
  return {id:row.id,ownerId:row.owner_id,planId:row.plan_id,planVersion:row.plan_version,configVersion:row.config_version,createdAt:row.created_at.toISOString(),request}
 }catch{throw catchupCorrupt()}
}

export async function readCatchupReceipt(db:Pick<PoolClient,'query'>,batch:StoredCatchupBatch):Promise<PlanCatchupReceipt>{
 const rows=(await db.query(`select c.*,o.owner_id as claim_owner,o.plan_id,o.plan_version,o.config_version,o.occurrence_id,o.scheduled_at,o.claimed_at,b.plan_id as boundary_plan,b.config_version as boundary_version
  from teloa_plan_catchup_claims c join teloa_plan_occurrences o on o.owner_id=c.owner_id and o.id=c.claim_id
  join teloa_plan_recovery_boundaries b on b.owner_id=c.owner_id and b.id=c.boundary_id
  where c.owner_id=$1 and c.batch_id=$2 order by c.origin_key`,[batch.ownerId,batch.id])).rows
 try{
  const items=rows.map(r=>readPlanCatchupReceiptItem(r.origin))
  if(rows.length!==batch.request.selectedKeys.length||rows.some((r,i)=>{const origin=items[i]!;return r.origin_key!==batch.request.selectedKeys[i]||r.claim_owner!==batch.ownerId||r.plan_id!==batch.planId||r.plan_version!==batch.planVersion||r.config_version!==batch.configVersion||r.boundary_plan!==batch.planId||r.boundary_version!==batch.configVersion||catchupHash(origin)!==r.origin_hash||origin.boundaryId!==r.boundary_id||origin.key!==r.origin_key||origin.key!==catchupOriginKey(batch.ownerId,batch.planId,batch.configVersion,r.occurrence_id)||origin.claimId!==r.claim_id||origin.configVersion!==r.config_version||origin.occurrenceId!==r.occurrence_id||origin.scheduledAt!==r.scheduled_at.toISOString()||r.claimed_at.toISOString()!==batch.createdAt}))throw Error()
  return readPlanCatchupReceipt({id:batch.id,ownerId:batch.ownerId,planId:batch.planId,planVersion:batch.planVersion,configVersion:batch.configVersion,requestId:batch.request.requestId,createdAt:batch.createdAt,limits:batch.request.request.limits,items})
 }catch{throw catchupCorrupt()}
}
