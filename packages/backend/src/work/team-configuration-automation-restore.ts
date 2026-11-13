import {PlanIndustrySelectionVerifier,planIndustrySource,storedPlanIndustrySelection} from './plan-industry-selection.ts'
import {isDeepStrictEqual as same} from 'node:util'
import type {PoolClient} from 'pg'
import {WorkError,automationRestorationDifferences,materializeTeamPackageRestoration,type TeamPackageRestoration,readTeamConfigurationRestoreAutomations,type TeamConfigurationPlan,type TeamConfigurationComparison,type TeamConfigurationRestoreBlocker,type TeamConfigurationRestoreAutomations} from '@teloa/contract'
import {readStoredPlan} from './plans.ts'
import {teamConfigurationHash as hash} from './team-configuration-composition.ts'
import {assertTeamConfigurationChangeScopes,type TeamConfigurationActor,type TeamConfigurationChangeSet} from './team-configuration-revisions.ts'
import {storedPlanConfigurationRestoration} from './plan-configuration-restoration.ts'
import {storedPlanTriggerRetirement} from './plan-trigger-retirement.ts'

export type PreparedTeamAutomationRestoration={preview:TeamConfigurationRestoreAutomations;blockers:TeamConfigurationRestoreBlocker[]}
const corrupt=()=>new WorkError('teloa/storage-corrupt','自动化恢复来源与原计划不一致。')
/** 采用配置和启用运行分离；保存意图只停新触发，不改变原任务、控制世代和预算。 */
export class TeamAutomationConfigurationRestore{
 private readonly proofs=new WeakMap<PreparedTeamAutomationRestoration,{db:PoolClient;tx:string;owner:string;scope:string;digest:string;writable:boolean;rows:Record<string,unknown>[];targets:Map<string,TeamConfigurationPlan>;targetVersion:number;targetHash:string}>()
 async prepareInTransaction(db:PoolClient,actor:TeamConfigurationActor,c:TeamConfigurationComparison,lock=false,outer?:TeamConfigurationChangeSet,layout?:TeamPackageRestoration):Promise<PreparedTeamAutomationRestoration>{
  if(c.ownerId!==actor.ownerId||!actor.scopeIds.includes(c.scope))throw new WorkError('teloa/forbidden','只能恢复当前业务的自动化配置。')
  if(lock){if(!outer)throw new WorkError('teloa/forbidden','自动化恢复必须加入团队配置事务。');await assertTeamConfigurationChangeScopes(db,actor.ownerId,[c.scope],outer)}
  const desired=layout?materializeTeamPackageRestoration(c.current,c.target.snapshot,layout):c.target.snapshot,verifier=new PlanIndustrySelectionVerifier(db,actor.ownerId),differences=automationRestorationDifferences(c,layout),ids=differences.map(d=>d.key.slice('automation-definitions:'.length)).sort()
  const rows=(await db.query('select * from teloa_plans where owner_id=$1 and id=any($2::uuid[]) order by id'+(lock?' for update':''),[actor.ownerId,ids])).rows
  const byId=new Map(rows.map(r=>[r.id,r])),sources=new Map((await db.query('select * from teloa_industry_plan_sources where owner_id=$1 and plan_id=any($2::uuid[])',[actor.ownerId,ids])).rows.map(r=>[r.plan_id,r]))
  const targets=new Map('plans'in desired?desired.plans.map(p=>[p.planId,p]):[]),historical=new Map('plans'in c.target.snapshot?c.target.snapshot.plans.map(p=>[p.planId,p]):[]),blockers:TeamConfigurationRestoreBlocker[]=[],plans:TeamConfigurationRestoreAutomations['plans']=[]
  const departing=new Set(c.differences.filter(d=>d.layer==='employee-definitions'&&d.action==='remove').map(d=>d.key.slice('employee-definitions:'.length)))
  for(const d of differences){
   const id=d.key.slice('automation-definitions:'.length),raw=byId.get(id),target=targets.get(id)
   if(!raw){blockers.push({layer:d.layer,key:d.key,code:'automation-unavailable'});continue}
   const plan=readStoredPlan(raw)
   if(plan.ownerId!==actor.ownerId||plan.scope!==c.scope||plan.roleId===null)throw corrupt()
   if(target&&(target.fields.roleId!==plan.roleId||target.fields.scope!==plan.scope||!same(target.source,plan.source)))throw corrupt()
   const source=sources.get(id)
   if(target){const fixed=historical.get(id)!.packageSource;if(source&&fixed)await verifier.verify(planIndustrySource(raw!,source),source.snapshot_digest,fixed);else if(source||fixed)throw corrupt()}
   if(plan.source.kind==='system-digest'&&!target&&!departing.has(plan.roleId)){blockers.push({layer:d.layer,key:d.key,code:'automation-unavailable'});continue}
   plans.push({planId:id,version:plan.version,configVersion:plan.configVersion,state:plan.state,action:target?'restore':'detach'})
  }
  const preview=readTeamConfigurationRestoreAutomations({plans,stateHash:hash({rows,target:c.target.hash,layout:layout??null})},c,layout),value={preview,blockers}
  this.proofs.set(value,{db,tx:String((await db.query('select txid_current()::text id')).rows[0].id),owner:actor.ownerId,scope:c.scope,digest:hash(value),writable:lock&&!!outer,rows,targets,targetVersion:c.target.version,targetHash:c.target.hash});return value
 }
 async applyInTransaction(db:PoolClient,owner:string,value:PreparedTeamAutomationRestoration,requestId:string,now:string):Promise<void>{
  const proof=this.proofs.get(value)
  if(!proof||!proof.writable||proof.db!==db||proof.owner!==owner||proof.digest!==hash(value)||String((await db.query('select txid_current()::text id')).rows[0].id)!==proof.tx||value.blockers.length)throw new WorkError('teloa/forbidden','只能提交本次事务中完整核验的自动化恢复计划。')
  const rows=(await db.query('select * from teloa_plans where owner_id=$1 and id=any($2::uuid[]) order by id for update',[owner,proof.rows.map(r=>r.id)])).rows
  if(hash(rows)!==hash(proof.rows))throw new WorkError('teloa/version-conflict','计划已变化，请重新核对恢复配置。')
  const revision=Number((await db.query('select coalesce(max(version),0)+1 version from teloa_team_configuration_revisions where owner_id=$1 and scope=$2',[owner,proof.scope])).rows[0].version)
  const rowsById=new Map(rows.map(row=>[row.id,row]))
  for(const effect of value.preview.plans){
   const retirement={reason:'configuration-restore' as const,requestId,at:now,planVersion:effect.version,configVersion:effect.configVersion,configurationVersion:proof.targetVersion,configurationHash:proof.targetHash},configuration=proof.targets.get(effect.planId)??null
   await db.query('update teloa_plans set trigger_retirement=$3,configuration_restoration=$4,industry_selection=coalesce($5::jsonb,industry_selection) where owner_id=$1 and id=$2',[owner,effect.planId,JSON.stringify(storedPlanTriggerRetirement(owner,effect.planId,retirement)),JSON.stringify(storedPlanConfigurationRestoration(owner,effect.planId,{revision,retirement,configuration})),configuration?.packageSource?JSON.stringify(storedPlanIndustrySelection(rowsById.get(effect.planId)!,configuration.packageSource)):null])
  }
  this.proofs.delete(value)
 }
}
