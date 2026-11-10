import type {PoolClient} from 'pg'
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
 if(has(tables,'teloa_plan_occurrences','teloa_plans','teloa_industry_plan_sources','teloa_tasks')){
  append('plan-occurrence',(await db.query(`select o.id from teloa_plan_occurrences o
   join teloa_plans p on p.id=o.plan_id and p.owner_id=o.owner_id
   join teloa_industry_plan_sources s on s.plan_id=p.id and s.owner_id=p.owner_id
   left join teloa_tasks t on t.owner_id=o.owner_id and t.request_id=o.task_request_id
   where o.owner_id=$1 and ${planSelectedLoad()}=$2 and (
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
 if(has(tables,'teloa_tasks')){
  const withoutRun=has(tables,'teloa_task_runs')?`and not exists(select 1 from teloa_task_runs r where r.owner_id=t.owner_id and r.task_id=t.id and r.state in ${running})`:''
  append('task',(await db.query(`select t.id from teloa_tasks t join teloa_industry_loads l on l.owner_id=t.owner_id and l.id=$2
   where t.owner_id=$1 and t.definition->>'scope'=l.scope and t.state not in ('completed','cancelled') ${withoutRun}
   order by t.id limit ${limit}`,[owner,loadId])).rows)
 }
 return found.slice(0,limit)
}
