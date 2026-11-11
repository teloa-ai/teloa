import type {Pool} from 'pg'
import {TeamPurgeManifestStore,teamPurgeManifestCommand,type TeamPurgeManifestBody} from '../src/work/team-purge-manifests.ts'

/** 命令／存储测试用明确替身，不声称已经遍历原生目录或共享附件。 */
export async function saveTestPurgeManifest(pool:Pool,actor:{ownerId:string;scopeIds:readonly string[]},identity:{now:()=>string},input:{requestId:string;scope:string;archiveRequestId:string;impactHash:string}){
 const body:TeamPurgeManifestBody={schema:'teloa.team-purge-manifest/v1',ownerId:actor.ownerId,...input,
  database:{evidenceHash:'a'.repeat(64),blockedBy:[],rows:[]},
  native:{evidenceHash:'b'.repeat(64),blockedBy:[],sessions:[]},
  files:{evidenceHash:'c'.repeat(64),blockedBy:[],items:[]}}
 const manifest=await new TeamPurgeManifestStore(pool,identity).save(actor,body)
 return {manifest,request:teamPurgeManifestCommand(manifest)}
}
