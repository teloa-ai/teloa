import type {PoolClient} from 'pg'
import {industryUnloadGroupBlockers} from './industry-unload-group-blockers.ts'
import {WorkError} from '@teloa/contract'
import {planSelectedLoad} from './plan-industry-selection.ts'
import type {IndustryLoadUnloadBlocker} from './industry-loads.ts'

/** 与客户端的阻塞列表上限一致；截断不会放行卸载。 */
const limit=100
const running="('prepared','submitting','accepted','active')"
const has=(tables:Set<string>,...names:string[])=>names.every(name=>tables.has(name))

/**
 * 调用方已锁定加载。团队业务内的普通任务同样可能依赖应用或资料，不能只查 Skill 引用。
 * 在途运行独立于任务状态检查；同一任务有在途运行时只列运行，避免重复计数。
 * 此处只读取阻塞事实，不停止任务、变更授权或推进任何运行。
 */
export async function industryUnloadBlockers(db:PoolClient,owner:string,loadId:string,tables:Set<string>):Promise<IndustryLoadUnloadBlocker[]>{
 const found:IndustryLoadUnloadBlocker[]=[]
 const append=(kind:IndustryLoadUnloadBlocker['kind'],rows:Record<string,unknown>[])=>{
  for(const row of rows){
   if(typeof row.id!=='string'||!/^[a-f0-9]{8}-[a-f0-9]{4}-[1-8][a-f0-9]{3}-[89ab][a-f0-9]{3}-[a-f0-9]{12}$/i.test(row.id))throw new WorkError('teloa/storage-corrupt','卸载关联的工作身份损坏。')
   found.push({kind,id:row.id})
  }
 }
 if(has(tables,'teloa_plan_occurrences','teloa_plans','teloa_tasks')){
  const sources=has(tables,'teloa_industry_plan_sources')
  append('plan-occurrence',(await db.query(`select o.id from teloa_plan_occurrences o
   join teloa_plans p on p.id=o.plan_id and p.owner_id=o.owner_id
   join teloa_industry_loads l on l.owner_id=p.owner_id and l.id=$2
   ${sources?'left join teloa_industry_plan_sources s on s.plan_id=p.id and s.owner_id=p.owner_id':''}
   left join teloa_tasks t on t.owner_id=o.owner_id and t.request_id=o.task_request_id
   where o.owner_id=$1 and (p.scope=l.scope ${sources?'or '+planSelectedLoad()+'=$2::text':''}) and (
    (t.id is not null and t.state not in ('completed','cancelled')) or
    (t.id is null and p.state='active' and o.plan_version=p.version and o.config_version=p.config_version)
   ) order by o.id limit ${limit}`,[owner,loadId])).rows)
 }
 if(has(tables,'teloa_task_runs')){
  const matches:string[]=[]
  if(has(tables,'teloa_tasks'))matches.push(`exists(select 1 from teloa_tasks t join teloa_industry_loads l on l.owner_id=t.owner_id and l.id=$2 where t.owner_id=r.owner_id and t.id=r.task_id and t.definition->>'scope'=l.scope)`)
  if(has(tables,'teloa_task_run_skill_refs','teloa_skill_install_usages'))matches.push(`exists(select 1 from teloa_task_run_skill_refs f join teloa_skill_install_usages u on u.owner_id=f.owner_id and u.installation_id=f.installation_id where f.owner_id=r.owner_id and f.run_id=r.id and u.load_id=$2)`)
  if(matches.length)append('task-run',(await db.query(`select r.id from teloa_task_runs r where r.owner_id=$1 and r.state in ${running} and (${matches.join(' or ')}) order by r.id limit ${limit}`,[owner,loadId])).rows)
 }
 if(has(tables,'teloa_security_actions','teloa_security_action_executions')){
  append('security-execution',(await db.query(`select e.operation_id id from teloa_security_action_executions e
   join teloa_security_actions a on a.owner_id=e.owner_id and a.id=e.action_id
   join teloa_industry_loads l on l.owner_id=a.owner_id and l.id=$2 and l.scope=a.scope_id
   where e.owner_id=$1 and e.state in ('dispatching','accepted','effect_unknown') order by e.operation_id limit ${limit}`,[owner,loadId])).rows)
 }
 if(has(tables,'teloa_tasks')){
  const withoutRun=has(tables,'teloa_task_runs')?`and not exists(select 1 from teloa_task_runs r where r.owner_id=t.owner_id and r.task_id=t.id and r.state in ${running})`:''
  append('task',(await db.query(`select t.id from teloa_tasks t join teloa_industry_loads l on l.owner_id=t.owner_id and l.id=$2
   where t.owner_id=$1 and t.definition->>'scope'=l.scope and t.state not in ('completed','cancelled') ${withoutRun}
   order by t.id limit ${limit}`,[owner,loadId])).rows)
 }
 if(has(tables,'teloa_tasks','teloa_conversation_work_requests')){
  const reports=has(tables,'teloa_conversation_report_tasks')?`or (w.request_spec->>'kind'='report' and exists(
   select 1 from teloa_conversation_report_tasks c join lateral jsonb_array_elements(w.targets) target on target->>'roleId'=c.role_id::text
   where c.owner_id=w.owner_id and c.request_id=w.request_id and target->>'scope'=l.scope
    and not exists(select 1 from teloa_tasks t where t.owner_id=c.owner_id and t.request_id=c.child_request_id)
  ))`:''
  append('conversation-work',(await db.query(`select w.request_id id from teloa_conversation_work_requests w
   join teloa_industry_loads l on l.owner_id=w.owner_id and l.id=$2
   where w.owner_id=$1 and w.stopped_at is null and (
    (w.request_spec->>'kind'='task' and w.request_spec->>'scope'=l.scope
     and not exists(select 1 from teloa_tasks t where t.owner_id=w.owner_id and t.request_id=w.task_child_request_id)) ${reports}
   ) order by w.request_id limit ${limit}`,[owner,loadId])).rows)
 }
 if(has(tables,'teloa_team_native_work')){
  append('native-input',(await db.query(`select w.id from teloa_team_native_work w
   join teloa_industry_loads l on l.owner_id=w.owner_id and l.id=$2
   where w.owner_id=$1 and w.state in ('reserved','accepted') and l.scope=any(w.scopes)
   order by w.id limit ${limit}`,[owner,loadId])).rows)
 }
 if(has(tables,'teloa_team_data_work')){
  append('data-sync',(await db.query(`select w.id from teloa_team_data_work w
   join teloa_industry_loads l on l.owner_id=w.owner_id and l.id=$2 and l.scope=w.scope
   where w.owner_id=$1 and w.finished_at is null order by w.id limit ${limit}`,[owner,loadId])).rows)
 }
 if(has(tables,'teloa_artifact_publication_jobs','teloa_artifact_publication_rule_versions')){
  append('artifact-publication',(await db.query(`select j.id from teloa_artifact_publication_jobs j
   join teloa_artifact_publication_rule_versions v on v.owner_id=j.owner_id and v.rule_id=j.rule_id and v.version=j.rule_version
   join teloa_industry_loads l on l.owner_id=j.owner_id and l.id=$2
    and (l.scope=v.snapshot#>>'{source,scope}' or l.scope=v.snapshot#>>'{target,scope}')
   where j.owner_id=$1 and j.state='pending' order by j.id limit ${limit}`,[owner,loadId])).rows)
 }
 if(found.length<limit)for(const blocker of await industryUnloadGroupBlockers(db,owner,loadId,tables))append(blocker.kind,[{id:blocker.id}])
 return found.slice(0,limit)
}
