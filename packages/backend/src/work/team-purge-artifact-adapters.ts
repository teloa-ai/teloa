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
