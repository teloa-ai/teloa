import {randomUUID} from 'node:crypto'
import type {Pool} from 'pg'
import * as api from '../src/index.ts'
import {identity} from './role-work-test-fixture.ts'
import {BusinessDefinitionSourceReader} from '../src/work/business-definition-source.ts'
export async function localInputRecords(f:{pool:Pool;owner:string}){
 const actor={ownerId:f.owner,scopeIds:[] as string[]},unavailable=async():Promise<never>=>{throw Error('不读取外部来源')}
 const drafts=new api.BusinessConfigurationDraftService(f.pool,identity),store=new api.BusinessConfigurationStore(f.pool)
 const definitions=new BusinessDefinitionSourceReader({get:unavailable,getInTransaction:unavailable},{get:unavailable,getInTransaction:unavailable,listInTransaction:async()=>({items:[],hasMore:false})},{activeSourceIds:unavailable},undefined,store)
 const configuration=new api.BusinessConfigurationService(f.pool,identity,{drafts,store,definitions,runtime:new api.BusinessRuntimeService(f.pool,identity),spaces:new api.BusinessSpaceService(f.pool,identity)}),preview=new api.BusinessConfigurationPreviewService(f.pool,drafts,definitions,identity)
 let draft=await drafts.begin(actor,{requestId:randomUUID(),title:'资料派生业务记录'})
 const definition={format:'teloa.business-object-type/v1',id:'ticket',version:'1.0.0',domain:draft.scope,title:'工单',unit:'条',lead:'核对来源',sourceId:draft.candidate.sources[0]!.sourceId,fields:[{name:'status',label:'状态',from:'状态',type:'text',required:true},{name:'related',label:'关联',from:'关联',type:'reference',referenceType:'ticket',required:false}]}
 draft=await drafts.revise(actor,{requestId:randomUUID(),draftId:draft.id,expectedRevision:draft.revision,patch:{upsertDefinitions:[{kind:'object-type',definition}],upsertPages:[{id:'records',title:'记录',kind:'records',objectType:'ticket',fields:['status'],allowCreate:true,allowEdit:true,allowArchive:true}],homePageId:'records'}})
 await configuration.apply(actor,{requestId:randomUUID(),draftId:draft.id,expectedRevision:draft.revision,expectedBaseVersion:0,previewReceipt:(await preview.preview(actor,{draftId:draft.id,expectedRevision:draft.revision})).receipt})
 actor.scopeIds=[draft.scope,'general']
 return {scope:draft.scope,actor,definitions,records:new api.BusinessRecordService(f.pool,identity,{definitions,warehouse:new api.BusinessWarehouseService(f.pool,identity),references:new api.BusinessSnapshotReferenceService(f.pool,identity)})}
}
/** 真实服务已经创建/读取记录；这里只还原旧版缺少资料元数据的存储。 */
export async function legacyBusinessRecordInputs(pool:Pool,owner:string,ids:string[]){
 const tables=['teloa_business_record_source_snapshots','teloa_business_record_input_sources','teloa_business_record_input_backfills']
 for(const table of tables)await pool.query('alter table '+table+' disable trigger '+table+'_immutable')
 try{
  for(const table of tables.slice(0,2))await pool.query('update '+table+" set provenance=provenance-'resources' where owner_id=$1 and object_id=any($2::text[])",[owner,ids])
  await pool.query('delete from teloa_business_record_input_backfills where owner_id=$1 and object_id=any($2::text[])',[owner,ids])
 }finally{for(const table of tables)await pool.query('alter table '+table+' enable trigger '+table+'_immutable')}
}
