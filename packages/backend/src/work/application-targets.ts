import type {PoolClient} from 'pg'
import {WorkError,readProjectApplicationTargets,applicationOperationGrants,applicationGrantRule,applicationCallToolName,type ProjectApplicationTargets,type ApplicationTarget,type TaskToolArgumentRule} from '@teloa/contract'
import {projectWorkIds,type ProjectWorkSource} from './project-employees.ts'
type Db=Pick<PoolClient,'query'>
export async function readProjectTargets(db:Db,owner:string,projectId:string):Promise<ProjectApplicationTargets>{
 const row=(await db.query('select version,value from teloa_project_application_targets where owner_id=$1 and project_id=$2',[owner,projectId])).rows[0]
 if(!row)return {projectId,version:0,targets:[]}
 try{const value=readProjectApplicationTargets(row.value);if(value.projectId!==projectId||value.version!==row.version||value.version===0)throw Error();return value}catch{throw new WorkError('teloa/storage-corrupt','项目应用配置不完整。')}
}
/** 只从宿主实际工作关系取得项目，不能接受模型自报的项目或凭据。 */
export async function projectApplicationTargetsForWork(db:Db,owner:string,source:ProjectWorkSource):Promise<ApplicationTarget[]>{
 const ids=await projectWorkIds(db,owner,source)
 if(ids.length>1)throw new WorkError('teloa/conflict','当前工作关联了多个项目，请先明确项目再准备应用目标。',{reason:'application-project-required'})
 return ids[0]?(await readProjectTargets(db,owner,ids[0])).targets:[]
}
/** 项目默认只收窄已有授权；不适用的应用不引入目录，缺失许可的指定目标明确失败。 */
export function projectApplicationRules(rules:readonly TaskToolArgumentRule[],targets:readonly ApplicationTarget[]):TaskToolArgumentRule[]{
 const grants=applicationOperationGrants(rules),byApp=new Map(targets.map(t=>[t.application,t.connectionId]))
 for(const app of new Set(grants.map(g=>g.application)))if(byApp.has(app)&&!grants.some(g=>g.application===app&&g.connectionId===byApp.get(app)))throw new WorkError('teloa/dependency-unavailable','项目默认连接不在当前执行主体的应用许可中。',{reason:'application-access-unconfigured'})
 const selected=grants.filter(g=>!byApp.has(g.application)||g.connectionId===byApp.get(g.application))
 return rules.map(rule=>rule.name===applicationCallToolName?applicationGrantRule(selected):rule)
}
