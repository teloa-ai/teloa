import type {Pool,PoolClient} from 'pg'
import type {TeamConfigurationActor} from './team-configuration-revisions.ts'
import {readTeamPurgePreparationContext,assertTeamPurgePreparationArchive,type TeamPurgePreparationContext} from './team-purge-preparation-context.ts'
import {teamPurgeSessionReferenceCtes,teamPurgeGroupedReferencesSql,readTeamPurgeSessionReferences,type TeamPurgeSessionReference} from './team-purge-session-references.ts'

export type TeamPurgeNativePreparationSource=TeamPurgePreparationContext&Readonly<{references:readonly TeamPurgeSessionReference[]|null}>
export async function readTeamPurgeNativeReferences(db:Pick<PoolClient,'query'>,ownerId:string,scope:string){
 const rows=(await db.query(`with ${teamPurgeSessionReferenceCtes} select coalesce(jsonb_agg(to_jsonb(r) order by session_id),'[]'::jsonb) refs from (${teamPurgeGroupedReferencesSql}) r`,[ownerId,scope])).rows
 return readTeamPurgeSessionReferences(rows[0]?.refs)
}
/** 一次只读快照内核对原归档和平台已知的全部会话关系；不恢复 Agent，也不授予清除许可。 */
export async function readTeamPurgeNativePreparationSource(pool:Pool,actor:TeamConfigurationActor,value:unknown):Promise<TeamPurgeNativePreparationSource>{
 const context=readTeamPurgePreparationContext(actor,value),{ownerId,scope}=context
 const db=await pool.connect()
 try{
  await db.query('begin isolation level repeatable read read only')
  await assertTeamPurgePreparationArchive(db,context)
  const references=await readTeamPurgeNativeReferences(db,ownerId,scope)
  await db.query('commit');return Object.freeze({...context,references})
 }catch(error){await db.query('rollback').catch(()=>{});throw error}finally{db.release()}
}
