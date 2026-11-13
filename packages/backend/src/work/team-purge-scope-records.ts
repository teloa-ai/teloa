import type {PoolClient} from 'pg'
import {WorkError} from '@teloa/contract'
import {teamPurgeManifestEvidenceHash as hash,type TeamPurgeDatabaseRow,type TeamPurgeManifest} from './team-purge-manifests.ts'

// The business scope is the final record. The owner's workspace, independent library, and purge fence outlive it.
const tables=[
 {table:'teloa_derived_resource_receipts',keys:['owner_id','read_id'],where:'t.read_id in(select r.id from teloa_resource_reads r join teloa_message_snapshots s on s.id=r.snapshot_id where s.owner_id=$1 and s.session_id in(select id from sessions))',session:true},
 {table:'teloa_derived_resource_inputs',keys:['owner_id','session_id','resource_id','resource_version','source_version'],where:'t.session_id in(select id from sessions)',session:true},
 {table:'teloa_resource_reads',keys:['id'],where:'t.snapshot_id in(select id from teloa_message_snapshots where owner_id=$1 and session_id in(select id from sessions))',session:true,noOwner:true},
 {table:'teloa_message_snapshots',keys:['id'],where:'t.session_id in(select id from sessions)',session:true},
 {table:'teloa_conversation_work_context_requests',keys:['owner_id','request_id'],where:"t.request_spec->>'scopeId'=$2"},
 {table:'teloa_conversation_work_frozen_sessions',keys:['owner_id','session_id'],where:"exists(select 1 from teloa_conversation_work_contexts c where c.owner_id=t.owner_id and c.session_id=t.session_id and c.scope_id=$2)"},
 {table:'teloa_conversation_work_successors',keys:['owner_id','old_request_id'],where:"exists(select 1 from teloa_conversation_work_requests r where r.owner_id=t.owner_id and r.request_id=t.old_request_id and r.request_spec->>'scope'=$2)"},
 {table:'teloa_conversation_report_tasks',keys:['owner_id','child_request_id'],where:"exists(select 1 from teloa_conversation_work_requests r where r.owner_id=t.owner_id and r.request_id=t.request_id and r.request_spec->>'scope'=$2)"},
 {table:'teloa_conversation_work_requests',keys:['owner_id','request_id'],where:"t.request_spec->>'scope'=$2"},
 {table:'teloa_conversation_work_contexts',keys:['owner_id','session_id'],where:'t.scope_id=$2'},
 {table:'teloa_team_native_work',keys:['id'],where:"t.scopes=array[$2]::text[] and t.state in ('ended','rejected','cancelled')"},
 {table:'teloa_team_data_work',keys:['owner_id','id'],where:'t.scope=$2'},
 {table:'teloa_team_work_resumptions',keys:['owner_id','request_id'],where:'t.scope=$2'},
 {table:'teloa_team_work_gates',keys:['owner_id','scope'],where:'t.scope=$2'},
 {table:'teloa_business_scopes',keys:['owner_id','scope'],where:'t.scope=$2'},
] as const
const names=new Set<string>(tables.map(item=>item.table))
const sqlHash="encode(sha256(convert_to(to_jsonb(t)::text,'UTF8')),'hex')"
const conflict=()=>new WorkError('teloa/version-conflict','团队身份或归档记录与原清单不一致。')

type Table=typeof tables[number]
const ownerClause=(item:Table)=>'noOwner' in item?'true':'t.owner_id=$1'
const nativeSessions=(native:TeamPurgeManifest['body']['native'])=>native.sessions.filter(row=>row.action==='purge').map(row=>row.sessionId)
const sessionSql='with sessions as (select unnest($3::text[]) id where $1::text is not null and $2::text is not null) '

export async function readTeamPurgeScopeRecords(db:PoolClient,owner:string,scope:string,native:TeamPurgeManifest['body']['native'],lock=false){
 const rows:TeamPurgeDatabaseRow[]=[],referenceHash=hash({owner,scope})
 const sessions=nativeSessions(native),selected=tables.filter(item=>sessions.length>0||!('session' in item))
 const factsSql=(item:Table)=>{
  const key=item.keys.map(column=>`'${column}',t.${column}`).join(',')
  return `select '${item.table}' table_name,jsonb_build_object(${key}) key,${sqlHash} row_hash from public.${item.table} t
   where ${ownerClause(item)} and (${item.where}) order by ${item.keys.map(column=>'t.'+column).join(',')}
   limit 10001${lock?' for update of t nowait':''}`
 }
 const collect=(facts:readonly {table_name:string;key:TeamPurgeDatabaseRow['key'];row_hash:string}[])=>{
  if(rows.length+facts.length>10000)throw new WorkError('teloa/dependency-unavailable','团队归档记录超过单次清除上限。')
  rows.push(...facts.map(row=>({table:row.table_name,key:row.key,rowHash:row.row_hash,action:'purge' as const,referenceHash})))
 }
 if(lock)for(const item of selected){
  const args='session' in item?[owner,scope,sessions]:[owner,scope]
  collect((await db.query(('session' in item?sessionSql:'')+factsSql(item),args)).rows)
 }else{
  collect((await db.query(`${sessions.length?sessionSql:''}select * from (${selected.map(item=>'('+factsSql(item)+')').join(' union all ')}) facts limit 10001`,sessions.length?[owner,scope,sessions]:[owner,scope])).rows)
 }
 return rows
}

export function teamPurgeScopeRows(manifest:TeamPurgeManifest){return manifest.body.database.rows.filter(row=>names.has(row.table)&&row.action==='purge')}

export async function verifyTeamPurgeScopeRecords(db:PoolClient,manifest:TeamPurgeManifest,lock=false){
 const {ownerId,scope,native}=manifest.body,rows=teamPurgeScopeRows(manifest),actual=await readTeamPurgeScopeRecords(db,ownerId,scope,native,lock)
 const expected=new Set(rows.map(row=>hash(row)))
 if(!rows.some(row=>row.table==='teloa_business_scopes')||actual.length!==expected.size||actual.some(row=>!expected.has(hash(row))))throw conflict()
 return rows
}

export async function removeTeamPurgeScopeRecords(db:PoolClient,manifest:TeamPurgeManifest,check:()=>void){
 const {ownerId,scope,native}=manifest.body,rows=await verifyTeamPurgeScopeRecords(db,manifest,true),sessions=nativeSessions(native)
 check()
 for(const item of tables){
  const selected=rows.filter(row=>row.table===item.table)
  if(!selected.length)continue
  const byKey=item.keys.map(column=>`t.${column}=pinned.${column}`).join(' and ')
  const usesSessions='session' in item
  const removed=await db.query(`${usesSessions?sessionSql:''}delete from public.${item.table} t using jsonb_to_recordset(${usesSessions?'$4':'$3'}::jsonb) input(key jsonb,hash text),
   lateral jsonb_populate_record(null::public.${item.table},input.key) pinned
   where ${ownerClause(item)} and (${item.where}) and ${byKey} and ${sqlHash}=input.hash`,
  [ownerId,scope,...(usesSessions?[sessions]:[]),JSON.stringify(selected.map(row=>({key:row.key,hash:row.rowHash})))])
  check();if(removed.rowCount!==selected.length)throw conflict()
 }
}
