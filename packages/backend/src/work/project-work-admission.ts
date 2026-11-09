import type {PoolClient} from 'pg'
import {WorkError} from '@teloa/contract'
import {projectWorkIds,type ProjectWorkSource} from './project-employees.ts'

/** 调用方持有事务；与归档切换串行，不锁项目行或改动成员、任务、自动化。 */
export async function lockProjectWorkLifecycle(db:PoolClient,owner:string,projectIds:readonly string[],mode:'shared'|'exclusive'='shared'){
 for(const id of [...new Set(projectIds)].sort())await db.query(`select pg_advisory_xact_lock${mode==='shared'?'_shared':''}(hashtextextended($1,0))`,[JSON.stringify(['teloa/project-work-lifecycle',owner,id])])
}

/** 只用于接受新的工作；原任务、已领取日程和固定交办的后续执行继续沿原权限核验。 */
export async function assertProjectNewWork(db:PoolClient,owner:string,projectIds:readonly string[]){
 if(!projectIds.length)return
 await lockProjectWorkLifecycle(db,owner,projectIds)
 const rows=(await db.query("select id,definition->>'state' state from teloa_projects where owner_id=$1 and id=any($2::uuid[]) order by id",[owner,[...new Set(projectIds)]])).rows
 if(rows.length!==new Set(projectIds).size)throw new WorkError('teloa/not-found','项目不存在或不可访问。')
 const archived=rows.find(row=>row.state==='archived')
 if(archived)throw new WorkError('teloa/conflict','项目已归档，请先恢复项目再开始新工作。',{reason:'project-archived',projectId:archived.id})
}

export async function requireProjectNewWork(db:PoolClient,owner:string,source:ProjectWorkSource):Promise<string[]>{
 const ids=await projectWorkIds(db,owner,source)
 await assertProjectNewWork(db,owner,ids)
 return ids
}
