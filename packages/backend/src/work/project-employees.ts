import {isDeepStrictEqual} from 'node:util'
import type {Pool,PoolClient} from 'pg'
import {assertTeamHistoryChange} from './team-work-lifecycle.ts'
import {WorkError,isRecord,projectInput,projectUuid,roleSupportsScope,readProjectEmployee,readProjectEmployeeMutation,readProjectEmployeeReceipt,type ProjectEmployeeReceipt} from '@teloa/contract'
import {BusinessScopeService} from './business-scopes.ts'

type Change={owner:string;projectId:string;roleIds:readonly string[]}
const listeners=new WeakMap<Pool,Set<(change:Change)=>void>>()
const epochs=new WeakMap<Pool,Map<string,number>>()
const epochKey=(owner:string,projectId:string,roleId:string)=>JSON.stringify([owner,projectId,roleId])
export function subscribeProjectEmployeeChanges(pool:Pool,listener:(change:Change)=>void){if(!listeners.has(pool))listeners.set(pool,new Set());listeners.get(pool)!.add(listener);return()=>{listeners.get(pool)?.delete(listener)}}
export async function initializeProjectEmployees(pool:Pool|PoolClient){await pool.query(`
 create index if not exists teloa_projects_link_lookup on teloa_projects using gin((definition->'links'));
 create table if not exists teloa_project_employee_rosters(project_id uuid primary key references teloa_projects(id),revision integer not null check(revision>0));
 create table if not exists teloa_project_employees(
  project_id uuid not null references teloa_projects(id),role_id uuid not null,state text not null check(state in('active','removed')),
  version integer not null check(version>0),changed_at timestamptz not null,primary key(project_id,role_id)
 );
 create index if not exists teloa_project_employee_roles on teloa_project_employees(role_id,project_id) where state='active';
 create table if not exists teloa_project_work_contexts(
  owner_id text not null,task_id uuid not null,project_id uuid not null references teloa_projects(id),
  created_at timestamptz not null default now(),primary key(owner_id,task_id,project_id)
 );
 create table if not exists teloa_project_employee_changes(
  owner_id text not null,request_id uuid not null,project_id uuid not null references teloa_projects(id),revision integer not null check(revision>0),
  spec jsonb not null,receipt jsonb not null,created_at timestamptz not null,primary key(owner_id,request_id),unique(project_id,revision)
 );
`)}
const ownerKey=(owner:string)=>{if(typeof owner!=='string'||!owner.trim()||owner.length>128)throw new WorkError('teloa/forbidden','需要有效的本人身份。')}
const missing=()=>new WorkError('teloa/not-found','项目不存在或不可访问。')
const denied=(projectId:string,roleId:string)=>new WorkError('teloa/forbidden','该员工不是项目的有效成员，请先在项目成员中手动添加。',{reason:'project-member-required',projectId,roleId})
/** 运行与派生工作只读资格；此函数绝不创建或恢复成员。 */
export async function requireProjectEmployee(db:Pool|PoolClient,owner:string,projectId:string,roleId:string):Promise<number>{
 ownerKey(owner);if(!projectUuid(projectId)||!projectUuid(roleId))throw denied(projectId,roleId)
 const row=(await db.query(`select m.version from teloa_project_employees m join teloa_projects p on p.id=m.project_id join teloa_roles r on r.id=m.role_id and r.owner_id=p.owner_id
  where p.owner_id=$1 and m.project_id=$2 and m.role_id=$3 and m.state='active' and r.state='active'
  and (p.definition->>'scope'='general' or r.definition->'scopes' ? (p.definition->>'scope')) for share of m`,[owner,projectId,roleId])).rows[0]
 if(!row)throw denied(projectId,roleId);return row.version as number
}
export type ConversationProjectOrigin={projectId:string|null;bindingVersion:number}
const projectOriginChanged=()=>new WorkError('teloa/version-conflict','原指令的项目归属已变化，请在当前项目重新发起工作。',{reason:'conversation-project-changed'})
export function readStoredConversationProjectOrigin(value:unknown):ConversationProjectOrigin|undefined{
 if(value===null||value===undefined)return undefined
 if(!isRecord(value)||Object.keys(value).length!==2||!(value.projectId===null||projectUuid(value.projectId))||typeof value.bindingVersion!=='number'||!Number.isSafeInteger(value.bindingVersion)||value.bindingVersion<(value.projectId===null?0:1)||value.bindingVersion>2147483647)throw new WorkError('teloa/storage-corrupt','原交办的项目来源记录损坏。')
 return {projectId:value.projectId,bindingVersion:value.bindingVersion}
}

/** 当前绑定只在接单时捕获。已派发的本人指令须与当前绑定相符。 */
export async function conversationProjectOrigin(db:PoolClient,owner:string,input:{sessionId:string;messageId:string}):Promise<ConversationProjectOrigin>{
 if(!(await db.query("select to_regclass('teloa_project_conversation_memberships') as present")).rows[0]?.present)return {projectId:null,bindingVersion:0}
 const current=(await db.query('select project_id as "projectId",version as "bindingVersion" from teloa_project_conversation_memberships where owner_id=$1 and session_id=$2 for share',[owner,input.sessionId])).rows[0]
 const origin=readStoredConversationProjectOrigin(current)??{projectId:null,bindingVersion:0}
 const dispatched=(await db.query(`select distinct project_id,binding_version from teloa_project_context_uses
  where owner_id=$1 and session_id=$2 and message_id=$3 and stage='dispatched' and request_key like 'input:%'`,[owner,input.sessionId,input.messageId])).rows
 if(dispatched.some(row=>row.project_id!==origin.projectId||row.binding_version!==origin.bindingVersion))throw projectOriginChanged()
 return origin
}

export type ProjectWorkSource={projectId?:string;taskId?:string;groupId?:string|null;planId?:string;sessionId?:string}
/** 原生派生会话不得用后来出现的父指令上下文替换交办已固定的项目。 */
export async function conversationTaskProjectOrigin(db:PoolClient,owner:string,taskId:string,sessionId:string){
 const present=(await db.query("select to_regclass('teloa_conversation_work_task_parents') is not null and to_regclass('teloa_tasks') is not null as present")).rows[0]?.present
 if(!present)return undefined
 const row=(await db.query(`select parent.project_origin from teloa_tasks task
  join teloa_conversation_work_task_parents child on child.owner_id=task.owner_id and child.child_request_id=task.request_id
  join teloa_conversation_work_requests parent on parent.owner_id=child.owner_id and parent.request_id=child.request_id
  where task.owner_id=$1 and task.id=$2 and parent.session_id=$3`,[owner,taskId,sessionId])).rows[0]
 return readStoredConversationProjectOrigin(row?.project_origin)
}
/** 只沿实际项目关联和宿主会话归属找工作范围，不按同业务或历史负责人推导成员。 */
export async function projectWorkIds(db:Pick<PoolClient,'query'>,owner:string,source:ProjectWorkSource):Promise<string[]>{
 ownerKey(owner)
 const tables=['teloa_projects','teloa_tasks','teloa_plan_task_links','teloa_plan_occurrences','teloa_project_conversation_memberships','teloa_conversation_work_requests','teloa_group_work_links','teloa_project_context_uses','teloa_group_task_sources','teloa_project_work_contexts']
 const available=new Set((await db.query('select name from unnest($1::text[]) name where to_regclass(name) is not null',[tables])).rows.map(row=>row.name as string))
 // 独立任务服务的旧数据库若尚无项目表，就没有可关联的项目；有项目而缺成员表仍由读取失败阻止执行。
 if(!available.has('teloa_projects')){if(source.projectId)throw missing();return []}
 const links:{kind:string;id:string}[]=[],fixedProjects=new Set<string>(),projectIds=new Set<string>(),sessionIds=new Set<string>()
 const add=(kind:string,id:string|undefined|null)=>{if(id&&!links.some(item=>item.kind===kind&&item.id===id))links.push({kind,id})}
 add('task',source.taskId);add('group',source.groupId);add('plan',source.planId);if(source.sessionId)sessionIds.add(source.sessionId)
 if(source.projectId){projectIds.add(source.projectId);fixedProjects.add(source.projectId)}
 if(source.taskId&&available.has('teloa_project_work_contexts'))for(const row of (await db.query('select project_id from teloa_project_work_contexts where owner_id=$1 and task_id=$2',[owner,source.taskId])).rows)projectIds.add(row.project_id)
 if(source.taskId&&available.has('teloa_tasks')){
  const task=(await db.query('select request_id,definition from teloa_tasks where owner_id=$1 and id=$2',[owner,source.taskId])).rows[0]
  if(task){
   add('group',task.definition.groupId)
   if(available.has('teloa_group_task_sources'))for(const row of (await db.query('select group_id from teloa_group_task_sources where owner_id=$1 and task_id=$2',[owner,source.taskId])).rows)add('group',row.group_id)
   if(available.has('teloa_plan_task_links')&&available.has('teloa_plan_occurrences'))for(const row of (await db.query('select o.plan_id from teloa_plan_task_links l join teloa_plan_occurrences o on o.id=l.claim_id and o.owner_id=l.owner_id where l.owner_id=$1 and l.task_id=$2',[owner,source.taskId])).rows)add('plan',row.plan_id)
   if(available.has('teloa_conversation_work_requests')){
    const parent=(await db.query('select parent.session_id,parent.request_spec,parent.project_origin from teloa_conversation_work_task_parents child join teloa_conversation_work_requests parent using(owner_id,request_id) where child.owner_id=$1 and child.child_request_id=$2',[owner,task.request_id])).rows[0]
    const origin=readStoredConversationProjectOrigin(parent?.project_origin)
    if(origin?.projectId){projectIds.add(origin.projectId);fixedProjects.add(origin.projectId)}
    if(parent&&!origin){
     const fixed=available.has('teloa_project_context_uses')?(await db.query("select distinct project_id from teloa_project_context_uses where owner_id=$1 and session_id=$2 and message_id=$3 and stage='dispatched' and request_key<>'context-check' and request_key not like 'project-memory:%'",[owner,parent.session_id,parent.request_spec.messageId])).rows:[]
     if(fixed.length){for(const row of fixed)if(row.project_id)projectIds.add(row.project_id)}else sessionIds.add(parent.session_id)
    }
   }
  }
 }
 if(sessionIds.size&&available.has('teloa_project_conversation_memberships'))for(const row of (await db.query('select project_id from teloa_project_conversation_memberships where owner_id=$1 and session_id=any($2::text[]) and project_id is not null',[owner,[...sessionIds]])).rows)projectIds.add(row.project_id)
 const groups=links.filter(link=>link.kind==='group').map(link=>link.id)
 if(groups.length&&available.has('teloa_group_work_links'))for(const row of (await db.query("select link->>'id' id from teloa_group_work_links g cross join lateral jsonb_array_elements(g.links) link where g.owner_id=$1 and g.group_id=any($2::uuid[]) and link->>'kind'='project'",[owner,groups])).rows)if(projectUuid(row.id))projectIds.add(row.id)
 const args:unknown[]=[owner,[...projectIds]],where=['id=any($2::uuid[])']
 for(const link of links){args.push(JSON.stringify([link]));where.push(`definition->'links' @> $${args.length}::jsonb`)}
 const ids=(await db.query('select id from teloa_projects where owner_id=$1 and ('+where.join(' or ')+') order by id',args)).rows.map(row=>row.id as string)
 if([...fixedProjects].some(id=>!ids.includes(id)))throw missing()
 return ids
}
export async function requireProjectWorkEmployee(db:Pool|PoolClient,owner:string,roleId:string,source:ProjectWorkSource):Promise<string[]>{
 const ids=await projectWorkIds(db,owner,source)
 for(const id of ids)await requireProjectEmployee(db,owner,id,roleId)
 return ids
}
/** 固定已经用于工作的项目范围；以后取消关联卡片不能抹去原工作的来源限制。 */
export async function retainProjectWorkContext(db:PoolClient,owner:string,taskId:string,projectIds:readonly string[]){
 if(!projectIds.length)return
 await db.query('insert into teloa_project_work_contexts(owner_id,task_id,project_id) select $1,$2,id from teloa_projects where owner_id=$1 and id=any($3::uuid[]) on conflict do nothing',[owner,taskId,projectIds])
}
export async function authorizeProjectWorkEmployee(db:PoolClient,pool:Pool,owner:string,roleId:string,source:ProjectWorkSource){
 const projectIds=await projectWorkIds(db,owner,source),captured=projectIds.map(id=>{const key=epochKey(owner,id,roleId);return {key,epoch:epochs.get(pool)?.get(key)??0}})
 for(const id of projectIds)await requireProjectEmployee(db,owner,id,roleId)
 if(source.taskId)await retainProjectWorkContext(db,owner,source.taskId,projectIds)
 const assertCurrent=()=>{if(captured.some(value=>(epochs.get(pool)?.get(value.key)??0)!==value.epoch))throw new WorkError('teloa/forbidden','项目成员资格已变化，请按当前名单重新准备工作。',{reason:'project-member-required'})}
 assertCurrent();return {projectIds,assertCurrent}
}
/** 只由本人浏览器的专用入口写入；包恢复、关联卡片和模型工具不调用它。 */
export class ProjectEmployeeService{
 readonly pool:Pool;private readonly now:()=>string
 constructor(pool:Pool,now:()=>string=()=>new Date().toISOString()){this.pool=pool;this.now=now}
 private async project(db:Pool|PoolClient,owner:string,id:string,lock=false){
  const row=(await db.query('select definition from teloa_projects where owner_id=$1 and id=$2'+(lock?' for update':''),[owner,id])).rows[0]
  if(!row||!await BusinessScopeService.registered(db,owner,row.definition.scope))throw missing()
  return row.definition as {scope:string;state:string}
 }
 private async version(db:Pool|PoolClient,id:string){return Number((await db.query('select revision from teloa_project_employee_rosters where project_id=$1',[id])).rows[0]?.revision??0)}
 private async rows(db:Pool|PoolClient,owner:string,projectId:string,roleIds?:readonly string[],cursor?:string,limit=101){
  return (await db.query(`select m.*,r.definition->>'name' name,r.state role_state from teloa_project_employees m left join teloa_roles r on r.id=m.role_id and r.owner_id=$1
   where m.project_id=$2 and ($3::uuid[] is null or m.role_id=any($3)) and ($4::uuid is null or m.role_id>$4) order by m.role_id limit $5`,[owner,projectId,roleIds??null,cursor??null,limit])).rows.map(row=>readProjectEmployee({roleId:row.role_id,state:row.state,version:row.version,changedAt:new Date(row.changed_at).toISOString(),name:row.name??null,roleState:row.role_state??null}))
 }
 async list(owner:string,input:unknown){
  ownerKey(owner);const row=projectInput(input,['projectId','cursor','limit']),limit=row.limit??50
  if(!projectUuid(row.projectId)||row.cursor!==undefined&&row.cursor!==null&&!projectUuid(row.cursor)||!Number.isSafeInteger(limit)||Number(limit)<1||Number(limit)>100)throw new WorkError('teloa/invalid-input','项目成员分页参数不正确。')
  const db=await this.pool.connect()
  try{await db.query('begin isolation level repeatable read read only');await this.project(db,owner,row.projectId);const revision=await this.version(db,row.projectId),rows=await this.rows(db,owner,row.projectId,undefined,row.cursor as string|undefined,Number(limit)+1);await db.query('commit');return {projectId:row.projectId,revision,rows:rows.slice(0,Number(limit)),nextCursor:rows.length>Number(limit)?rows[Number(limit)-1]!.roleId:null}}catch(error){await db.query('rollback');throw error}finally{db.release()}
 }
 async change(owner:string,input:unknown,signal?:AbortSignal):Promise<ProjectEmployeeReceipt>{
  ownerKey(owner);const value=readProjectEmployeeMutation(input);signal?.throwIfAborted();const db=await this.pool.connect();let changedIds:string[]=[]
  try{
   await db.query('begin')
   await db.query('select pg_advisory_xact_lock(hashtextextended($1,0))',[JSON.stringify(['teloa/project-context',owner])])
   const project=await this.project(db,owner,value.projectId,true)
   const previous=(await db.query('select spec,receipt from teloa_project_employee_changes where owner_id=$1 and request_id=$2',[owner,value.requestId])).rows[0]
   if(previous){if(!isDeepStrictEqual(previous.spec,value))throw new WorkError('teloa/conflict','同一成员请求不能更换内容。');await db.query('commit');return readProjectEmployeeReceipt(previous.receipt)}
   await assertTeamHistoryChange(db,owner,[project.scope])
   if(await this.version(db,value.projectId)!==value.expectedRevision)throw new WorkError('teloa/version-conflict','项目成员名单已改变，请刷新后重试。')
   if(project.state==='archived'&&value.changes.some(item=>item.state==='active'))throw new WorkError('teloa/conflict','请先恢复项目再添加成员。')
   const now=this.now()
   for(const item of value.changes){
    if(item.state==='active'){
     const role=(await db.query('select definition,state from teloa_roles where owner_id=$1 and id=$2 for share',[owner,item.roleId])).rows[0]
     if(!role||role.state==='retired'||project.scope!=='general'&&!roleSupportsScope(role.definition.scopes,project.scope))throw new WorkError('teloa/forbidden','只能添加本业务中当前可用的员工。')
    }
    const previous=(await db.query('select state from teloa_project_employees where project_id=$1 and role_id=$2',[value.projectId,item.roleId])).rows[0]
    if(!previous&&item.state==='removed')throw new WorkError('teloa/not-found','该员工尚未加入项目。')
    if(previous?.state!==item.state){
     await db.query(`insert into teloa_project_employees(project_id,role_id,state,version,changed_at) values($1,$2,$3,1,$4) on conflict(project_id,role_id) do update set state=$3,version=teloa_project_employees.version+1,changed_at=$4`,[value.projectId,item.roleId,item.state,now]);changedIds.push(item.roleId)
    }
   }
   const revision=value.expectedRevision+1
   await db.query('insert into teloa_project_employee_rosters values($1,$2) on conflict(project_id) do update set revision=$2',[value.projectId,revision])
   const receipt={requestId:value.requestId,projectId:value.projectId,revision,changed:await this.rows(db,owner,value.projectId,value.changes.map(item=>item.roleId))}
   await db.query('insert into teloa_project_employee_changes values($1,$2,$3,$4,$5,$6,$7)',[owner,value.requestId,value.projectId,revision,JSON.stringify(value),JSON.stringify(receipt),now])
   signal?.throwIfAborted();await db.query('commit')
   if(!epochs.has(this.pool))epochs.set(this.pool,new Map())
   for(const roleId of changedIds){const key=epochKey(owner,value.projectId,roleId),map=epochs.get(this.pool)!;map.set(key,(map.get(key)??0)+1)}
   for(const listener of listeners.get(this.pool)??[])listener({owner,projectId:value.projectId,roleIds:changedIds})
   return receipt
  }catch(error){await db.query('rollback');throw error}finally{db.release()}
 }
}
