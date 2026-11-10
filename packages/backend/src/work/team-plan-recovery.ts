import type {PoolClient} from 'pg'
import {readStoredPlan} from './plans.ts'
import {recordPlanRecovery} from './plan-recovery-boundary.ts'

/** 团队恢复接单只推进未领取位置；已领取、任务和运行仍沿用原身份。调用方已持有团队及配置锁。 */
export async function resumeTeamPlanBoundaries(db:PoolClient,owner:string,scope:string,now:string):Promise<void>{
 if(!(await db.query("select to_regclass('teloa_plans') present")).rows[0]?.present)return
 const rows=(await db.query("select * from teloa_plans where owner_id=$1 and scope=$2 and state='active' order by id for update",[owner,scope])).rows
 for(const row of rows){
  const plan=readStoredPlan(row)
  if(!plan.triggerRetirement)await recordPlanRecovery(db,plan,{now,reason:'team-resume'})
 }
}
