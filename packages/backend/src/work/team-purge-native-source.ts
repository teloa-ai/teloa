import type {Pool} from 'pg'
import {WorkError,isRecord,readTeamPurgeImpactRequest} from '@teloa/contract'
import type {TeamConfigurationActor} from './team-configuration-revisions.ts'
import {refuseTeamPurge} from './team-purge-command-state.ts'
import {teamPurgeSessionReferenceCtes,teamPurgeGroupedReferencesSql,readTeamPurgeSessionReferences,type TeamPurgeSessionReference} from './team-purge-session-references.ts'

export type TeamPurgeNativePreparationSource=Readonly<{ownerId:string;scope:string;archiveRequestId:string;references:readonly TeamPurgeSessionReference[]|null}>
/** 一次只读快照内核对原归档和平台已知的全部会话关系；不恢复 Agent，也不授予清除许可。 */
export async function readTeamPurgeNativePreparationSource(pool:Pool,actor:TeamConfigurationActor,value:unknown):Promise<TeamPurgeNativePreparationSource>{
 if(!isRecord(value)||Object.keys(value).sort().join(',')!=='archiveRequestId,scope'||typeof value.archiveRequestId!=='string'||!/^[a-f0-9]{8}-[a-f0-9]{4}-[1-8][a-f0-9]{3}-[89ab][a-f0-9]{3}-[a-f0-9]{12}$/.test(value.archiveRequestId))throw new WorkError('teloa/invalid-input','原归档身份不完整。')
 const {scope}=readTeamPurgeImpactRequest({scope:value.scope}),archiveRequestId=value.archiveRequestId
 if(!actor||typeof actor.ownerId!=='string'||!actor.ownerId.trim()||actor.ownerId.length>128||!Array.isArray(actor.scopeIds)||!actor.scopeIds.includes(scope))throw new WorkError('teloa/forbidden','只能核对本人所选团队的会话归属。')
 const ownerId=actor.ownerId
 const db=await pool.connect()
 try{
  await db.query('begin isolation level repeatable read read only')
  const gate=(await db.query(`select g.state,g.request_id,f.request_id purge_request_id,p.kind purge_phase
   from teloa_business_scopes s join teloa_team_work_gates g using(owner_id,scope)
   left join teloa_team_purge_fences f using(owner_id,scope)
   left join teloa_team_purge_command_phases p on p.owner_id=f.owner_id and p.request_id=f.request_id
   where s.owner_id=$1 and s.scope=$2`,[ownerId,scope])).rows[0]
  if(!gate||gate.state!=='archived'||gate.request_id!==archiveRequestId)throw new WorkError('teloa/version-conflict','团队或原归档身份已变化，请重新核对。')
  if(gate.purge_request_id)refuseTeamPurge(scope,gate.purge_phase)
  const rows=(await db.query(`with ${teamPurgeSessionReferenceCtes} select coalesce(jsonb_agg(to_jsonb(r) order by session_id),'[]'::jsonb) refs from (${teamPurgeGroupedReferencesSql}) r`,[ownerId,scope])).rows
  const references=readTeamPurgeSessionReferences(rows[0]?.refs)
  await db.query('commit');return Object.freeze({ownerId,scope,archiveRequestId,references})
 }catch(error){await db.query('rollback').catch(()=>{});throw error}finally{db.release()}
}
