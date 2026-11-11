import {createHash} from 'node:crypto'
import {isDeepStrictEqual} from 'node:util'
import type {Pool,PoolClient} from 'pg'
import {initializeTeamPurgeDatabaseAdmission,artifactPurgeDeleteAdmission} from './team-purge-database-admission.ts'
import {initializeArtifactPublicationSnapshotReferences} from './artifact-snapshot-references.ts'
import {artifactContent,artifactInput,artifactInheritedSnapshots,savedArtifactSource,readArtifactPublication,readArtifactPublicationInput,isArtifactPublicationRecordSource,businessObjectReference,WorkError,type ArtifactPublication,type ArtifactMessageImageSnapshot,type SavedArtifactVersion} from '@teloa/contract'
import {readRecordPublicationSnapshot,recordPublicationHash,recordPublishedVersion} from './record-publication-snapshot.ts'

type Db=Pick<PoolClient,'query'>
const corrupt=()=>new WorkError('teloa/storage-corrupt','成果发布记录或固定内容不一致，已停止使用。')
const canonical=(value:unknown):unknown=>Array.isArray(value)?value.map(canonical):value&&typeof value==='object'?Object.fromEntries(Object.entries(value).sort(([a],[b])=>a.localeCompare(b)).map(([key,item])=>[key,canonical(item)])):value
export const artifactPublicationHash=(value:SavedArtifactVersion,messageImages?:ArtifactMessageImageSnapshot[])=>createHash('sha256').update(JSON.stringify(canonical(messageImages?.length?{original:value,messageImages}:value))).digest('hex')
export function artifactPublishedVersion(original:SavedArtifactVersion,publication:ArtifactPublication):SavedArtifactVersion{
 const {feedbackId:_,...content}=original.content
 return {artifactId:publication.artifactId,ownerId:publication.ownerId,number:1,source:{kind:'publication',id:publication.artifactId,scope:publication.target.scope,version:publication.contentHash,title:original.content.title},content:artifactContent({...content,...(publication.messageImages?.length?{messageImages:publication.messageImages}:{})}),createdAt:publication.publishedAt}
}
function originalVersion(value:unknown):SavedArtifactVersion{
 const r=artifactInput(value,['artifactId','ownerId','number','source','content','createdAt','inheritedSnapshots'])
 if(typeof r.artifactId!=='string'||typeof r.ownerId!=='string'||!Number.isSafeInteger(r.number)||(r.number as number)<1||typeof r.createdAt!=='string'||!Number.isFinite(Date.parse(r.createdAt)))throw corrupt()
 const content=artifactContent(r.content)
 return {artifactId:r.artifactId,ownerId:r.ownerId,number:r.number as number,source:savedArtifactSource(r.source),content,createdAt:r.createdAt,...(r.inheritedSnapshots!==undefined?{inheritedSnapshots:artifactInheritedSnapshots(r.inheritedSnapshots,content)}:{})}
}
export function readArtifactPublicationRow(row:Record<string,unknown>){
 try{
  if(!(row.published_at instanceof Date))throw corrupt()
  const request=readArtifactPublicationInput(row.request_spec),publication=readArtifactPublication({...request,artifactId:row.artifact_id,ownerId:row.owner_id,publishedAt:row.published_at.toISOString()})
  if(publication.requestId!==row.request_id)throw corrupt()
  if(isArtifactPublicationRecordSource(publication.source)){
   const record=readRecordPublicationSnapshot(row.original_snapshot),reference=businessObjectReference({scope:record.scope,type:record.type,id:record.id,version:record.version,snapshotHash:record.snapshotHash})
   if(row.source_artifact_id!==null||row.source_version!==null||!isDeepStrictEqual(reference,publication.source.record)||!isDeepStrictEqual(reference,row.source_record)||recordPublicationHash(record)!==publication.contentHash)throw corrupt()
   return {publication,record,version:recordPublishedVersion(record,publication),provenance:row.original_provenance}
  }
  if(row.source_record!=null)throw corrupt()
  const original=originalVersion(row.original_snapshot)
  if(publication.requestId!==row.request_id||publication.source.artifactId!==row.source_artifact_id||publication.source.version!==row.source_version||original.artifactId!==publication.source.artifactId||original.number!==publication.source.version||original.ownerId!==publication.ownerId||artifactPublicationHash(original,publication.messageImages)!==publication.contentHash)throw corrupt()
  return {publication,original,version:artifactPublishedVersion(original,publication),provenance:row.original_provenance}
 }catch{throw corrupt()}
}
/** 只校验发布凭据及固定副本，不沿原项目执行访问检查。来源审计仍完整保留。 */
export async function readArtifactPublicationSource(db:Db,owner:string,artifactId:string,version:number):Promise<ArtifactPublication>{
 const row=(await db.query(`select p.*,v.source as saved_source,v.content as saved_content,v.created_at as saved_at
  from teloa_artifact_publications p join teloa_artifact_versions v on v.owner_id=p.owner_id and v.artifact_id=p.artifact_id and v.number=1
  where p.owner_id=$1 and p.artifact_id=$2`,[owner,artifactId])).rows[0]
 if(!row||version!==1)throw corrupt()
 const fixed=readArtifactPublicationRow(row)
 if(!isDeepStrictEqual(fixed.version.source,row.saved_source)||!isDeepStrictEqual(fixed.version.content,row.saved_content)||!(row.saved_at instanceof Date)||row.saved_at.toISOString()!==fixed.version.createdAt)throw corrupt()
 return fixed.publication
}
export async function initializeArtifactPublications(pool:Pool){await initializeTeamPurgeDatabaseAdmission(pool);await pool.query(`
 create table if not exists teloa_artifact_publications(
  owner_id text not null,artifact_id uuid not null,request_id uuid not null,request_spec jsonb not null,
  source_artifact_id uuid not null,source_version integer not null check(source_version>0),
  original_snapshot jsonb not null,original_provenance jsonb not null,published_at timestamptz not null,
  primary key(owner_id,artifact_id),unique(owner_id,request_id),
  foreign key(owner_id,artifact_id) references teloa_artifacts(owner_id,id)
 );
 alter table teloa_artifact_publications add column if not exists source_record jsonb;
 alter table teloa_artifact_publications alter column source_artifact_id drop not null,alter column source_version drop not null;
 do $$ begin
  if not exists(select 1 from pg_constraint where conrelid='teloa_artifact_publications'::regclass and conname='teloa_artifact_publication_source_kind') then
   alter table teloa_artifact_publications add constraint teloa_artifact_publication_source_kind check((source_record is null and source_artifact_id is not null and source_version is not null) or (source_record is not null and source_artifact_id is null and source_version is null));
  end if;
 end $$;
 -- 来源审计使用自己的固定快照。新发布仍须锁定原件，已发布副本不再阻止原件的独立清除。
 create or replace function teloa_check_publication_original() returns trigger language plpgsql set search_path=pg_catalog,public,pg_temp as $$ begin
  if new.source_artifact_id is not null then
   perform 1 from teloa_artifact_versions where owner_id=new.owner_id and artifact_id=new.source_artifact_id and number=new.source_version for key share;
   if not found then raise exception 'publication original version is missing' using errcode='23503';end if;
  end if;
  return new;
 end $$;
 drop trigger if exists teloa_artifact_publication_original_exists on teloa_artifact_publications;
 create trigger teloa_artifact_publication_original_exists before insert on teloa_artifact_publications for each row execute function teloa_check_publication_original();
 alter table teloa_artifact_publications drop constraint if exists teloa_artifact_publications_owner_id_source_artifact_id_so_fkey;
 create index if not exists teloa_artifact_publications_original on teloa_artifact_publications(owner_id,source_artifact_id,published_at,artifact_id);
 create index if not exists teloa_artifact_publications_directory on teloa_artifact_publications(owner_id,published_at desc,artifact_id desc);
 create index if not exists teloa_artifact_publications_target_scope on teloa_artifact_publications(owner_id,(request_spec->'target'->>'scope'),published_at desc,artifact_id desc);
 create index if not exists teloa_artifact_publications_target_project on teloa_artifact_publications(owner_id,(request_spec#>>'{target,projectId}'),artifact_id) where request_spec#>>'{target,kind}'='project';
 create index if not exists teloa_artifact_publications_record on teloa_artifact_publications(owner_id,(source_record->>'scope'),(source_record->>'type'),(source_record->>'id'),published_at,artifact_id) where source_record is not null;
 create or replace function teloa_reject_artifact_publication_mutation() returns trigger language plpgsql as $$ begin
 ${artifactPurgeDeleteAdmission(['owner_id','artifact_id'])}
 raise exception 'published content and its audit are immutable'; end $$;
 drop trigger if exists teloa_artifact_publications_immutable on teloa_artifact_publications;
 create trigger teloa_artifact_publications_immutable before update or delete on teloa_artifact_publications for each row execute function teloa_reject_artifact_publication_mutation();
 create or replace function teloa_protect_published_artifact_version() returns trigger language plpgsql as $$ begin
  ${artifactPurgeDeleteAdmission(['owner_id','artifact_id','number'])}
  if TG_OP<>'INSERT' and old.source->>'kind'='publication' then raise exception 'published content is immutable'; end if;
  if TG_OP='INSERT' and (new.source->>'kind'='publication' and new.number<>1 or exists(select 1 from teloa_artifact_publications p where p.owner_id=new.owner_id and p.artifact_id=new.artifact_id)) then raise exception 'published content cannot be revised'; end if;
  if TG_OP='DELETE' then return old; end if;return new;
 end $$;
 drop trigger if exists teloa_published_artifact_version_immutable on teloa_artifact_versions;
 create trigger teloa_published_artifact_version_immutable before insert or update or delete on teloa_artifact_versions for each row execute function teloa_protect_published_artifact_version();
`);await initializeArtifactPublicationSnapshotReferences(pool)}
