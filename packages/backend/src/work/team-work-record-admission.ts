import type {PoolClient} from 'pg'
import {WorkError} from '@teloa/contract'
import {assertTeamHistoryChange,assertTeamExistingWork} from './team-work-lifecycle.ts'

/** 预算与控制的业务归属沿真实任务／计划读取，不能由调用方提供范围。 */
export async function assertTeamWorkRecordChange(db:PoolClient,owner:string,target:{controlIds:readonly string[]}|{budgetAccountId:string},execution=false):Promise<void>{
 const rows=(await db.query(`select distinct c.kind,case when c.kind='definition' then c.id end definition_id,t.definition->>'scope' scope
  from teloa_work_controls c left join teloa_tasks t on t.owner_id=c.owner_id and t.id=c.root_task_id
  where c.owner_id=$1 and ${'controlIds'in target?'c.id=any($2::uuid[])':'c.budget_account_id=$2::uuid'}`,[owner,'controlIds'in target?target.controlIds:target.budgetAccountId])).rows
 const scopes=new Set<string>(),definitions:string[]=[]
 for(const row of rows){if(row.kind==='definition')definitions.push(row.definition_id);else if(row.kind==='round'&&typeof row.scope==='string'&&row.scope)scopes.add(row.scope);else throw new WorkError('teloa/storage-corrupt','工作记录缺少实际业务归属。')}
 if(definitions.length){
  const plans=(await db.query(`select b.definition_control_id,p.definition->>'scope' scope from teloa_work_plan_bindings b join teloa_plans p on p.owner_id=b.owner_id and p.id=b.plan_id
   where b.owner_id=$1 and b.definition_control_id=any($2::uuid[])`,[owner,definitions])).rows
  if(new Set(plans.map(p=>p.definition_control_id)).size!==definitions.length||plans.some(p=>typeof p.scope!=='string'||!p.scope))throw new WorkError('teloa/storage-corrupt','长期工作记录缺少实际业务归属。')
  for(const plan of plans)scopes.add(plan.scope)
 }
 await (execution?assertTeamExistingWork:assertTeamHistoryChange)(db,owner,[...scopes])
}
