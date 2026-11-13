import type {PoolClient} from 'pg'
import {WorkError} from '@teloa/contract'
import {teamPurgeManifestEvidenceHash as hash,type TeamPurgeDatabaseRow,type TeamPurgeManifest} from './team-purge-manifests.ts'

// The business scope is the final record. The owner's workspace, independent library, and purge fence outlive it.
const tables=[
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

export async function readTeamPurgeScopeRecords(db:PoolClient,owner:string,scope:string,lock=false){
 const rows:TeamPurgeDatabaseRow[]=[],referenceHash=hash({owner,scope})
 for(const item of tables){
  const key=item.keys.map(column=>`'${column}',t.${column}`).join(',')
  const facts=(await db.query(`select jsonb_build_object(${key}) key,${sqlHash} row_hash from public.${item.table} t
   where t.owner_id=$1 and (${item.where}) order by ${item.keys.map(column=>'t.'+column).join(',')}
   limit 10001${lock?' for update of t nowait':''}`,[owner,scope])).rows
  if(rows.length+facts.length>10000)throw new WorkError('teloa/dependency-unavailable','团队归档记录超过单次清除上限。')
  rows.push(...facts.map(row=>({table:item.table,key:row.key,rowHash:row.row_hash,action:'purge' as const,referenceHash})))
 }
 return rows
}

export function teamPurgeScopeRows(manifest:TeamPurgeManifest){return manifest.body.database.rows.filter(row=>names.has(row.table)&&row.action==='purge')}

export async function verifyTeamPurgeScopeRecords(db:PoolClient,manifest:TeamPurgeManifest,lock=false){
 const {ownerId,scope}=manifest.body,rows=teamPurgeScopeRows(manifest),actual=await readTeamPurgeScopeRecords(db,ownerId,scope,lock)
 const expected=new Set(rows.map(row=>hash(row)))
 if(!rows.some(row=>row.table==='teloa_business_scopes')||actual.length!==expected.size||actual.some(row=>!expected.has(hash(row))))throw conflict()
 return rows
}

export async function removeTeamPurgeScopeRecords(db:PoolClient,manifest:TeamPurgeManifest,check:()=>void){
 const {ownerId,scope}=manifest.body,rows=await verifyTeamPurgeScopeRecords(db,manifest,true)
 check()
 for(const item of tables){
  const selected=rows.filter(row=>row.table===item.table)
  if(!selected.length)continue
  const byKey=item.keys.map(column=>`t.${column}=pinned.${column}`).join(' and ')
  const removed=await db.query(`delete from public.${item.table} t using jsonb_to_recordset($3::jsonb) input(key jsonb,hash text),
   lateral jsonb_populate_record(null::public.${item.table},input.key) pinned
   where t.owner_id=$1 and (${item.where}) and ${byKey} and ${sqlHash}=input.hash`,
  [ownerId,scope,JSON.stringify(selected.map(row=>({key:row.key,hash:row.rowHash})))])
  check();if(removed.rowCount!==selected.length)throw conflict()
 }
}
