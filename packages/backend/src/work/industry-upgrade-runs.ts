import {planSelectedLoad} from './plan-industry-selection.ts'
import type {PoolClient} from 'pg'
import {WorkError,type IndustryUpdateChoices,type IndustrySkillUpgradePreview} from '@teloa/contract'
import type {IndustryLoadRecord,IndustryLoadUnloadBlocker} from './industry-loads.ts'
import {readStoredTaskRun,type TaskRun} from './task-runs.ts'
import {verifyTaskRunsSkillRefs} from './task-run-skill-refs.ts'
import {presentTables} from './industry-load-retire.ts'

const states="('prepared','submitting','accepted','active','submission_unknown')"
const corrupt=()=>new WorkError('teloa/storage-corrupt','升级所涉及的运行或员工身份不完整。')
const uuid=(value:unknown):value is string=>typeof value==='string'&&/^[a-f0-9]{8}-[a-f0-9]{4}-[1-8][a-f0-9]{3}-[89ab][a-f0-9]{3}-[a-f0-9]{12}$/i.test(value)
const has=(tables:Set<string>,...names:string[])=>names.every(name=>tables.has(name))

/** 运行准备持当前采用的共享锁。切换在持加载行锁后重查已固定此连接工具的任务。 */
export async function assertMcpReplacements(db:PoolClient,owner:string,load:IndustryLoadRecord,choices:IndustryUpdateChoices,
 localIds:readonly string[]=load.standaloneResourceId?[load.standaloneResourceId]:[]){
 const holders=load.items.filter(item=>localIds.includes(item.localId)&&item.kind==='mcp'&&(choices.resources[item.localId]??'keep')!=='keep')
  .map(item=>item.carriedFrom??item.instanceId)
 if(!holders.length)return
 const required=['teloa_task_runs','teloa_tasks','teloa_industry_mcp_instances']
 if((await presentTables(db,required)).size!==required.length)return
 const {rows}=await db.query<{id:string}>(`select r.id
  from teloa_task_runs r join teloa_tasks t on t.owner_id=r.owner_id and t.id=r.task_id
  where r.owner_id=$1 and t.definition->>'scope'=$2 and r.state in ${states}
   and r.allowed_tools ?| array(select tool->>'fullName' from teloa_industry_mcp_instances x
    cross join lateral jsonb_array_elements(x.binding->'tools') tool
    where x.owner_id=$1 and x.scope=$2 and x.item_instance_id=any($3::uuid[]) and x.state='active')
  order by r.id limit 100`,[owner,load.scope,holders])
 if(rows.length)throw new WorkError('teloa/conflict','所选连接仍有任务在使用，请等待任务结束后切换版本。',{
  reason:'market-connection-active-work',blockers:rows.map(row=>({kind:'task-run',id:row.id})),
 })
}

/** 运行准备先锁员工再读加载；升级遵守同一顺序，防止等待加载时双方互锁，也让新准备先落定再检查。 */
export async function industryUpgradeEmployeeIds(db:PoolClient,owner:string,loadId:string,tables:Set<string>,lock:boolean):Promise<string[]>{
 if(!has(tables,'teloa_roles'))return []
 const matches:string[]=[]
 if(has(tables,'teloa_industry_role_instances'))matches.push(`exists(select 1 from teloa_industry_load_items i join teloa_industry_role_instances r on r.owner_id=$1 and r.item_instance_id=coalesce(i.carried_from,i.instance_id) where i.load_id in (select id from predecessors) and i.kind='role' and r.role_id=p.id)`)
 if(has(tables,'teloa_plans','teloa_industry_plan_sources'))matches.push(`exists(select 1 from teloa_plans n join teloa_industry_plan_sources s on s.plan_id=n.id and s.owner_id=n.owner_id where n.owner_id=$1 and n.role_id=p.id and ${planSelectedLoad('n')} in (select id::text from predecessors))`)
 if(has(tables,'teloa_task_runs','teloa_task_run_skill_refs','teloa_skill_install_usages'))matches.push(`exists(select 1 from teloa_task_runs r join teloa_task_run_skill_refs f on f.run_id=r.id and f.owner_id=r.owner_id join teloa_skill_install_usages u on u.owner_id=f.owner_id and u.installation_id=f.installation_id where r.owner_id=$1 and r.role_id=p.id and u.load_id=$2 and r.state in ${states})`)
 if(!matches.length)return []
 // 连续升级时，新包可能已不再沿用某位员工；那位员工的旧任务仍须参与下一次兼容性核对。
 const rows=(await db.query(`with recursive predecessors as (
  select id,supersedes,restores from teloa_industry_loads where owner_id=$1 and id=$2
  union select l.id,l.supersedes,l.restores from teloa_industry_loads l join predecessors p on l.id in (p.supersedes,p.restores) where l.owner_id=$1
 ) select p.id from teloa_roles p where p.owner_id=$1 and (${matches.join(' or ')}) order by p.id${lock?' for update of p':''}`,[owner,loadId])).rows
 if(rows.some(row=>!uuid(row.id)))throw corrupt()
 return rows.map(row=>row.id)
}

/** 只放行能继续读取自身固定配置的运行；不能并存的实例仍走等待，不取消或重放旧工作。 */
export async function industryUpgradeRunBlockers(db:PoolClient,owner:string,load:IndustryLoadRecord,roleIds:readonly string[],tables:Set<string>,choices:IndustryUpdateChoices,skills:Pick<IndustrySkillUpgradePreview,'items'|'roleChanges'>):Promise<IndustryLoadUnloadBlocker[]>{
 if(!has(tables,'teloa_task_runs'))return []
 const matches=['r.role_id=any($2::uuid[])']
 if(has(tables,'teloa_task_run_skill_refs','teloa_skill_install_usages'))matches.push('exists(select 1 from teloa_task_run_skill_refs f join teloa_skill_install_usages u on u.owner_id=f.owner_id and u.installation_id=f.installation_id where f.run_id=r.id and f.owner_id=r.owner_id and u.load_id=$3)')
 const rows=(await db.query(`select r.* from teloa_task_runs r where r.owner_id=$1 and r.state in ${states} and (${matches.join(' or ')}) order by r.id limit 1001`,matches.length>1?[owner,roleIds,load.id]:[owner,roleIds])).rows
 if(rows.length>1000)throw new WorkError('teloa/conflict','正在使用此包的工作过多，请等待部分工作结束后再升级。')
 const names=new Set(skills.items.map(item=>item.nativeName)),changedRoles=new Set(skills.roleChanges?.map(role=>role.roleId)),sharedKinds=new Set(['mcp','plugin','data-source','execution-tool','business-configuration','object-type','business-view','business-action'])
 const replacesShared=load.items.some(item=>sharedKinds.has(item.kind)&&(choices.resources[item.localId]??'keep')!=='keep')
 const blocked:IndustryLoadUnloadBlocker[]=[],fixed:TaskRun[]=[]
 for(const row of rows){
  if(!uuid(row.id))throw corrupt()
  const block=()=>blocked.push({kind:'task-run',id:row.id})
  if(replacesShared||changedRoles.has(row.role_id)||row.state==='submission_unknown'||row.input_text==null){block();continue}
  const run=readStoredTaskRun(row)
  if(!run.roleSnapshot||!run.lineage||!run.agentPresetId||run.skills.some(skill=>names.has(skill.name)&&!skill.managed)){block();continue}
  if(run.skills.some(skill=>skill.managed)&&!has(tables,'teloa_task_run_skill_refs','teloa_skill_installations')){block();continue}
  fixed.push(run)
 }
 if(!blocked.length&&has(tables,'teloa_task_run_skill_refs','teloa_skill_installations'))await verifyTaskRunsSkillRefs(db,owner,fixed)
 return blocked.slice(0,100)
}
