import type {PoolClient} from 'pg'
import {WorkError,type BusinessRecordCollection,type BusinessRecordList} from '@teloa/contract'
import {recordInputGeneration} from './business-record-input-backfill.ts'

const invalid=()=>new WorkError('teloa/invalid-input','记录分页与当前范围或筛选不一致，请重新读取。')
export function businessRecordListPosition(input:BusinessRecordList,owner:string,basis:string|null):string{
 if(input.cursor===undefined)return ''
 let value:unknown
 try{value=JSON.parse(Buffer.from(input.cursor,'base64url').toString('utf8'))}catch{throw invalid()}
 if(!Array.isArray(value)||value[1]!==owner||value[2]!==input.scope||value[3]!==input.type||typeof value[4]!=='string'||!value[4]||value[4].length>200)throw invalid()
 if(value[0]==='teloa.local-records/v1'&&value.length===5&&input.collection===undefined&&!input.archived)return value[4]
 if(value[0]!=='teloa.records/v2'||value.length!==8||value[5]!==(input.collection??null)||value[6]!==!!input.archived)throw invalid()
 if(value[7]!==basis)throw new WorkError('teloa/conflict','采集来源已经变化，请刷新列表后继续。',{reason:'record-collection-changed'})
 return value[4]
}
export function businessRecordListCursor(input:BusinessRecordList,owner:string,basis:string|null,position:string):string{
 return Buffer.from(JSON.stringify(['teloa.records/v2',owner,input.scope,input.type,position,input.collection??null,!!input.archived,basis])).toString('base64url')
}
export type BusinessRecordListRow={object_id:string;object_version:number;source_id:string;snapshot_hash:string;snapshot:unknown;source_restricted:boolean;provenance:unknown;first_seen_at:Date;input_origin:unknown;input_provenance:unknown;input_hash:unknown;head_version:number|null;head_source:string|null;created_at:Date|null;collection:BusinessRecordCollection}
/** 来源、归档与 keyset 在 SQL 内筛选，一次最多取一页加一条；不逐行读 head/最高版本。 */
export async function businessRecordListRows(db:PoolClient,owner:string,input:BusinessRecordList,after:string,current:Array<{mappingId:string;generation:number}>,projectId?:string|null):Promise<BusinessRecordListRow[]>{
 const known=input.baseline?`
  select object_id from teloa_business_sync_baseline_objects where owner_id=$1 and scope_id=$2 and object_type=$3 and object_id>$4 and mapping_id=$11 and generation=$12`:`
  select object_id from teloa_business_record_heads where owner_id=$1 and scope_id=$2 and object_type=$3 and object_id>$4
  union all select m.object_id from teloa_business_sync_object_ids m where m.owner_id=$1 and m.scope_id=$2 and m.object_type=$3 and m.object_id>$4
   and not exists(select 1 from teloa_business_record_heads h where h.owner_id=m.owner_id and h.scope_id=m.scope_id and h.object_type=m.object_type and h.object_id=m.object_id)`
 const selected=input.baseline?[input.baseline.mappingId,input.baseline.generation]:[]
 return (await db.query(`with known as (${known}), current_baselines as (select * from jsonb_to_recordset($7::jsonb) as b("mappingId" text,generation bigint))
 select k.object_id,s.object_version,s.source_id,s.snapshot_hash,s.snapshot,s.source_restricted,s.first_seen_at,p.provenance,b.origin input_origin,b.provenance input_provenance,b.snapshot_hash input_hash,h.current_version as head_version,h.source_id as head_source,h.created_at,c.collection
 from known k
 left join teloa_business_record_heads h on h.owner_id=$1 and h.scope_id=$2 and h.object_type=$3 and h.object_id=k.object_id
 left join lateral(select * from teloa_business_object_snapshots s where s.owner_id=$1 and s.scope_id=$2 and s.object_type=$3 and s.object_id=k.object_id order by object_version desc limit 1) s on true
 left join teloa_business_record_source_snapshots p on p.owner_id=s.owner_id and p.scope_id=s.scope_id and p.object_type=s.object_type and p.object_id=s.object_id and p.object_version=s.object_version
 left join teloa_business_record_input_backfills b on b.owner_id=s.owner_id and b.scope_id=s.scope_id and b.object_type=s.object_type and b.object_id=s.object_id and b.object_version=s.object_version and b.generation=${recordInputGeneration}
 cross join lateral(select case when h.object_id is not null then 'local'
  when exists(select 1 from teloa_business_sync_baseline_objects o join current_baselines b on b."mappingId"=o.mapping_id and b.generation=o.generation
   where o.owner_id=$1 and o.scope_id=$2 and o.object_type=$3 and o.object_id=k.object_id) then 'current'
  when exists(select 1 from teloa_business_sync_baseline_objects o where o.owner_id=$1 and o.scope_id=$2 and o.object_type=$3 and o.object_id=k.object_id) then 'previous'
  else 'unclassified' end as collection) c
 where ($5::text is null or $5='all' or c.collection=$5)
  and (s.object_version is null or (s.snapshot ? 'deletedAt')=$6::boolean)
  and ($9::boolean or not s.source_restricted or (b.origin is not null and b.provenance is not null
   and (coalesce(p.provenance->'projects','[]'::jsonb)='[]'::jsonb or ($10::text is not null and p.provenance->'projects' @> jsonb_build_array(jsonb_build_object('projectId',$10::text))))
   and (b.provenance->'projects'='[]'::jsonb or ($10::text is not null and b.provenance->'projects' @> jsonb_build_array(jsonb_build_object('projectId',$10::text))))))
 order by k.object_id limit $8`,[owner,input.scope,input.type,after,input.collection??null,!!input.archived,JSON.stringify(current),input.limit+1,projectId===undefined,projectId??null,...selected])).rows as BusinessRecordListRow[]
}
