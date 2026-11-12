import type {Pool,PoolClient} from 'pg'
import {WorkError,readProjectApplicationTargets,applicationOperationGrants,applicationGrantRule,applicationCallToolName,type ProjectApplicationTargets,type ApplicationTarget,type TaskToolArgumentRule} from '@teloa/contract'
import {projectWorkIds,type ProjectWorkSource} from './project-employees.ts'
import {readTaskApplicationTargets,type TaskApplicationTargets} from '@teloa/contract'
type Db=Pick<PoolClient,'query'>
/** Task 可独立初始化；未安装应用时仍能核验任务是否明确指定了目标。 */
export async function initializeTaskApplicationTargets(pool:Pool):Promise<void>{
 await pool.query('create table if not exists teloa_task_application_targets(owner_id text not null,task_id uuid not null,version integer not null check(version>0),value jsonb not null,primary key(owner_id,task_id))')
 await pool.query('create table if not exists teloa_task_run_application_targets(owner_id text not null,run_id uuid not null,task_id uuid not null,value jsonb not null,created_at timestamptz not null default now(),primary key(owner_id,run_id))')
}
/** 新准备与 Run 同事务保存；缺失代表旧记录未知，不从当前配置回填。 */
export async function readRunTaskTargets(db:Db,owner:string,runId:string,taskId:string):Promise<TaskApplicationTargets|undefined>{
 const row=(await db.query('select task_id,value from teloa_task_run_application_targets where owner_id=$1 and run_id=$2',[owner,runId])).rows[0]
 if(!row)return undefined
 try{const value=readTaskApplicationTargets(row.value);if(row.task_id!==taskId||value.taskId!==taskId)throw Error();return value}catch{throw new WorkError('teloa/storage-corrupt','运行的应用目标依据不完整，请核对原工作。')}
}
export async function saveRunTaskTargets(db:Db,owner:string,runId:string,value:TaskApplicationTargets):Promise<void>{
 const fixed=readTaskApplicationTargets(value)
 await db.query('insert into teloa_task_run_application_targets(owner_id,run_id,task_id,value) values($1,$2,$3,$4)',[owner,runId,fixed.taskId,JSON.stringify(fixed)])
}
/** 在 Task 锁之后获取；改派可保护祖先配置，不额外锁住祖先的运行历史。 */
export async function lockTaskApplicationTargets(db:Db,owner:string,taskId:string,mode:'shared'|'exclusive'):Promise<void>{
 await db.query('select '+(mode==='shared'?'pg_advisory_xact_lock_shared':'pg_advisory_xact_lock')+'(hashtextextended($1,0))',[JSON.stringify(['teloa/task-application-targets',owner,taskId])])
}
/** 明确任务目标不可因执行人完全没有此应用权限而被忽略。项目默认仍只影响适用应用。 */
export function assertTaskApplicationTargets(rules:readonly TaskToolArgumentRule[]|undefined,targets:readonly ApplicationTarget[]):void{
 const grants=applicationOperationGrants(rules)
 const missing=targets.find(target=>!grants.some(grant=>grant.application===target.application&&grant.connectionId===target.connectionId))
 if(missing)throw new WorkError('teloa/dependency-unavailable','任务指定的应用连接不在当前执行主体的许可中，请为该执行人配置后再继续。',{
  reason:'application-access-unconfigured',application:missing.application,configuredTarget:'selected',
 })
}
export async function readProjectTargets(db:Db,owner:string,projectId:string):Promise<ProjectApplicationTargets>{
 const row=(await db.query('select version,value from teloa_project_application_targets where owner_id=$1 and project_id=$2',[owner,projectId])).rows[0]
 if(!row)return {projectId,version:0,targets:[]}
 try{const value=readProjectApplicationTargets(row.value);if(value.projectId!==projectId||value.version!==row.version||value.version===0)throw Error();return value}catch{throw new WorkError('teloa/storage-corrupt','项目应用配置不完整。')}
}
export async function readTaskTargets(db:Db,owner:string,taskId:string):Promise<TaskApplicationTargets>{
 const row=(await db.query('select version,value from teloa_task_application_targets where owner_id=$1 and task_id=$2',[owner,taskId])).rows[0]
 if(!row)return {taskId,version:0,targets:[]}
 try{const value=readTaskApplicationTargets(row.value);if(value.taskId!==taskId||value.version!==row.version||value.version===0)throw Error();return value}catch{throw new WorkError('teloa/storage-corrupt','任务应用目标配置不完整。')}
}
/** 只从宿主实际工作关系取得项目，不能接受模型自报的项目或凭据。 */
export async function projectApplicationTargetsForWork(db:Db,owner:string,source:ProjectWorkSource,applications?:ReadonlySet<string>):Promise<ApplicationTarget[]>{
 if(applications?.size===0)return []
 const ids=await projectWorkIds(db,owner,source)
 if(ids.length>1)throw new WorkError('teloa/conflict','当前工作关联了多个项目，请先明确项目再准备应用目标。',{reason:'application-project-required'})
 const targets=ids[0]?(await readProjectTargets(db,owner,ids[0])).targets:[]
 return applications?targets.filter(target=>applications.has(target.application)):targets
}
/** 同一准备只读取一次目标配置。任务明确选择优先于项目默认，空选择仅表示沿用默认。 */
export async function applicationTargetsForWork(db:Db,owner:string,source:ProjectWorkSource,applications?:ReadonlySet<string>):Promise<ApplicationTarget[]>{
 return (await applicationWorkTargets(db,owner,source,applications)).targets
}
export type ApplicationWorkTargets={targets:ApplicationTarget[];explicit:ApplicationTarget[]}
export async function applicationWorkTargets(db:Db,owner:string,source:ProjectWorkSource,applications?:ReadonlySet<string>):Promise<ApplicationWorkTargets>{
 const task=source.taskId?(await readTaskTargets(db,owner,source.taskId)).targets:[],explicit=new Map(task.map(t=>[t.application,t]))
 const missing=applications?new Set([...applications].filter(application=>!explicit.has(application))):undefined
 const project=await projectApplicationTargetsForWork(db,owner,source,missing)
 return {targets:[...project.filter(t=>!explicit.has(t.application)),...task],explicit:task}
}
/** 工作目标只收窄已有授权；不适用的应用不引入目录，缺失许可的指定目标明确失败。 */
export function applicationTargetRules(rules:readonly TaskToolArgumentRule[],targets:readonly ApplicationTarget[]):TaskToolArgumentRule[]{
 const grants=applicationOperationGrants(rules),byApp=new Map(targets.map(t=>[t.application,t.connectionId]))
 for(const app of new Set(grants.map(g=>g.application)))if(byApp.has(app)&&!grants.some(g=>g.application===app&&g.connectionId===byApp.get(app)))
  throw new WorkError('teloa/dependency-unavailable','工作选择的应用连接不在当前执行主体的许可中。',{
   reason:'application-access-unconfigured',application:app,configuredTarget:'selected',
  })
 const selected=grants.filter(g=>!byApp.has(g.application)||g.connectionId===byApp.get(g.application))
 return rules.map(rule=>rule.name===applicationCallToolName?applicationGrantRule(selected):rule)
}
