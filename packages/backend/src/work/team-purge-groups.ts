import type {Pool,PoolClient} from 'pg'
import {WorkError} from '@teloa/contract'
import {teamPurgeManifestEvidenceHash as hash,type TeamPurgeDatabaseRow,type TeamPurgeManifest} from './team-purge-manifests.ts'

type GroupTable={table:string;keys:readonly string[];where?:string;immutable?:true}
const groupTables:readonly GroupTable[]=[
 {table:'teloa_group_delivery_recovery_rejections',keys:['owner_id','request_id'],where:"t.request_spec->>'groupId' in(select id::text from groups)",immutable:true},
 {table:'teloa_group_delivery_recoveries',keys:['id'],where:"t.request_spec->>'groupId' in(select id::text from groups)",immutable:true},
 {table:'teloa_group_work_inputs',keys:['owner_id','request_id'],immutable:true},
 {table:'teloa_group_task_handoffs',keys:['owner_id','task_id','position']},
 {table:'teloa_group_task_sources',keys:['task_id']},
 {table:'teloa_group_read_cursors',keys:['owner_id','group_id','channel_key']},
 {table:'teloa_group_reactions',keys:['owner_id','message_id','actor_kind','actor_id','emoji']},
 {table:'teloa_group_run_sources',keys:['owner_id','message_id'],immutable:true},
 {table:'teloa_group_routing_wakes',keys:['owner_id','message_id']},
 {table:'teloa_group_routing_attempts',keys:['owner_id','message_id','attempt_version'],immutable:true},
 {table:'teloa_group_routing_outbox',keys:['id']},
 {table:'teloa_group_messages',keys:['id']},
 {table:'teloa_group_routing_decisions',keys:['owner_id','message_id'],immutable:true},
 {table:'teloa_role_memory_views',keys:['owner_id','id'],immutable:true},
 {table:'teloa_group_work_link_requests',keys:['owner_id','request_id']},
 {table:'teloa_group_work_links',keys:['group_id']},
 {table:'teloa_group_change_requests',keys:['owner_id','request_id']},
 {table:'teloa_group_agent_grants',keys:['group_id','role_id','grant_version']},
 {table:'teloa_group_members',keys:['group_id','member_key']},
 {table:'teloa_group_resource_requests',keys:['owner_id','request_id']},
 {table:'teloa_group_resource_versions',keys:['resource_id','version']},
 {table:'teloa_group_resources',keys:['id']},
 {table:'teloa_attachments',keys:['owner_id','attachment_id'],where:'t.uploaded_in_group_id in(select id from groups)'},
 {table:'teloa_groups',keys:['id'],where:'t.id in(select id from groups)'},
]
export const teamPurgeImmutableGroupTables=groupTables.filter(item=>item.immutable).map(item=>item.table)
const names=new Set(groupTables.map(item=>item.table))
const scopeSql="with groups as materialized(select id from public.teloa_groups where owner_id=$1 and definition->>'scope'=$2)"
const where=(item:GroupTable)=>item.where??'t.group_id in(select id from groups)'
const sqlHash="encode(sha256(convert_to(to_jsonb(t)::text,'UTF8')),'hex')"
const conflict=()=>new WorkError('teloa/version-conflict','群、路由记录或群关联与原清除清单不一致。')

export async function initializeTeamPurgeGroupWrites(pool:Pool){await pool.query(`
 create or replace function teloa_group_purge_write_guard() returns trigger language plpgsql set search_path=pg_catalog,public,pg_temp as $$
 declare row_data jsonb;group_key uuid;scope_key text;begin
  row_data:=to_jsonb(new);
  if TG_TABLE_NAME='teloa_groups' then scope_key:=row_data#>>'{definition,scope}';
  else
   group_key:=(case when TG_TABLE_NAME='teloa_attachments' then row_data->>'uploaded_in_group_id'
    else coalesce(row_data->>'group_id',row_data#>>'{request_spec,groupId}') end)::uuid;
   select definition->>'scope' into scope_key from teloa_groups where id=group_key and owner_id=row_data->>'owner_id';
  end if;
  if scope_key is not null and scope_key<>'general' then perform teloa_purge_assert_scope_write(row_data->>'owner_id',scope_key);end if;
  return new;
 end $$;
 ${groupTables.map(item=>
  `create or replace trigger teloa_group_purge_write_guard before insert or update on public.${item.table} for each row execute function teloa_group_purge_write_guard();`).join('\n')}
`)}

export async function readTeamPurgeGroups(db:PoolClient,owner:string,scope:string,lock=false):Promise<TeamPurgeDatabaseRow[]>{
 const facts=(item:GroupTable)=>`select '${item.table}' table_name,jsonb_build_object(${item.keys.map(key=>`'${key}',t.${key}`).join(',')}) key,
  ${sqlHash} row_hash from public.${item.table} t where t.owner_id=$1 and ${where(item)} order by ${item.keys.map(key=>'t.'+key).join(',')}
  limit 10001${lock?' for update of t nowait':''}`
 const selected=lock?[]:(await db.query(`${scopeSql} select * from (${groupTables.map(item=>'('+facts(item)+')').join(' union all ')}) facts limit 10001`,[owner,scope])).rows
 if(lock)for(const item of [groupTables.at(-1)!,...groupTables.slice(0,-1)]){
  selected.push(...(await db.query(scopeSql+' '+facts(item),[owner,scope])).rows)
  if(selected.length>10000)break
 }
 if(selected.length>10000)throw new WorkError('teloa/dependency-unavailable','团队群记录超过单次清除上限。')
 const referenceHash=hash({owner,scope,area:'groups'})
 return selected.map(row=>({table:row.table_name,key:row.key,rowHash:row.row_hash,action:row.table==='teloa_attachments'?'retain':'purge',referenceHash}))
}

export async function checkTeamPurgeGroupReferences(db:PoolClient,owner:string,scope:string){
 const {rows}=await db.query(`${scopeSql}, tasks as materialized(select id from teloa_tasks where owner_id=$1 and definition->>'scope'=$2),
  runs as materialized(select id from teloa_task_runs where owner_id=$1 and task_id in(select id from tasks)),
  messages as materialized(select id from teloa_group_messages where owner_id=$1 and group_id in(select id from groups))
  select 'groups' reason where
   exists(select 1 from teloa_group_messages m where m.id in(select id from messages) and m.author_id='self'
    and not exists(select 1 from teloa_group_routing_decisions d where d.owner_id=$1 and d.message_id=m.id))
   or exists(select 1 from teloa_group_routing_attempts where owner_id=$1 and group_id in(select id from groups) and decision is null)
   or exists(select 1 from teloa_group_routing_wakes where owner_id=$1 and group_id in(select id from groups) and state<>'settled')
   or exists(select 1 from teloa_group_work_inputs where owner_id=$1 and group_id in(select id from groups) and state in ('reserved','continued','unknown'))
   or exists(select 1 from teloa_group_routing_outbox o where o.owner_id=$1 and o.group_id in(select id from groups) and
    (o.state not in ('settled','blocked') or o.reply_execution->>'state' in ('prepared','submitting','accepted','active','unknown')
     or o.reply_execution ? 'nativeMessageId' and not(o.reply_execution ? 'evidence' or o.reply_execution ? 'nativeTerminal')))
  union all select 'shared-references' where
   exists(select 1 from teloa_groups g where g.id in(select id from groups)
    and coalesce(g.request_spec#>>'{fields,scope}',g.request_spec->>'scope') is distinct from $2)
   or exists(select 1 from teloa_tasks where owner_id=$1 and definition->>'scope'<>$2 and definition->>'groupId' in(select id::text from groups))
   or exists(select 1 from teloa_plans where owner_id=$1 and scope<>$2 and definition->>'groupId' in(select id::text from groups))
   or exists(select 1 from teloa_projects p where p.owner_id=$1 and p.definition->>'scope'<>$2 and exists(
    select 1 from jsonb_array_elements(coalesce(p.definition->'links','[]')||coalesce(p.definition->'references','[]')) r
     where r->>'kind'='group' and r->>'id' in(select id::text from groups)))
   or exists(select 1 from teloa_role_work_delegations d where d.owner_id=$1 and d.fields->'groupIds' ?| array(select id::text from groups))
   or exists(select 1 from teloa_group_work_links l where l.owner_id=$1 and l.group_id not in(select id from groups)
    and exists(select 1 from jsonb_array_elements(l.links) r where r->>'scope'=$2))
   or exists(select 1 from teloa_group_routing_outbox where owner_id=$1 and group_id in(select id from groups)
    and (task_id not in(select id from tasks) or run_id not in(select id from runs) or business_target->>'scope'<>$2))
   or exists(select 1 from teloa_group_messages where owner_id=$1 and group_id in(select id from groups) and (task_id not in(select id from tasks) or run_id not in(select id from runs)))
   or exists(select 1 from teloa_group_messages where root_id in(select id from messages) and id not in(select id from messages))
   or exists(select 1 from teloa_role_memory_views v join teloa_role_work_delegations d on d.owner_id=v.owner_id and d.fields->>'memoryViewId'=v.id::text
    where v.owner_id=$1 and v.group_id in(select id from groups))
   or exists(select 1 from teloa_plan_changes c join teloa_plans p on p.owner_id=c.owner_id and p.id=c.plan_id
    where p.owner_id=$1 and p.scope<>$2 and c.result->>'groupId' in(select id::text from groups))
   or exists(select 1 from teloa_group_reactions r where r.owner_id=$1 and r.group_id in(select id from groups) and r.run_id not in(select id from runs))
   ${['teloa_group_work_inputs','teloa_group_task_handoffs','teloa_group_task_sources'].map(table=>`or exists(select 1 from ${table} where owner_id=$1 and (group_id in(select id from groups)) is distinct from (task_id in(select id from tasks)))`).join('\n   ')}
 `,[owner,scope])
 return rows.map(row=>row.reason as string)
}

export async function verifyTeamPurgeGroups(db:PoolClient,manifest:TeamPurgeManifest,lock=false){
 const {ownerId,scope}=manifest.body,fixed=manifest.body.database.rows.filter(row=>names.has(row.table)),known=new Set(fixed.map(row=>hash(row)))
 const actual=await readTeamPurgeGroups(db,ownerId,scope,lock)
 if(actual.length!==known.size||actual.some(row=>!known.has(hash(row))))throw conflict()
 return fixed
}

export async function lockTeamPurgeGroups(db:PoolClient,manifest:TeamPurgeManifest,check:()=>void){
 const {ownerId,scope,requestId}=manifest.body
 if(!manifest.body.database.rows.some(row=>row.table==='teloa_groups'))return {rows:[],remove:async()=>{}}
 const knownTables=await db.query(`select 1 from pg_constraint f join pg_class p on p.oid=f.confrelid join pg_class c on c.oid=f.conrelid
  join pg_namespace n on n.oid=c.relnamespace join pg_namespace pn on pn.oid=p.relnamespace
  where f.contype='f' and pn.nspname='public' and p.relname=any($1::text[]) and (n.nspname<>'public' or not(c.relname=any($2::text[]))) limit 1`,
 [[...names].filter(name=>name!=='teloa_attachments'),[...names]])
 if(knownTables.rowCount)throw new WorkError('teloa/dependency-unavailable','群记录存在未核对的外键。',{reason:'team-purge-unsupported-areas',areas:['groups']})
 const rows=await verifyTeamPurgeGroups(db,manifest,true);check()
 if((await checkTeamPurgeGroupReferences(db,ownerId,scope)).length)throw conflict()
 return {rows,remove:async(validate:()=>void)=>{
  await db.query("select set_config('teloa.team_purge_owner',$1,true),set_config('teloa.team_purge_request',$2,true),set_config('teloa.team_purge_manifest',$3,true),set_config('teloa.team_purge_step','group-records/v1',true)",[ownerId,requestId,manifest.manifestHash])
  const remove=async(items:readonly GroupTable[])=>{
   const targets=items.map(item=>rows.filter(row=>row.table===item.table))
   if(!targets.some(group=>group.length))return
   const statements=items.map((item,i)=>{
    const action=item.table==='teloa_attachments'?'update public.teloa_attachments t set uploaded_in_group_id=null from':'delete from public.'+item.table+' t using'
    return `removed_${i} as (${action} jsonb_to_recordset($${i+2}::jsonb) input(key jsonb,hash text),
     lateral jsonb_populate_record(null::public.${item.table},input.key) pinned where t.owner_id=$1
      and ${item.keys.map(key=>`t.${key}=pinned.${key}`).join(' and ')} and ${sqlHash}=input.hash returning 1)`
   })
   const result=await db.query(`with ${statements.join(',')} ${items.map((_,i)=>`select ${i} position,count(*)::int count from removed_${i}`).join(' union all ')}`,[ownerId,...targets.map(group=>JSON.stringify(group.map(row=>({key:row.key,hash:row.rowHash}))))])
   validate();if(result.rows.length!==items.length||result.rows.some(row=>row.count!==targets[row.position]?.length))throw conflict()
  }
  const outbox=groupTables.findIndex(item=>item.table==='teloa_group_routing_outbox')
  for(const item of groupTables.slice(0,outbox))await remove([item])
  // Replies reference the outbox; the outbox and decisions reference the original message.
  await remove(groupTables.slice(outbox,outbox+3))
  for(const item of groupTables.slice(outbox+3))await remove([item])
 }}
}
