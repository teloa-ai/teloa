import {WorkError} from '@teloa/contract'
import type {TeamPurgeManifest,TeamPurgeDatabaseRow} from './team-purge-manifests.ts'

// 准备器和执行器共用固定表、真实主键及删除次序。文件正文、消息快照和发布规则由其他步骤处理。
export const teamPurgeArtifactAdapters=[
 ['teloa_artifact_revision_producers',['owner_id','artifact_id','number']],
 ['teloa_artifact_revision_requests',['owner_id','id']],
 ['teloa_artifact_feedback',['id']],
 ['teloa_artifact_publication_jobs',['owner_id','id']],
 ['teloa_artifact_input_versions',['owner_id','session_id','artifact_id','version']],
 ['teloa_artifact_input_sources',['owner_id','session_id','artifact_id']],
 ['teloa_artifact_input_backfills',['owner_id','artifact_id','number','generation']],
 ['teloa_artifact_source_snapshots',['owner_id','artifact_id','number']],
 ['teloa_artifact_files',['owner_id','artifact_id','number','snapshot_id']],
 ['teloa_artifact_messages',['owner_id','artifact_id','number','snapshot_id']],
 ['teloa_artifact_withdrawals',['owner_id','artifact_id']],
 ['teloa_artifact_publications',['owner_id','artifact_id']],
 ['teloa_artifact_versions',['owner_id','artifact_id','number']],
 ['teloa_artifacts',['id']],
] as const

const deferredTables=new Set(['teloa_artifact_snapshots','teloa_artifact_message_snapshots','teloa_artifact_publication_rules','teloa_artifact_publication_rule_versions','teloa_artifact_publication_rule_commands'])
export function teamPurgeArtifactRows(manifest:TeamPurgeManifest):TeamPurgeDatabaseRow[]{
 const known=new Map<string,readonly string[]>(teamPurgeArtifactAdapters),rows:TeamPurgeDatabaseRow[]=[]
 for(const row of manifest.body.database.rows){
  if(row.action!=='purge')continue
  const keys=known.get(row.table)
  if(!keys){if(row.table.startsWith('teloa_artifact')&&!deferredTables.has(row.table))throw new WorkError('teloa/dependency-unavailable','该成果记录尚无固定清除适配器。');continue}
  if(Object.keys(row.key).sort().join(',')!==[...keys].sort().join(',')||'owner_id'in row.key&&row.key.owner_id!==manifest.body.ownerId)throw new WorkError('teloa/invalid-input','成果清除主键或本人身份不正确。')
  rows.push(row)
 }
 return rows
}
