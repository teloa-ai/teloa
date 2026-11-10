import {isDeepStrictEqual} from 'node:util'
import type {Pool,PoolClient} from 'pg'
import {WorkError,applicationFields,applicationOperationGrants,readSkillProgramExecutionPermit,skillProgramUseGrants,type SkillProgramExecutionPermit,type TaskToolArgumentRule} from '@teloa/contract'
import {readSkillProgramViewInTransaction,skillProgramPermitFromView} from '../market/skill-program-permissions.ts'
import {skillProgramRecordHash} from '../market/skill-program-definitions.ts'
import type {RunSkill} from './task-run-skills.ts'

export type SkillProgramRun={id:string;taskId:string;roleId:string|null;sessionId:string;state:string;skills:readonly RunSkill[];argumentRules?:TaskToolArgumentRule[]}
const corrupt=()=>new WorkError('teloa/storage-corrupt','运行固定的技能程序许可损坏或缺失。')
const unavailable=()=>new WorkError('teloa/dependency-unavailable','技能脚本的固定安装、入口或程序许可尚未就绪。',{reason:'skill-program-permission-required'})
export async function initializeSkillProgramRuns(pool:Pool):Promise<void>{await pool.query(`
 create table if not exists teloa_skill_program_run_permits(
  owner_id text not null,run_id uuid not null references teloa_task_runs(id),value jsonb not null check(jsonb_typeof(value)='object'),record_hash text not null check(record_hash ~ '^[a-f0-9]{64}$'),primary key(owner_id,run_id)
 );
 drop trigger if exists teloa_skill_program_run_immutable on teloa_skill_program_run_permits;
 create trigger teloa_skill_program_run_immutable before update on teloa_skill_program_run_permits for each row execute function teloa_skill_program_immutable()
`)}
function uses(run:SkillProgramRun){
 if(run.state==='configuration_failed')return []
 const values=skillProgramUseGrants(run.argumentRules).sort((a,b)=>a.installationId.localeCompare(b.installationId)||a.script.localeCompare(b.script))
 for(const value of values){
  const skill=run.skills.find(skill=>skill.name===value.skill)
  if(!run.roleId||!skill?.managed||skill.provider!=='teloa-market'||skill.managed.installationId!==value.installationId||skill.managed.bundleHash!==value.bundleHash)throw unavailable()
 }
 return values
}
function value(run:SkillProgramRun,permits:SkillProgramExecutionPermit[]){return {format:'teloa.skill-program-run/v1',taskId:run.taskId,roleId:run.roleId,sessionId:run.sessionId,uses:uses(run),permits}}
/** 读取历史只核对不可变快照；当前撤权在准入／实际调用时检查，不破坏历史可读性。 */
export async function readSkillProgramRunPermits(db:PoolClient,owner:string,run:SkillProgramRun):Promise<SkillProgramExecutionPermit[]>{
 const grants=uses(run);if(!grants.length)return []
 const row=(await db.query('select * from teloa_skill_program_run_permits where owner_id=$1 and run_id=$2',[owner,run.id])).rows[0]
 try{
  if(!row||row.owner_id!==owner||row.run_id!==run.id)throw Error()
  const data=applicationFields(row.value,['format','taskId','roleId','sessionId','uses','permits'])
  if(!Array.isArray(data.permits))throw Error()
  const permits=data.permits.map(readSkillProgramExecutionPermit),expected=value(run,permits),ids=[...new Set(grants.map(grant=>grant.installationId))]
  if(!isDeepStrictEqual(expected,row.value)||permits.length!==ids.length||permits.some((permit,index)=>permit.source.installationId!==ids[index]||!grants.some(grant=>grant.skill===permit.source.skill&&grant.installationId===permit.source.installationId&&grant.bundleHash===permit.source.bundleHash))||row.record_hash!==skillProgramRecordHash([owner,run.id,expected]))throw Error()
  return permits
 }catch{throw corrupt()}
}
/** 就绪检查只读声明，不读取代码或应用凭据。 */
async function current(db:PoolClient,owner:string,run:SkillProgramRun,lock=false):Promise<SkillProgramExecutionPermit[]>{
 const grants=uses(run),result:SkillProgramExecutionPermit[]=[],applications=grants.length?applicationOperationGrants(run.argumentRules):[]
 for(const id of new Set(grants.map(grant=>grant.installationId))){
  const view=await readSkillProgramViewInTransaction(db,owner,id,lock),permit=skillProgramPermitFromView(view)
  for(const grant of grants.filter(grant=>grant.installationId===id)){
   const script=view.definition!.manifest.scripts.find(script=>script.id===grant.script)
   if(grant.skill!==permit.source.skill||grant.bundleHash!==permit.source.bundleHash||!script)throw unavailable()
   if(script.applications.some(required=>!applications.some(grant=>grant.application===required.application&&grant.operation===required.operation)))throw new WorkError('teloa/dependency-unavailable','技能脚本所需的应用操作尚未逐项授权。',{reason:'skill-program-application-required',skill:grant.skill,script:grant.script})
  }
  result.push(permit)
 }
 return result
}
export async function assertCurrentSkillProgramRun(db:PoolClient,owner:string,run:SkillProgramRun):Promise<SkillProgramExecutionPermit[]>{
 const fixed=await readSkillProgramRunPermits(db,owner,run)
 if(!isDeepStrictEqual(fixed,await current(db,owner,run)))throw new WorkError('teloa/forbidden','技能程序许可或启停代次已变化，原运行不能继续，请重新准备。')
 return fixed
}
/** 与 TaskRun 创建同事务固定许可；续办继承原快照，绝不在第一次脚本调用时重新取许可。 */
export async function prepareSkillProgramRun(db:PoolClient,owner:string,run:SkillProgramRun,previous?:SkillProgramRun):Promise<void>{
 const grants=uses(run);if(!grants.length){if(previous&&uses(previous).length)throw corrupt();return}
 if(previous&&(run.roleId!==previous.roleId||run.taskId!==previous.taskId||run.sessionId!==previous.sessionId||!isDeepStrictEqual(grants,uses(previous))))throw corrupt()
 const actual=await current(db,owner,run,true),permits=previous?await readSkillProgramRunPermits(db,owner,previous):actual
 if(!isDeepStrictEqual(actual,permits))throw new WorkError('teloa/forbidden','原运行的技能程序许可已失效，不能通过续办取得新许可。')
 const saved=value(run,permits)
 await db.query('insert into teloa_skill_program_run_permits(owner_id,run_id,value,record_hash) values($1,$2,$3,$4)',[owner,run.id,JSON.stringify(saved),skillProgramRecordHash([owner,run.id,saved])])
}
