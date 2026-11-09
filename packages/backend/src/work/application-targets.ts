import type {PoolClient} from 'pg'
import {WorkError,readProjectApplicationTargets,applicationOperationGrants,applicationGrantRule,applicationCallToolName,type ProjectApplicationTargets,type ApplicationTarget,type TaskToolArgumentRule} from '@teloa/contract'
import {projectWorkIds,type ProjectWorkSource} from './project-employees.ts'
import {readTaskApplicationTargets,type TaskApplicationTargets} from '@teloa/contract'
type Db=Pick<PoolClient,'query'>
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
export async function projectApplicationTargetsForWork(db:Db,owner:string,source:ProjectWorkSource):Promise<ApplicationTarget[]>{
 const ids=await projectWorkIds(db,owner,source)
 if(ids.length>1)throw new WorkError('teloa/conflict','当前工作关联了多个项目，请先明确项目再准备应用目标。',{reason:'application-project-required'})
 return ids[0]?(await readProjectTargets(db,owner,ids[0])).targets:[]
}
/** 同一准备只读取一次目标配置。任务明确选择优先于项目默认，空选择仅表示沿用默认。 */
export async function applicationTargetsForWork(db:Db,owner:string,source:ProjectWorkSource):Promise<ApplicationTarget[]>{
 const project=await projectApplicationTargetsForWork(db,owner,source),task=source.taskId?(await readTaskTargets(db,owner,source.taskId)).targets:[],explicit=new Map(task.map(t=>[t.application,t]))
 return [...project.filter(t=>!explicit.has(t.application)),...task]
}
/** 工作目标只收窄已有授权；不适用的应用不引入目录，缺失许可的指定目标明确失败。 */
export function applicationTargetRules(rules:readonly TaskToolArgumentRule[],targets:readonly ApplicationTarget[]):TaskToolArgumentRule[]{
 const grants=applicationOperationGrants(rules),byApp=new Map(targets.map(t=>[t.application,t.connectionId]))
 for(const app of new Set(grants.map(g=>g.application)))if(byApp.has(app)&&!grants.some(g=>g.application===app&&g.connectionId===byApp.get(app)))throw new WorkError('teloa/dependency-unavailable','工作选择的应用连接不在当前执行主体的许可中。',{reason:'application-access-unconfigured'})
 const selected=grants.filter(g=>!byApp.has(g.application)||g.connectionId===byApp.get(g.application))
 return rules.map(rule=>rule.name===applicationCallToolName?applicationGrantRule(selected):rule)
}
