import type {Pool} from 'pg'
/** 仅用于升级夹具：移除旧实现尚未记录的输入来源，正文、回执和原时间保持不变。 */
export async function legacyRoleMemoryInputs(pool:Pool,owner:string,ids:readonly string[]){
 await pool.query('alter table teloa_role_memory_source_snapshots disable trigger teloa_role_memory_sources_immutable; alter table teloa_role_memory_input_sources disable trigger teloa_role_memory_inputs_immutable; alter table teloa_role_memory_input_backfills disable trigger teloa_role_memory_input_backfills_immutable')
 try{
  await pool.query("update teloa_role_memory_source_snapshots set provenance=provenance-'resources' where owner_id=$1 and memory_id=any($2::uuid[])",[owner,ids])
  await pool.query("update teloa_role_memory_input_sources set provenance=provenance-'resources' where owner_id=$1 and memory_id=any($2::uuid[])",[owner,ids])
  await pool.query('delete from teloa_role_memory_input_backfills where owner_id=$1 and memory_id=any($2::uuid[])',[owner,ids])
 }finally{await pool.query('alter table teloa_role_memory_source_snapshots enable trigger teloa_role_memory_sources_immutable; alter table teloa_role_memory_input_sources enable trigger teloa_role_memory_inputs_immutable; alter table teloa_role_memory_input_backfills enable trigger teloa_role_memory_input_backfills_immutable')}
}
