import type {Pool} from 'pg'
/** 先经真实服务准备/读取，再还原旧版只登记首次修订读取、没有阶段快照的存储。 */
export async function legacyBusinessChangeInputs(pool:Pool,owner:string,ids:string[]){
 const tables=['teloa_business_change_input_versions','teloa_business_change_source_snapshots']
 for(const table of tables)await pool.query('alter table '+table+' disable trigger '+table+'_immutable')
 try{
  await pool.query(`insert into teloa_business_change_input_sources
   select distinct on(owner_id,session_id,change_id,revision) owner_id,session_id,change_id,revision,provenance-'resources',created_at
   from teloa_business_change_input_versions where owner_id=$1 and change_id=any($2::text[]) order by owner_id,session_id,change_id,revision,created_at,phase desc on conflict do nothing`,[owner,ids])
  for(const table of tables)await pool.query('delete from '+table+' where owner_id=$1 and change_id=any($2::text[])',[owner,ids])
  await pool.query("update teloa_business_change_sets set provenance=provenance-'resources' where owner_id=$1 and id=any($2::text[])",[owner,ids])
  await pool.query("update teloa_business_change_requests set provenance=provenance-'resources' where owner_id=$1 and document->>'id'=any($2::text[])",[owner,ids])
 }finally{for(const table of tables)await pool.query('alter table '+table+' enable trigger '+table+'_immutable')}
}
