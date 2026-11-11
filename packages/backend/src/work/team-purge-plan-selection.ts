import type {PoolClient} from 'pg'
import type {TeamPurgeManifestBody} from './team-purge-manifests.ts'
import type {TeamPurgePlanSelection} from './team-purge-plan-adapters.ts'

/** 计划范围不可变；历史领取与实际任务一起核对，不按当前员工范围推断归属。 */
export async function selectTeamPurgePlans(db:PoolClient,owner:string,scope:string,check:()=>void,lock=false):Promise<TeamPurgePlanSelection&{blockedBy:TeamPurgeManifestBody['database']['blockedBy']}>{
 const empty=(blockedBy:TeamPurgeManifestBody['database']['blockedBy'])=>({planIds:[],claimIds:[],batchIds:[],boundaryIds:[],taskIds:[],blockedBy})
 const plans=(await db.query(`select p.id,coalesce(p.scope=$2 and p.definition->>'scope'=$2 and p.request_spec->'fields'->>'scope'=$2 and p.owner_grant is null,false) valid
  from teloa_plans p where p.owner_id=$1 and (p.scope=$2 or p.definition->>'scope'=$2 or p.request_spec->'fields'->>'scope'=$2) order by p.id limit 10001${lock?' for update of p nowait':''}`,[owner,scope])).rows
 check();if(plans.length>10000)return empty(['limit']);if(plans.some(p=>!p.valid))return empty(['unknown-reference']);if(!plans.length)return empty([])
 const planIds=plans.map(p=>p.id as string),claims=(await db.query(`select o.id,l.task_id,t.state task_state,coalesce(o.owner_id=$1 and o.snapshot->'fields'->>'scope'=$3 and
  ((l.claim_id is null and t.id is null) or (l.owner_id=o.owner_id and l.task_request_id=o.task_request_id and l.task_id=t.id and t.owner_id=o.owner_id and t.definition->>'scope'=$3 and t.request_spec->'fields'->>'scope'=$3)),false) valid
  from teloa_plan_occurrences o left join teloa_plan_task_links l on l.claim_id=o.id left join teloa_tasks t on t.request_id=o.task_request_id and t.owner_id=o.owner_id
  where o.plan_id=any($2::uuid[]) order by o.id limit 10001${lock?' for update of o nowait':''}`,[owner,planIds,scope])).rows
 check();if(claims.length>10000)return empty(['limit']);if(claims.some(c=>!c.valid))return empty(['unknown-reference'])
 const bounds=(await db.query(`select 'batch' kind,id,owner_id from teloa_plan_catchup_batches where plan_id=any($1::uuid[]) union all select 'boundary',id,owner_id from teloa_plan_recovery_boundaries where plan_id=any($1::uuid[]) limit 10001`,[planIds])).rows
 check();if(bounds.length>10000)return empty(['limit']);if(bounds.some(b=>b.owner_id!==owner))return empty(['unknown-reference'])
 return {planIds,claimIds:claims.map(c=>c.id),batchIds:bounds.filter(b=>b.kind==='batch').map(b=>b.id).sort(),boundaryIds:bounds.filter(b=>b.kind==='boundary').map(b=>b.id).sort(),taskIds:[...new Set(claims.flatMap(c=>c.task_id?[c.task_id as string]:[]))].sort(),blockedBy:claims.some(c=>c.task_id&&!['completed','cancelled'].includes(c.task_state))?['active-writer']:[]}
}
