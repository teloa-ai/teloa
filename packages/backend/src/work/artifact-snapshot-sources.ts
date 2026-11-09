import type {PoolClient} from 'pg'
import {artifactContent,artifactContentSnapshotIds,WorkError,type ArtifactContent,type ArtifactInheritedSnapshots} from '@teloa/contract'
import type {ArtifactSourceReference} from './artifact-provenance.ts'

/** 引用必须来自服务端实际输入或已保存谱系；同字节、同路径或任意其他发布版都不算来源。 */
export async function artifactSnapshotCoverage(db:Pick<PoolClient,'query'>,owner:string,references:readonly ArtifactSourceReference[],content:ArtifactContent):Promise<ArtifactInheritedSnapshots>{
 const files=artifactContentSnapshotIds(content),messages=content.messageSnapshotIds??[],coveredFiles=new Set<string>(),coveredMessages=new Set<string>()
 if(!references.length||!files.length&&!messages.length)return {files:[],messages:[]}
 const refs=[...new Map(references.map(ref=>[ref.artifactId+':'+ref.version,ref])).values()]
 const rows=(await db.query(`select v.content from teloa_artifact_versions v
  join jsonb_to_recordset($2::jsonb) as input("artifactId" uuid,version integer) on v.artifact_id=input."artifactId" and v.number=input.version
  where v.owner_id=$1 and (
   exists(select 1 from teloa_artifact_files f where f.owner_id=v.owner_id and f.artifact_id=v.artifact_id and f.number=v.number and f.snapshot_id=any($3::text[]))
   or exists(select 1 from teloa_artifact_messages m where m.owner_id=v.owner_id and m.artifact_id=v.artifact_id and m.number=v.number and m.snapshot_id=any($4::text[])))`,[owner,JSON.stringify(refs),files,messages])).rows
 for(const row of rows){
  let fixed:ArtifactContent
  try{fixed=artifactContent(row.content)}catch{throw new WorkError('teloa/storage-corrupt','已读入成果的固定内容损坏，不能复制文件或消息。')}
  for(const id of artifactContentSnapshotIds(fixed))coveredFiles.add(id)
  for(const id of fixed.messageSnapshotIds??[])coveredMessages.add(id)
 }
 return {files:files.filter(id=>coveredFiles.has(id)),messages:messages.filter(id=>coveredMessages.has(id))}
}
