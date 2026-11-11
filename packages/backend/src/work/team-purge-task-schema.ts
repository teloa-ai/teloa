import type {PoolClient} from 'pg'
import {teamPurgeTaskAdapters,teamPurgeTaskDependencies,teamPurgeTaskForeignKeys} from './team-purge-task-adapters.ts'

/** 原表主键及全部入站 FK 必须与适配器一致；新增依赖或 CASCADE 不会被静默接收。 */
export async function taskPurgeSchema(db:PoolClient,check:()=>void):Promise<boolean>{
 const all=new Map([...teamPurgeTaskAdapters,...teamPurgeTaskDependencies].map(adapter=>[adapter.table,adapter.keys]))
 const keys=(await db.query(`select c.relname,array(select a.attname::text from unnest(pk.conkey) with ordinality k(attnum,ord) join pg_attribute a on a.attrelid=c.oid and a.attnum=k.attnum order by k.ord) columns
  from pg_class c join pg_namespace n on n.oid=c.relnamespace join pg_constraint pk on pk.conrelid=c.oid and pk.contype='p' where n.nspname='public' and c.relname=any($1::text[])`,[[...all.keys()]])).rows
 check();if(keys.length!==all.size||keys.some(row=>JSON.stringify(row.columns)!==JSON.stringify(all.get(row.relname))))return false
 const declared=new Set([...teamPurgeTaskAdapters,...teamPurgeTaskDependencies].flatMap(adapter=>/^t\.(?:task_id|root_task_id)$/.test(adapter.task)?[adapter.table+':'+adapter.task.slice(2)]:[]))
 const columns=(await db.query(`select c.relname,a.attname from pg_class c join pg_namespace n on n.oid=c.relnamespace join pg_attribute a on a.attrelid=c.oid
  where n.nspname='public' and c.relkind in ('r','p') and not a.attisdropped and a.attnum>0 and a.attname in ('task_id','root_task_id')`)).rows
 check();if(columns.length!==declared.size||columns.some(row=>!declared.delete(row.relname+':'+row.attname)))return false
 const fks=(await db.query(`select n.nspname,c.relname,target.relname target,fk.confdeltype,fk.confupdtype,fk.condeferrable,fk.convalidated,fk.confmatchtype,
  array(select a.attname::text from unnest(fk.conkey) with ordinality k(attnum,ord) join pg_attribute a on a.attrelid=c.oid and a.attnum=k.attnum order by k.ord) columns,
  array(select a.attname::text from unnest(fk.confkey) with ordinality k(attnum,ord) join pg_attribute a on a.attrelid=target.oid and a.attnum=k.attnum order by k.ord) target_columns
  from pg_constraint fk join pg_class c on c.oid=fk.conrelid join pg_namespace n on n.oid=c.relnamespace join pg_class target on target.oid=fk.confrelid join pg_namespace tn on tn.oid=target.relnamespace
  where fk.contype='f' and tn.nspname='public' and target.relname=any($1::text[])`,[teamPurgeTaskAdapters.map(a=>a.table)])).rows
 check();const expected=new Set(teamPurgeTaskForeignKeys.map(fk=>JSON.stringify(fk)))
 return fks.length===expected.size&&fks.every(row=>row.nspname==='public'&&expected.delete(JSON.stringify([row.relname,row.columns,row.target,row.target_columns]))&&row.confdeltype==='a'&&row.confupdtype==='a'&&!row.condeferrable&&row.convalidated&&row.confmatchtype==='s')
}

