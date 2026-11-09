import type {Pool,PoolClient} from 'pg'
import {WorkError,businessObjectReference,readBusinessRecordSnapshot,type BusinessObjectReference,type BusinessObjectSnapshot,type BusinessChangeSet} from '@teloa/contract'
import {businessObjectSnapshotHash,readBusinessObjectSnapshot} from './business-data.ts'
import {businessRecordInputOrigins,recordInputKey,inheritBusinessRecordInputBackfill} from './business-record-input-backfill.ts'
import {BusinessRecordSourceService} from './business-record-provenance.ts'
import {businessChangeSourceHash,readFixedSource} from './business-change-sources.ts'
import type {ArtifactProvenance} from './artifact-provenance.ts'
import type {MemoryInputHistory} from './role-memory-input-backfill.ts'

/** 仅宿主可传入已配对的原生成功调用；不是浏览器/模型可声明的来源或授权。 */
export type BusinessHistoryInput=({kind:'record';reference:BusinessObjectReference;snapshot?:BusinessObjectSnapshot}|{kind:'change';document:BusinessChangeSet})&{readAt:string}
const unavailable=()=>new WorkError('teloa/source-unavailable','旧业务工具结果的固定版本或读取依据无法核验，历史仍保留。')
const time=(value:string)=>{const n=Date.parse(value);if(!Number.isFinite(n)||new Date(n).toISOString()!==value)throw unavailable();return n}
const empty=():ArtifactProvenance=>({projects:[],parents:[]})
/** 当前重放作为一次新的消费登记；不冒称已补全旧输出在生成当时的全部输入。 */
export async function bindBusinessHistoryInputs(pool:Pool,db:PoolClient,owner:string,sessionId:string,inputs:readonly BusinessHistoryInput[],now:string):Promise<number>{
 if(!inputs.length)return 0
 if(inputs.length>4096)throw unavailable()
 const records=new Map<string,Extract<BusinessHistoryInput,{kind:'record'}>>(),changes=new Map<string,Extract<BusinessHistoryInput,{kind:'change'}>>()
 const timestamp=time(now)
 for(const input of inputs){
  if(time(input.readAt)>timestamp)throw unavailable()
  if(input.kind==='record'){
   const ref=businessObjectReference(input.reference),key=recordInputKey(ref)
   if(input.snapshot){
    const {snapshotHash,...body}=readBusinessRecordSnapshot(input.snapshot,ref.scope)
    if(recordInputKey(input.snapshot)!==key||snapshotHash!==ref.snapshotHash||businessObjectSnapshotHash(readBusinessObjectSnapshot(body,ref.scope))!==snapshotHash)throw unavailable()
   }
   const previous=records.get(key)
   if(previous&&previous.reference.snapshotHash!==ref.snapshotHash)throw unavailable()
   if(!previous||input.readAt<previous.readAt)records.set(key,{...input,reference:ref})
  }else if(input.kind==='change'){
   const d=input.document
   if(!d||d.schema!=='teloa.business-change-set/v1'||!['draft','awaiting-approval','applied','rejected','stale'].includes(d.state)||!Number.isSafeInteger(d.revision)||d.revision<1||time(d.createdAt)>time(d.updatedAt)||time(d.updatedAt)>time(input.readAt))throw unavailable()
   const key=JSON.stringify([d.id,d.revision,d.state==='applied'?'applied':'definition']),previous=changes.get(key)
   if(previous&&businessChangeSourceHash(previous.document)!==businessChangeSourceHash(d))throw unavailable()
   if(!previous||input.readAt<previous.readAt)changes.set(key,input)
  }else throw unavailable()
 }
 const service=new BusinessRecordSourceService(pool,()=>now),authorized=new Map<string,WorkError|null>(),history:MemoryInputHistory={active:new Set(),sources:new Map()},bindings:Array<{reference:BusinessObjectReference;source:ArtifactProvenance}>=[]
 const origins=await businessRecordInputOrigins(db,owner,[...records.values()].map(input=>input.reference))
 for(const [key,input] of records){
  const origin=origins.get(key)
  if(!origin||origin.snapshot_hash!==input.reference.snapshotHash)throw unavailable()
  const source=await inheritBusinessRecordInputBackfill(db,owner,origin,empty(),history,new Date(input.readAt))
  await service.authorizeInput(db,{ownerId:owner,scopeIds:[input.reference.scope],sessionId},input.reference,source,authorized)
  bindings.push({reference:input.reference,source})
 }
 await service.bindInputs(db,{ownerId:owner,scopeIds:[],sessionId},bindings)
 if(changes.size){
  const wanted=[...changes.values()].map(({document:d})=>({id:d.id,revision:d.revision,phase:d.state==='applied'?'applied':'definition'}))
  const fixed=new Map((await db.query(`select s.* from jsonb_to_recordset($2::jsonb) as wanted(id text,revision integer,phase text)
   join teloa_business_change_source_snapshots s on s.owner_id=$1 and s.change_id=wanted.id and s.revision=wanted.revision and s.phase=wanted.phase`,[owner,JSON.stringify(wanted)])).rows.map(row=>[JSON.stringify([row.change_id,row.revision,row.phase]),row]))
  const values=[]
  for(const [key,{document}] of changes){
   const row=fixed.get(key);if(!row)throw unavailable()
   const source=readFixedSource(document,row)
   await service.authorizeInput(db,{ownerId:owner,scopeIds:[document.scope],sessionId},{kind:'business-change',scope:document.scope,id:document.id},source,authorized)
   values.push({id:document.id,revision:document.revision,phase:document.state==='applied'?'applied':'definition',hash:businessChangeSourceHash(document),provenance:source})
  }
  await db.query(`insert into teloa_business_change_input_versions
   select $1,$2,x.id,x.revision,x.phase,x.hash,x.provenance,$4::timestamptz
   from jsonb_to_recordset($3::jsonb) as x(id text,revision integer,phase text,hash text,provenance jsonb) on conflict do nothing`,[owner,sessionId,JSON.stringify(values),now])
 }
 return records.size+changes.size
}
