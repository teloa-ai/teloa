import {isDeepStrictEqual} from 'node:util'
import type {Pool} from 'pg'
import {readArtifactPublication,readArtifactWithdrawalInput,readArtifactPublicationDirectoryInput,readArtifactPublicationDirectoryItem,readArtifactPublicationDirectoryPage,isArtifactPublicationRecordSource,projectRuntimeUuid,savedArtifactSource,WorkError,type ArtifactPublicationDirectoryInput,type ArtifactPublicationDirectoryItem} from '@teloa/contract'

const corrupt=()=>new WorkError('teloa/storage-corrupt','发布目录与固定副本或撤回记录不一致。')
const base=(input:ArtifactPublicationDirectoryInput)=>{const {cursor:_,...filters}=input;return filters}
function position(owner:string,input:ArtifactPublicationDirectoryInput):{at:string;id:string}|undefined{
 if(!input.cursor)return undefined
 try{
  const bytes=Buffer.from(input.cursor,'base64url');if(bytes.toString('base64url')!==input.cursor)throw Error()
  const row=JSON.parse(bytes.toString('utf8'))
  if(!Array.isArray(row)||row.length!==5||row[0]!=='teloa.publication-directory/v1'||row[1]!==owner||!isDeepStrictEqual(row[2],base(input))||typeof row[3]!=='string'||!Number.isFinite(Date.parse(row[3]))||new Date(row[3]).toISOString()!==row[3])throw Error()
  return {at:row[3],id:projectRuntimeUuid(row[4])}
 }catch{throw new WorkError('teloa/invalid-input','发布目录分页已变化，请重新读取当前筛选。')}
}
function item(row:Record<string,unknown>):ArtifactPublicationDirectoryItem{
 try{
  if(!(row.published_at instanceof Date)||!(row.saved_at instanceof Date)||row.current_version!==1||row.saved_at.toISOString()!==row.published_at.toISOString())throw Error()
  const request=row.request_spec as object,publication=readArtifactPublication({...request,requestId:row.request_id,artifactId:row.artifact_id,ownerId:row.owner_id,publishedAt:row.published_at.toISOString()}),source=savedArtifactSource(row.saved_source)
  if((request as {requestId?:unknown}).requestId!==row.request_id||source.kind!=='publication'||source.id!==publication.artifactId||source.scope!==publication.target.scope||source.version!==publication.contentHash||source.title!==row.title)throw Error()
  if(isArtifactPublicationRecordSource(publication.source)){if(row.source_artifact_id!==null||row.source_version!==null||!isDeepStrictEqual(row.source_record,publication.source.record))throw Error()}
  else if(row.source_record!==null||row.source_artifact_id!==publication.source.artifactId||row.source_version!==publication.source.version)throw Error()
  const availability=row.withdrawal_request_id===null?{artifactId:publication.artifactId,state:'available',withdrawal:null}:{artifactId:publication.artifactId,state:'withdrawn',withdrawal:{requestId:row.withdrawal_request_id,artifactId:publication.artifactId,expectedVersion:row.withdrawal_version,source:row.withdrawal_source,withdrawnAt:row.withdrawn_at instanceof Date?row.withdrawn_at.toISOString():null}}
  if(availability.withdrawal){const {withdrawnAt:_,...withdrawal}=availability.withdrawal;if(!isDeepStrictEqual(withdrawal,readArtifactWithdrawalInput(row.withdrawal_spec)))throw Error()}
  return readArtifactPublicationDirectoryItem({publication,title:row.title,availability,...(row.project_title!==null?{targetTitle:row.project_title}:{})})
 }catch{throw corrupt()}
}
/** 本人管理目录仅取固定摘要；不加载原快照、成果正文、文件字节或逐条调用可用性服务。 */
export async function readPublicationDirectory(pool:Pool,owner:string,value:unknown){
 if(typeof owner!=='string'||!owner.trim()||owner!==owner.trim()||owner.length>128)throw new WorkError('teloa/forbidden','需要有效的本人身份。')
 const input=readArtifactPublicationDirectoryInput(value),after=position(owner,input),pattern='%'+input.query.replace(/[\\%_]/g,'\\$&')+'%'
 const result=await pool.query(`select p.owner_id,p.artifact_id,p.request_id,p.request_spec,p.published_at,p.source_record,p.source_artifact_id,p.source_version,
  a.current_version,v.source as saved_source,v.content->>'title' as title,v.created_at as saved_at,
  w.request_id as withdrawal_request_id,w.request_spec as withdrawal_spec,w.expected_version as withdrawal_version,w.source as withdrawal_source,w.withdrawn_at,pr.definition->>'title' as project_title
  from teloa_artifact_publications p
  left join teloa_artifacts a on a.owner_id=p.owner_id and a.id=p.artifact_id
  left join teloa_artifact_versions v on v.owner_id=p.owner_id and v.artifact_id=p.artifact_id and v.number=1
  left join teloa_artifact_withdrawals w on w.owner_id=p.owner_id and w.artifact_id=p.artifact_id
  left join teloa_projects pr on pr.owner_id=p.owner_id and pr.id=(p.request_spec->'target'->>'projectId')::uuid
  where p.owner_id=$1 and ($2='' or v.content->>'title' ilike $3 escape '\\')
  and ($4::text is null or p.request_spec->'target'->>'scope'=$4)
  and ($5='all' or p.request_spec->'target'->>'kind'=$5)
  and ($6='all' or $6='business-record' and p.source_record is not null or $6='artifact' and p.source_record is null)
  and ($7='all' or $7='available' and w.artifact_id is null or $7='withdrawn' and w.artifact_id is not null)
  and ($8::timestamptz is null or (p.published_at,p.artifact_id)<($8::timestamptz,$9::uuid))
  order by p.published_at desc,p.artifact_id desc limit $10`,[owner,input.query,pattern,input.scope??null,input.target,input.source,input.state,after?.at??null,after?.id??null,input.limit+1])
 const rows=result.rows.map(item),items=rows.slice(0,input.limit),last=items.at(-1)?.publication,nextCursor=rows.length>input.limit&&last?Buffer.from(JSON.stringify(['teloa.publication-directory/v1',owner,base(input),last.publishedAt,last.artifactId])).toString('base64url'):undefined
 return readArtifactPublicationDirectoryPage({ownerId:owner,request:input,items,...(nextCursor?{nextCursor}:{})},input)
}
