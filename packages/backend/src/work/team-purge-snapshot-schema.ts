import type {PoolClient} from 'pg'
import {WorkError} from '@teloa/contract'
import {artifactSnapshotStorage,type ArtifactSnapshotKind} from './artifact-snapshot-lifecycle.ts'

/** 调用方先锁定固定存储及引用表，再核对真实外键与必要触发器。 */
export async function assertArtifactSnapshotPurgeSchema(db:PoolClient,kind:ArtifactSnapshotKind,check:()=>void){
 const store=artifactSnapshotStorage[kind]
 const foreignKeys=(await db.query(`select n.nspname,c.relname,fk.confdeltype,fk.confupdtype,fk.condeferrable,fk.convalidated,fk.confmatchtype,
  array(select a.attname::text from unnest(fk.conkey) with ordinality k(attnum,ord) join pg_attribute a on a.attrelid=c.oid and a.attnum=k.attnum order by k.ord) columns,
  array(select a.attname::text from unnest(fk.confkey) with ordinality k(attnum,ord) join pg_attribute a on a.attrelid=fk.confrelid and a.attnum=k.attnum order by k.ord) target_columns
  from pg_constraint fk join pg_class c on c.oid=fk.conrelid join pg_namespace n on n.oid=c.relnamespace
  where fk.contype='f' and fk.confrelid=$1::regclass`,['public.'+store.table])).rows
 check();const key=foreignKeys[0]
 if(foreignKeys.length!==1||key.nspname!=='public'||key.relname!==store.index||key.columns.join(',')!=='owner_id,snapshot_id'||key.target_columns.join(',')!=='owner_id,snapshot_id'||key.confdeltype!=='a'||key.confupdtype!=='a'||key.condeferrable||!key.convalidated||key.confmatchtype!=='s')throw new WorkError('teloa/dependency-unavailable','成果快照存在尚未适配的数据库引用。')
 const required=[
  {relation_name:'teloa_artifact_versions',trigger_name:'teloa_version_snapshot_references',type:23,fn:'teloa_check_version_snapshot_references'},
  {relation_name:'teloa_artifact_publications',trigger_name:'teloa_publication_snapshot_references',type:7,fn:'teloa_check_publication_snapshot_references'},
  {relation_name:store.table,trigger_name:`teloa_${store.prefix}_storage_guard`,type:23,fn:`teloa_guard_${store.prefix}_storage`},
  {relation_name:store.lifecycle,trigger_name:`teloa_${store.prefix}_lifecycle_guard`,type:31,fn:`teloa_guard_${store.prefix}_lifecycle`}
 ]
 const triggers=(await db.query(`select c.relname,t.tgname,t.tgenabled,t.tgtype,p.proname,pn.nspname from pg_trigger t
  join pg_class c on c.oid=t.tgrelid join pg_namespace n on n.oid=c.relnamespace join pg_proc p on p.oid=t.tgfoid join pg_namespace pn on pn.oid=p.pronamespace
  join jsonb_to_recordset($1::jsonb) wanted(relation_name text,trigger_name text) on c.relname=wanted.relation_name and t.tgname=wanted.trigger_name
  where n.nspname='public' and not t.tgisinternal`,[JSON.stringify(required)])).rows
 check();const expected=new Map(required.map(row=>[row.trigger_name,row]))
 if(triggers.length!==expected.size||triggers.some(row=>row.tgenabled!=='O'||row.nspname!=='public'||row.tgtype!==expected.get(row.tgname)?.type||row.proname!==expected.get(row.tgname)?.fn))throw new WorkError('teloa/dependency-unavailable','成果快照的并发引用与永久清除保护未就绪。')
}
