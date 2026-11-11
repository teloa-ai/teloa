import type {PoolClient} from 'pg'
import {WorkError,isRecord,readTeamPurgeImpactRequest} from '@teloa/contract'
import type {TeamConfigurationActor} from './team-configuration-revisions.ts'
import {refuseTeamPurge} from './team-purge-command-state.ts'

export type TeamPurgePreparationContext=Readonly<{ownerId:string;scope:string;archiveRequestId:string}>
/** 固定异步读取前的身份；这只是范围检查，正文读取还需宿主的当前许可。 */
export function readTeamPurgePreparationContext(actor:TeamConfigurationActor,value:unknown):TeamPurgePreparationContext{
 if(!isRecord(value)||Object.keys(value).sort().join(',')!=='archiveRequestId,scope'||typeof value.archiveRequestId!=='string'||!/^[a-f0-9]{8}-[a-f0-9]{4}-[1-8][a-f0-9]{3}-[89ab][a-f0-9]{3}-[a-f0-9]{12}$/.test(value.archiveRequestId))throw new WorkError('teloa/invalid-input','原归档身份不完整。')
 const {scope}=readTeamPurgeImpactRequest({scope:value.scope})
 if(!actor||typeof actor.ownerId!=='string'||!actor.ownerId.trim()||actor.ownerId.length>128||!Array.isArray(actor.scopeIds)||!actor.scopeIds.includes(scope))throw new WorkError('teloa/forbidden','只能核对本人所选团队的清除范围。')
 return Object.freeze({ownerId:actor.ownerId,scope,archiveRequestId:value.archiveRequestId})
}
/** 调用方的只读快照中核对；不持有跨存储锁，也不替代执行时的当前性核验。 */
export async function assertTeamPurgePreparationArchive(db:Pick<PoolClient,'query'>,context:TeamPurgePreparationContext):Promise<void>{
 const {ownerId,scope,archiveRequestId}=context
 const gate=(await db.query(`select g.state,g.request_id,f.request_id purge_request_id,p.kind purge_phase
  from teloa_business_scopes s join teloa_team_work_gates g using(owner_id,scope)
  left join teloa_team_purge_fences f using(owner_id,scope)
  left join teloa_team_purge_command_phases p on p.owner_id=f.owner_id and p.request_id=f.request_id
  where s.owner_id=$1 and s.scope=$2`,[ownerId,scope])).rows[0]
 if(!gate||gate.state!=='archived'||gate.request_id!==archiveRequestId)throw new WorkError('teloa/version-conflict','团队或原归档身份已变化，请重新核对。')
 if(gate.purge_request_id)refuseTeamPurge(scope,gate.purge_phase)
}
