import type {Pool} from 'pg'

/** 准备和执行共用完整来源；执行只需找仍在使用的身份，不重算无关正文摘要。参数编号均由固定调用方决定。 */
export function artifactSnapshotReferencesSql(deleting=false):string{
 const digest=(alias:string)=>deleting?'null::text':`encode(sha256(convert_to(to_jsonb(${alias})::text,'UTF8')),'hex')`
 return `select 'file-index' kind,f.artifact_id,f.snapshot_id,${digest('f')} digest
 from teloa_artifact_files f where f.owner_id=$1${deleting?' and f.snapshot_id=any($2::text[])':''}
 union all
 select 'artifact-content',v.artifact_id,ref.id,${digest('v')}
 from teloa_artifact_versions v cross join lateral (
  select jsonb_array_elements_text(v.content->'snapshotIds') id union select i->>'snapshotId' from jsonb_array_elements(v.content->'messageImages') i
 ) ref where v.owner_id=$1${deleting?' and ref.id=any($2::text[])':''}
 union all
 select 'publication-audit',p.artifact_id,ref.id,${digest('p')}
 from teloa_artifact_publications p cross join lateral (
  select jsonb_array_elements_text(p.original_snapshot->'content'->'snapshotIds') id
  union select i->>'snapshotId' from jsonb_array_elements(p.original_snapshot->'content'->'messageImages') i
  union select i->>'snapshotId' from jsonb_array_elements(p.request_spec->'messageImages') i
 ) ref where p.owner_id=$1${deleting?' and ref.id=any($2::text[])':''}`
}

async function initializeSnapshotReferenceLock(pool:Pool){await pool.query(`
 create or replace function teloa_lock_snapshot_references(owner_key text,snapshot_ids text[]) returns void language plpgsql set search_path=pg_catalog,public,pg_temp as $$
 declare matched integer;begin
  if coalesce(cardinality(snapshot_ids),0)=0 then return;end if;
  perform s.snapshot_id from public.teloa_artifact_snapshot_lifecycle s where s.owner_id=owner_key and s.snapshot_id=any(snapshot_ids) and s.state='live' order by s.snapshot_id for key share;
  get diagnostics matched=row_count;
  if matched<>cardinality(snapshot_ids) then raise exception 'artifact snapshot reference is missing' using errcode='23503';end if;
  perform s.snapshot_id from public.teloa_artifact_snapshots s where s.owner_id=owner_key and s.snapshot_id=any(snapshot_ids) order by s.snapshot_id for key share;
  get diagnostics matched=row_count;
  if matched<>cardinality(snapshot_ids) then raise exception 'artifact snapshot reference is missing' using errcode='23503';end if;
 end $$;
`)}

/** JSON 引用也须持有实际快照键锁，不能只依赖稍后写入的文件索引。 */
export async function initializeArtifactVersionSnapshotReferences(pool:Pool){await initializeSnapshotReferenceLock(pool);await pool.query(`
 create or replace function teloa_check_version_snapshot_references() returns trigger language plpgsql set search_path=pg_catalog,public,pg_temp as $$
 declare ids text[];begin
  select array_agg(id order by id) into ids from (
   select jsonb_array_elements_text(new.content->'snapshotIds') id union select i->>'snapshotId' from jsonb_array_elements(new.content->'messageImages') i
  ) refs;
  perform public.teloa_lock_snapshot_references(new.owner_id,ids);return new;
 end $$;
 drop trigger if exists teloa_version_snapshot_references on teloa_artifact_versions;
 create trigger teloa_version_snapshot_references before insert or update on teloa_artifact_versions for each row execute function teloa_check_version_snapshot_references();
`)}

export async function initializeArtifactPublicationSnapshotReferences(pool:Pool){await initializeSnapshotReferenceLock(pool);await pool.query(`
 create or replace function teloa_check_publication_snapshot_references() returns trigger language plpgsql set search_path=pg_catalog,public,pg_temp as $$
 declare ids text[];begin
  select array_agg(id order by id) into ids from (
   select jsonb_array_elements_text(new.original_snapshot->'content'->'snapshotIds') id
   union select i->>'snapshotId' from jsonb_array_elements(new.original_snapshot->'content'->'messageImages') i
   union select i->>'snapshotId' from jsonb_array_elements(new.request_spec->'messageImages') i
  ) refs;
  perform public.teloa_lock_snapshot_references(new.owner_id,ids);return new;
 end $$;
 drop trigger if exists teloa_publication_snapshot_references on teloa_artifact_publications;
 create trigger teloa_publication_snapshot_references before insert on teloa_artifact_publications for each row execute function teloa_check_publication_snapshot_references();
`)}
