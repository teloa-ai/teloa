import {WorkError,isBusinessScopeKey} from '@teloa/contract'

export type TeamPurgeSessionReference=Readonly<{sessionId:string;scopes:readonly string[];unresolved:boolean;referenceHash:string;businessReservation?:string;runReservations?:readonly string[];employeeIds?:readonly string[]}>
// 每条关系都保留历史及来源，解除关联不等于删除会话。正文仅在数据库内形成摘要。
// 这里只表示平台已知的直接关系；原生父子链、内存会话和文件须由其存储另行盘点。
const sources:readonly [string,string][]=[
 ['context',`select c.session_id,c.scope_id scope,to_jsonb(c) evidence from teloa_conversation_work_contexts c where c.owner_id=$1`],
 ['object',`select c.session_id,coalesce(c.scope_id,t.definition->>'scope',rs.scope) scope,to_jsonb(c)||jsonb_build_object('taskScope',t.definition->>'scope','roleScopes',r.definition->'scopes') evidence
  from teloa_object_conversations c left join teloa_tasks t on c.kind='task' and t.owner_id=c.owner_id and t.id=c.object_id
  left join teloa_roles r on c.kind='role' and r.owner_id=c.owner_id and r.id=c.object_id
  left join lateral jsonb_array_elements_text(r.definition->'scopes') rs(scope) on c.scope_id is null
  where c.owner_id=$1`],
 ['object-task',`select c.session_id,t.definition->>'scope' scope,to_jsonb(c)||jsonb_build_object('taskScope',t.definition->>'scope') evidence
  from teloa_object_conversations c join teloa_tasks t on t.owner_id=c.owner_id and t.id=c.object_id where c.owner_id=$1 and c.kind='task'`],
 ['business',`select b.session_id,coalesce(b.scope_id,d.scope_id) scope,to_jsonb(b)||jsonb_build_object('draftScope',d.scope_id) evidence from teloa_business_conversation_bindings b
  left join teloa_business_configuration_drafts d on d.owner_id=b.owner_id and d.id=b.draft_id where b.owner_id=$1 and b.session_id is not null`],
 ['work-request',`select w.session_id,w.request_spec->>'scope' scope,to_jsonb(w) evidence from teloa_conversation_work_requests w where w.owner_id=$1`],
 ['work-target',`select w.session_id,t.value->>'scope' scope,to_jsonb(w) evidence from teloa_conversation_work_requests w cross join lateral jsonb_array_elements(w.targets) t where w.owner_id=$1`],
 ['native-work',`select w.session_id,s.scope,to_jsonb(w) evidence from teloa_team_native_work w cross join lateral unnest(w.scopes) s(scope) where w.owner_id=$1`],
 ['run',`select r.session_id,t.definition->>'scope' scope,to_jsonb(r)||jsonb_build_object('taskScope',t.definition->>'scope') evidence from teloa_task_runs r
  join teloa_tasks t on t.owner_id=r.owner_id and t.id=r.task_id where r.owner_id=$1`],
 ['group-reply',`select o.reply_execution->>'sessionId' session_id,g.definition->>'scope' scope,to_jsonb(o) evidence
  from teloa_group_routing_outbox o join teloa_groups g on g.owner_id=o.owner_id and g.id=o.group_id
  where o.owner_id=$1 and o.reply_execution->>'sessionId'='group-reply-'||o.id::text
   and (o.reply_execution ? 'nativeMessageId' or o.reply_execution ? 'nativeInputSha256')`],
 ['run-runtime',`select s.session_id,t.definition->>'scope' scope,to_jsonb(s)||jsonb_build_object('parent',r.session_id,'taskScope',t.definition->>'scope') evidence from teloa_task_run_runtime_links s
  join teloa_task_runs r on r.owner_id=s.owner_id and r.id=s.run_id join teloa_tasks t on t.owner_id=r.owner_id and t.id=r.task_id where s.owner_id=$1 and s.session_id is not null`],
 ['subagent',`select s.child_session_id session_id,t.definition->>'scope' scope,to_jsonb(s)||jsonb_build_object('parent',r.session_id,'taskScope',t.definition->>'scope') evidence from teloa_task_run_subagents s
  join teloa_task_runs r on r.owner_id=s.owner_id and r.id=s.run_id join teloa_tasks t on t.owner_id=r.owner_id and t.id=r.task_id where s.owner_id=$1 and s.child_session_id is not null`],
 ['project',`select m.session_id,m.scope,to_jsonb(m)||jsonb_build_object('projectScope',p.definition->>'scope') evidence from teloa_project_conversation_memberships m
  left join teloa_projects p on p.owner_id=m.owner_id and p.id=m.project_id where m.owner_id=$1`],
 ['project-owner',`select m.session_id,p.definition->>'scope' scope,to_jsonb(m)||jsonb_build_object('projectScope',p.definition->>'scope') evidence from teloa_project_conversation_memberships m
  join teloa_projects p on p.owner_id=m.owner_id and p.id=m.project_id where m.owner_id=$1`],
 ['project-use',`select u.session_id,p.definition->>'scope' scope,to_jsonb(u)||jsonb_build_object('projectScope',p.definition->>'scope') evidence from teloa_project_context_uses u
  join teloa_projects p on p.owner_id=u.owner_id and p.id=u.project_id where u.owner_id=$1`],
 ['project-knowledge',`select k.session_id,p.definition->>'scope' scope,to_jsonb(k)-'text' evidence from teloa_project_knowledge_reads k
  join teloa_projects p on p.owner_id=k.owner_id and p.id=k.project_id where k.owner_id=$1`],
]
export const teamPurgeSessionReferenceCtes=`native_reference_facts as materialized (
 ${sources.map(([kind,query])=>`select session_id,scope,'${kind}' kind,encode(sha256(convert_to(evidence::text,'UTF8')),'hex') digest,
  ${kind==='business'?"evidence->>'request_id'":"null::text"} business_reservation,
  ${kind==='run'?"evidence->>'request_id'":"null::text"} run_reservation,
  ${kind==='object'?"case when evidence->>'kind'='role' and evidence->'roleScopes'=jsonb_build_array(scope) then evidence->>'object_id' end":"null::text"} employee_id from (${query}) source`).join('\n union all\n')}
), native_scope_sessions as materialized (select distinct session_id from native_reference_facts where scope=$2)`

/** 供原生父子链核对使用；包含其他范围的关系，不能只取目标团队后误判子会话独占。 */
export const teamPurgeGroupedReferencesSql=`select session_id,array_agg(distinct scope order by scope) filter(where scope is not null) scopes,bool_or(scope is null) unresolved,
  max(business_reservation) business_reservation,
  array_agg(distinct run_reservation order by run_reservation) filter(where run_reservation is not null) run_reservations,
  array_agg(distinct employee_id order by employee_id) filter(where employee_id is not null) employee_ids,
  encode(sha256(convert_to(string_agg(kind||':'||coalesce(scope,'')||':'||digest,'|' order by kind,scope,digest),'UTF8')),'hex') reference_hash
  from native_reference_facts group by session_id order by session_id limit 10001`
export const teamPurgeUnhandledSessionReferencesSql=`select 1 from native_reference_facts where scope=$2 and kind not in ('context','object','object-task','business','run','run-runtime','subagent','project-owner','project-use','project-knowledge','group-reply')
 and not(kind in ('work-request','work-target') and not exists(select 1 from teloa_conversation_work_requests r
  where r.owner_id=$1 and r.session_id=native_reference_facts.session_id
   and (r.request_spec->>'scope'=$2 or exists(select 1 from jsonb_array_elements(r.targets) target where target->>'scope'=$2))
   and (r.request_spec->>'scope'<>$2 or exists(select 1 from jsonb_array_elements(r.targets) target where target->>'scope' is distinct from $2)
    or exists(select 1 from teloa_conversation_work_successors s join teloa_conversation_work_requests old_r on old_r.owner_id=s.owner_id and old_r.request_id=s.old_request_id
     join teloa_conversation_work_requests new_r on new_r.owner_id=s.owner_id and new_r.request_id=s.new_request_id
     where s.owner_id=r.owner_id and r.request_id in (s.old_request_id,s.new_request_id)
      and (old_r.request_spec->>'scope' is distinct from $2 or new_r.request_spec->>'scope' is distinct from $2)))))
 and not(kind='native-work' and not exists(select 1 from teloa_team_native_work w where w.owner_id=$1 and w.session_id=native_reference_facts.session_id
  and $2=any(w.scopes) and (w.scopes<>array[$2]::text[] or exists(select 1 from teloa_team_native_work later where later.replaces_id=w.id and (later.owner_id,later.scopes) is distinct from ($1,array[$2]::text[])))))
 and not(kind='project' and exists(select 1 from teloa_project_conversation_memberships m join teloa_projects p on p.owner_id=m.owner_id and p.id=m.project_id
  where m.owner_id=$1 and m.session_id=native_reference_facts.session_id and p.definition->>'scope'=$2)) limit 1`
export function readTeamPurgeSessionReferences(value:unknown):readonly TeamPurgeSessionReference[]|null{
 const corrupt=()=>new WorkError('teloa/storage-corrupt','团队会话关联证据不完整。')
 if(!Array.isArray(value))throw corrupt()
 const rows=value as Record<string,unknown>[]
 if(rows.length>10000)return null
 return Object.freeze(rows.map(row=>{
  if(!row||typeof row!=='object')throw corrupt()
  const scopes=row.scopes??[]
  if(typeof row.session_id!=='string'||!/^[a-zA-Z0-9_-]{1,128}$/.test(row.session_id)||!Array.isArray(scopes)||scopes.some(s=>!isBusinessScopeKey(s))||typeof row.unresolved!=='boolean'||typeof row.reference_hash!=='string'||!/^[a-f0-9]{64}$/.test(row.reference_hash))throw corrupt()
  if(row.business_reservation!=null&&(typeof row.business_reservation!=='string'||!/^[a-f0-9-]{36}$/i.test(row.business_reservation)))throw corrupt()
  const runs=row.run_reservations??[]
  const employees=row.employee_ids??[]
  const uuidList=(ids:unknown):ids is string[]=>Array.isArray(ids)&&ids.every(id=>typeof id==='string'&&/^[a-f0-9-]{36}$/i.test(id))
  if(!uuidList(runs)||!uuidList(employees))throw corrupt()
  return Object.freeze({sessionId:row.session_id,scopes:Object.freeze(scopes as string[]),unresolved:row.unresolved,referenceHash:row.reference_hash,
   ...(typeof row.business_reservation==='string'?{businessReservation:row.business_reservation}:{}),
   ...(runs.length?{runReservations:Object.freeze(runs)}:{}),...(employees.length?{employeeIds:Object.freeze(employees)}:{})})
 }))
}
