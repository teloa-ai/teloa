import {createHash} from 'node:crypto'
import {initializeTeamWorkLifecycle} from './team-work-lifecycle.ts'
import {isDeepStrictEqual} from 'node:util'
import type {Pool,PoolClient} from 'pg'
import {WorkError,isRecord,taskDefinition} from '@teloa/contract'
import {taskRequestSpec} from './task-request-spec.ts'
import {conversationReportTask} from './conversation-report-task.ts'

const uuid=(value:unknown):value is string=>typeof value==='string'&&/^[a-f0-9]{8}-[a-f0-9]{4}-[1-5][a-f0-9]{3}-[89ab][a-f0-9]{3}-[a-f0-9]{12}$/i.test(value)
const corrupt=()=>new WorkError('teloa/storage-corrupt','交办的任务归属索引损坏，请先核对原请求。')
/** 兼容既有确定子键；迁移与运行时只有这一份算法。 */
export function workRequestChildId(requestId:string,kind:string,roleId=''):string{
 const h=createHash('sha256').update(JSON.stringify(['teloa-conversation-work/v1',requestId,kind,roleId])).digest('hex')
 return `${h.slice(0,8)}-${h.slice(8,12)}-5${h.slice(13,16)}-a${h.slice(17,20)}-${h.slice(20,32)}`
}
function childIdentity(row:Record<string,unknown>):string|null{
 const spec=row.request_spec
 if(!isRecord(spec)||!uuid(row.request_id)||spec.requestId!==row.request_id)throw corrupt()
 if(spec.kind==='report'){if(row.task_child_request_id!=null||spec.executor!==undefined)throw corrupt();return null}
 if(spec.executor==='general'){
  if(spec.kind!=='task'||spec.scope!=='general'||spec.roleId!==undefined||spec.expectedRoleVersion!==undefined||spec.reference!==undefined||spec.responsibility!==undefined||spec.allBusinesses!==undefined||spec.expectedReportTargets!==undefined||!Array.isArray(row.targets)||row.targets.length!==0)throw corrupt()
  const child=workRequestChildId(row.request_id,'task')
  if(row.task_child_request_id!=null&&row.task_child_request_id!==child)throw corrupt()
  return child
 }
 if(spec.executor!==undefined)throw corrupt()
 if(spec.kind!=='task'||!uuid(spec.roleId)||!Array.isArray(row.targets)||row.targets.length!==1)throw corrupt()
 const target=row.targets[0]
 if(!isRecord(target)||target.roleId!==spec.roleId||target.scope!==spec.scope||target.roleVersion!==spec.expectedRoleVersion||!Number.isSafeInteger(spec.expectedRoleVersion)||Number(spec.expectedRoleVersion)<1)throw corrupt()
 const child=workRequestChildId(row.request_id,'task',spec.roleId)
 if(row.task_child_request_id!=null&&row.task_child_request_id!==child)throw corrupt()
 return child
}
type ReportChild={owner_id:string;request_id:string;role_id:string;child_request_id:string}
function reportChildren(row:Record<string,unknown>):ReportChild[]{
 const spec=row.request_spec
 if(!isRecord(spec)||spec.kind!=='report')return []
 childIdentity(row)
 if(typeof row.owner_id!=='string'||!uuid(row.request_id)||spec.roleId!==undefined||spec.expectedRoleVersion!==undefined||spec.reference!==undefined||typeof spec.title!=='string'||typeof spec.goal!=='string'||spec.sourceText!==undefined&&typeof spec.sourceText!=='string'||!Array.isArray(row.targets)||row.targets.length>1000)throw corrupt()
 const seen=new Set<string>()
 return row.targets.map(target=>{
  if(!isRecord(target)||!uuid(target.roleId)||target.roleId!==target.roleId.toLowerCase()||seen.has(target.roleId)||!Number.isSafeInteger(target.roleVersion)||Number(target.roleVersion)<1||typeof target.name!=='string'||!target.name.trim()||target.name.length>120||typeof target.scope!=='string'||!/^[-a-zA-Z0-9_]{1,128}$/.test(target.scope)||![null,'paused','retired'].includes(target.unavailable as null))throw corrupt()
  seen.add(target.roleId)
  return {owner_id:row.owner_id as string,request_id:row.request_id as string,role_id:target.roleId,child_request_id:workRequestChildId(row.request_id as string,'task',target.roleId)}
 })
}
/** null 只表示本人通用执行；汇报按确定子键找到原确认名单中的唯一员工。 */
export function conversationTaskChildRole(row:Record<string,unknown>,child:string):string|null{
 const single=childIdentity(row)
 if(single){if(single!==child||row.task_child_request_id!==child)throw corrupt();return (row.request_spec as Record<string,unknown>).executor==='general'?null:(row.request_spec as {roleId:string}).roleId}
 const target=reportChildren(row).find(target=>target.child_request_id===child)
 if(!target)throw corrupt()
 return target.role_id
}
/** 父请求和全部子归属在同一事务提交；不能先公开可被普通 Task 抢占的子键。 */
export async function insertConversationReportChildren(db:PoolClient,row:Record<string,unknown>):Promise<void>{
 const children=reportChildren(row)
 if(!children.length)return
 await db.query(`insert into teloa_conversation_report_tasks(owner_id,request_id,role_id,child_request_id)
  select owner_id,request_id,role_id,child_request_id from jsonb_to_recordset($1::jsonb) as c(owner_id text,request_id uuid,role_id uuid,child_request_id uuid)`,[JSON.stringify(children)])
}
/** Tasks 可独立初始化；共享请求表不依赖会话/角色/原生服务，也不另建执行状态。 */
export async function initializeConversationWorkRequests(pool:Pool):Promise<void>{
 await initializeTeamWorkLifecycle(pool)
 const db=await pool.connect()
 try{
  await db.query('begin')
  await db.query('select pg_advisory_xact_lock(hashtextextended($1,0))',['teloa/conversation-work-request-schema/v1'])
  const ready=(await db.query(`select
   exists(select 1 from pg_attribute where attrelid=to_regclass('teloa_conversation_work_requests') and attname='task_child_request_id' and atttypid='uuid'::regtype and not attisdropped)
   and exists(select 1 from pg_constraint where conrelid=to_regclass('teloa_conversation_work_requests') and conname='teloa_conversation_work_task_child_required' and contype='c' and convalidated)
   and exists(select 1 from pg_index where indexrelid=to_regclass('teloa_conversation_work_task_child') and indrelid=to_regclass('teloa_conversation_work_requests') and indisunique and indisvalid and indisready and indnkeyatts=2 and pg_get_indexdef(indexrelid,1,true)='owner_id' and pg_get_indexdef(indexrelid,2,true)='task_child_request_id')
   and to_regclass('teloa_conversation_work_session') is not null as ready`)).rows[0]?.ready===true
  const reportsReady=(await db.query("select to_regclass('teloa_conversation_report_tasks') is not null as ready")).rows[0]?.ready===true
  if(!ready){
  await db.query(`create table if not exists teloa_conversation_work_requests(
   owner_id text not null,request_id uuid not null,session_id text not null,request_spec jsonb not null,
   targets jsonb not null,failures jsonb not null default '{}'::jsonb,stopped_at timestamptz,created_at timestamptz not null,notified_at timestamptz,
   task_child_request_id uuid,primary key(owner_id,request_id)
  );alter table teloa_conversation_work_requests add column if not exists task_child_request_id uuid;`)
  // 迁移原子完成才开放流量；同事务表锁禁止 reserve 插入未核对的新行。分批只限制内存，不提前提交。
  }
  const projectOriginReady=(await db.query("select exists(select 1 from pg_attribute where attrelid='teloa_conversation_work_requests'::regclass and attname='project_origin' and not attisdropped) as ready")).rows[0]?.ready===true
  if(!projectOriginReady)await db.query('alter table teloa_conversation_work_requests add column project_origin jsonb')
  if(!ready||!reportsReady)await db.query('lock table teloa_conversation_work_requests in access exclusive mode')
  if(!reportsReady)await db.query(`create table teloa_conversation_report_tasks(
   owner_id text not null,request_id uuid not null,role_id uuid not null,child_request_id uuid not null,
   primary key(owner_id,child_request_id),unique(owner_id,request_id,role_id),
   foreign key(owner_id,request_id) references teloa_conversation_work_requests(owner_id,request_id)
  )`)
  const hasTasks=(await db.query("select to_regclass('teloa_tasks') is not null as present")).rows[0]?.present===true
  // 稳定结构仍逐行核同源子键，但只持普通读锁，不阻塞运行中的请求写事务。
  let after:{owner:string;id:string}|undefined
  for(;;){
   const rows=(await db.query('select owner_id,request_id,request_spec,targets,task_child_request_id from teloa_conversation_work_requests where ($1::text is null or (owner_id,request_id)>($1,$2::uuid)) order by owner_id,request_id limit 256',[after?.owner??null,after?.id??null])).rows
   for(const row of rows){const child=childIdentity(row);if(child&&row.task_child_request_id===null){if(ready)throw corrupt();await db.query('update teloa_conversation_work_requests set task_child_request_id=$3 where owner_id=$1 and request_id=$2',[row.owner_id,row.request_id,child])}}
   const expected=rows.flatMap(reportChildren)
   if(!reportsReady){
    // 历史汇报可能已有 Task；只迁移精确匹配旧确定请求的回执，不按员工名字或当前任务内容猜来源。
    if(hasTasks&&expected.length){
     const key=(owner:string,id:string)=>JSON.stringify([owner,id]),parents=new Map(rows.map(row=>[key(row.owner_id,row.request_id),row]))
     // 原指令可能很长；只为实际存在的历史 Task 构造指纹，每批最多128份，不复制全部成员的长正文。
     for(let start=0;start<expected.length;start+=128){
      const batch=expected.slice(start,start+128),children=new Map(batch.map(child=>[key(child.owner_id,child.child_request_id),child]))
      const tasks=(await db.query(`select task.owner_id,task.request_id,task.request_spec from jsonb_to_recordset($1::jsonb) as c(owner_id text,child_request_id uuid)
       join teloa_tasks task on task.owner_id=c.owner_id and task.request_id=c.child_request_id`,[JSON.stringify(batch)])).rows
      for(const saved of tasks){
       const child=children.get(key(saved.owner_id,saved.request_id))!,parent=parents.get(key(child.owner_id,child.request_id))!
       const target=(parent.targets as Parameters<typeof conversationReportTask>[1][]).find(target=>target.roleId===child.role_id)!
       try{const task=conversationReportTask(parent.request_spec,target);if(!isDeepStrictEqual(taskRequestSpec(taskDefinition(task.fields),task.assignee),saved.request_spec))throw corrupt()}catch{throw corrupt()}
      }
     }
    }
    if(expected.length)await db.query(`insert into teloa_conversation_report_tasks(owner_id,request_id,role_id,child_request_id)
     select owner_id,request_id,role_id,child_request_id from jsonb_to_recordset($1::jsonb) as c(owner_id text,request_id uuid,role_id uuid,child_request_id uuid)`,[JSON.stringify(expected)])
   }else if(rows.length){
    const stored=(await db.query(`select child.* from jsonb_to_recordset($1::jsonb) as p(owner_id text,request_id uuid)
     join teloa_conversation_report_tasks child on child.owner_id=p.owner_id and child.request_id=p.request_id`,[JSON.stringify(rows.map(row=>({owner_id:row.owner_id,request_id:row.request_id})))])).rows
    const key=(row:Record<string,unknown>)=>JSON.stringify([row.owner_id,row.request_id,row.role_id,row.child_request_id])
    if(!isDeepStrictEqual(stored.map(key).sort(),expected.map(key).sort()))throw corrupt()
   }
   if(rows.length<256)break
   const last=rows.at(-1)!;after={owner:last.owner_id,id:last.request_id}
  }
  if(!ready){
  await db.query(`do $$ begin
   if not exists(select 1 from pg_constraint where conrelid='teloa_conversation_work_requests'::regclass and conname='teloa_conversation_work_task_child_required') then
    alter table teloa_conversation_work_requests add constraint teloa_conversation_work_task_child_required check (
     (request_spec->>'kind'='task' and task_child_request_id is not null) or (request_spec->>'kind'='report' and task_child_request_id is null)
    );
   end if;
  end $$`)
  await db.query('create unique index if not exists teloa_conversation_work_task_child on teloa_conversation_work_requests(owner_id,task_child_request_id) where task_child_request_id is not null')
  await db.query('create index if not exists teloa_conversation_work_session on teloa_conversation_work_requests(owner_id,session_id,created_at)')
  }
  // 两个分支均用 (owner,child) 索引；运行时不扫描所有请求的 JSON 名单。
  if(!(await db.query("select to_regclass('teloa_conversation_work_task_parents') is not null as present")).rows[0]?.present)await db.query(`create view teloa_conversation_work_task_parents as
   select owner_id,request_id,task_child_request_id as child_request_id from teloa_conversation_work_requests where task_child_request_id is not null
   union all select owner_id,request_id,child_request_id from teloa_conversation_report_tasks`)
  await db.query('commit')
 }catch(error){await db.query('rollback');if(isRecord(error)&&error.code==='23505')throw corrupt();throw error}finally{db.release()}
}
/** 在父索引可见之前，以确定子身份串行 reserve 和所有 Task 创建；必须先于父 request X。 */
export async function lockConversationTaskChild(db:PoolClient,owner:string,childRequestId:string):Promise<void>{
 // PostgreSQL uuid 比较不区分大小写；锁键必须与持久身份采用同一规范值。
 childRequestId=childRequestId.toLowerCase()
 await db.query('select pg_advisory_xact_lock(hashtextextended($1,0))',[JSON.stringify(['teloa/conversation-task-child',owner,childRequestId])])
}
/** 新父请求不能收养先前独立创建的 Task；已有父回执由调用者先返回。 */
export async function assertConversationTaskChildUnoccupied(db:PoolClient,owner:string,childRequestId:string|string[]):Promise<void>{
 // 会话服务可独立初始化；Task 表不存在时不可能已有占用。之后的 Task 创建仍须取得同一子锁。
 if(!(await db.query("select to_regclass('teloa_tasks') as relation")).rows[0]?.relation)return
 if((await db.query('select 1 from teloa_tasks where owner_id=$1 and request_id=any($2::uuid[]) limit 1',[owner,Array.isArray(childRequestId)?childRequestId:[childRequestId]])).rowCount)throw new WorkError('teloa/conflict','该任务请求已被独立任务使用，不能绑定为新的交办。')
}
export type ConversationTaskIdentity={sessionId:string;requestId:string}&({roleId:string;executor?:never}|{executor:'general';roleId?:never})
export type ConversationTaskParent={stopped:boolean;row:Record<string,unknown>}
/** 必须在调用者同一事务、task-create/业务快照/角色行锁之前执行。无父请求的旧普通任务不改变行为。 */
export async function lockConversationTaskParent(db:PoolClient,owner:string,childRequestId:string,identity?:ConversationTaskIdentity):Promise<ConversationTaskParent|null>{
 childRequestId=childRequestId.toLowerCase()
 await lockConversationTaskChild(db,owner,childRequestId)
 const hints=(await db.query('select parent.request_id from teloa_conversation_work_task_parents child join teloa_conversation_work_requests parent using(owner_id,request_id) where child.owner_id=$1 and child.child_request_id=$2',[owner,childRequestId])).rows
 if(hints.length>1)throw corrupt()
 const hint=hints[0]
 if(!hint){if(identity)throw new WorkError('teloa/conflict','原交办任务身份不存在。');return null}
 if(!uuid(hint.request_id))throw corrupt()
 await db.query('select pg_advisory_xact_lock(hashtextextended($1,0))',[JSON.stringify(['teloa/conversation-work',owner,'request:'+hint.request_id])])
 const row=(await db.query('select * from teloa_conversation_work_requests where owner_id=$1 and request_id=$2',[owner,hint.request_id])).rows[0]
 if(!row||row.stopped_at!==null&&(!(row.stopped_at instanceof Date)||!Number.isFinite(row.stopped_at.getTime())))throw corrupt()
 const roleId=conversationTaskChildRole(row,childRequestId)
 if(!identity)throw new WorkError('teloa/conflict','该任务请求属于会话交办，请从原交办核对或恢复。')
 if(row.owner_id!==owner||row.request_id!==identity.requestId||row.session_id!==identity.sessionId||row.request_spec.executor!==identity.executor||roleId!==(identity.roleId??null)||workRequestChildId(identity.requestId,'task',identity.roleId)!==childRequestId)throw new WorkError('teloa/forbidden','原交办的本人、会话或执行身份不一致。')
 return {stopped:row.stopped_at!==null,row}
}
/** 已成功的原回执可以返回；只有会产生新 Task 的分支在这里拒绝。 */
export function assertConversationTaskOpen(parent:ConversationTaskParent|null):void{
 if(parent?.stopped)throw new WorkError('teloa/conflict','原交办已停止，不能再创建任务；请核对原请求。')
}
