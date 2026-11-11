import type {PoolClient} from 'pg'
import {WorkError} from '@teloa/contract'
import {teamPurgePublicationRuleAdapters} from './team-purge-publication-rules.ts'

/** 在固定表锁内核对全部入站外键，拒绝新依赖和迟到的 CASCADE。 */
export async function assertPublicationRulePurgeSchema(db:PoolClient,check:()=>void){
 const foreignKeys=(await db.query(`select n.nspname,c.relname,target.relname target,fk.confdeltype,fk.confupdtype,fk.condeferrable,fk.convalidated,fk.confmatchtype,
  array(select a.attname::text from unnest(fk.conkey) with ordinality k(attnum,ord) join pg_attribute a on a.attrelid=c.oid and a.attnum=k.attnum order by k.ord) columns,
  array(select a.attname::text from unnest(fk.confkey) with ordinality k(attnum,ord) join pg_attribute a on a.attrelid=fk.confrelid and a.attnum=k.attnum order by k.ord) target_columns
  from pg_constraint fk join pg_class c on c.oid=fk.conrelid join pg_namespace n on n.oid=c.relnamespace
  join pg_class target on target.oid=fk.confrelid join pg_namespace tn on tn.oid=target.relnamespace
  where fk.contype='f' and tn.nspname='public' and target.relname=any($1::text[])`,[teamPurgePublicationRuleAdapters.map(([table])=>table)])).rows
 check()
 const expected=new Set([
  JSON.stringify(['teloa_artifact_publication_rules',['owner_id','rule_id','version'],'teloa_artifact_publication_rule_versions',['owner_id','rule_id','version']]),
  JSON.stringify(['teloa_artifact_publication_jobs',['owner_id','rule_id','rule_version'],'teloa_artifact_publication_rule_versions',['owner_id','rule_id','version']])
 ])
 if(foreignKeys.length!==expected.size||foreignKeys.some(row=>row.nspname!=='public'||!expected.delete(JSON.stringify([row.relname,row.columns,row.target,row.target_columns]))||row.confdeltype!=='a'||row.confupdtype!=='a'||row.condeferrable||!row.convalidated||row.confmatchtype!=='s'))throw new WorkError('teloa/dependency-unavailable','发布规则存在尚未适配的数据库引用。')
 const required=[
  ...teamPurgePublicationRuleAdapters.map(([table])=>({relation:table,name:'teloa_publication_rule_storage_guard',type:23,fn:'teloa_guard_publication_rule_storage'})),
  {relation:'teloa_artifact_publication_rule_lifecycle',name:'teloa_publication_rule_lifecycle_guard',type:31,fn:'teloa_guard_publication_rule_lifecycle'},
  {relation:'teloa_artifact_publication_rules',name:'teloa_artifact_publication_rule_head_delete',type:11,fn:'teloa_protect_artifact_publication_rule_history'},
  {relation:'teloa_artifact_publication_rule_versions',name:'teloa_artifact_publication_rule_history_immutable',type:27,fn:'teloa_protect_artifact_publication_rule_history'},
  {relation:'teloa_artifact_publication_rule_commands',name:'teloa_artifact_publication_rule_commands_immutable',type:27,fn:'teloa_protect_artifact_publication_rule_history'}
 ]
 const triggers=(await db.query(`select c.relname,t.tgname,t.tgenabled,t.tgtype,p.proname,pn.nspname from pg_trigger t
  join pg_class c on c.oid=t.tgrelid join pg_namespace n on n.oid=c.relnamespace join pg_proc p on p.oid=t.tgfoid join pg_namespace pn on pn.oid=p.pronamespace
  join jsonb_to_recordset($1::jsonb) wanted(relation text,name text) on c.relname=wanted.relation and t.tgname=wanted.name
  where n.nspname='public' and not t.tgisinternal`,[JSON.stringify(required)])).rows
 check();const byKey=new Map(required.map(row=>[row.relation+':'+row.name,row]))
 if(triggers.length!==required.length||triggers.some(row=>{const expected=byKey.get(row.relname+':'+row.tgname);return row.tgenabled!=='O'||row.nspname!=='public'||row.tgtype!==expected?.type||row.proname!==expected?.fn}))throw new WorkError('teloa/dependency-unavailable','发布规则的并发引用与永久清除保护未就绪。')
}
