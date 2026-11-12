import {createHash} from 'node:crypto'
import type {PoolClient} from 'pg'
import {WorkError,readBusinessActionDefinition,type BusinessActionDefinition,type BusinessActionRecord} from '@teloa/contract'
import type {BusinessDefinitionBundleVersioned,BusinessObjectTypeRecordVersioned} from './business-definition-source.ts'

export function assertBusinessActionObject(action:BusinessActionDefinition,object:BusinessObjectTypeRecordVersioned|undefined){
 if(!object||object.definition.id!==action.objectType)throw new WorkError('teloa/conflict','所选业务缺少动作使用的对象类型：'+action.objectType+'。',
  {reason:'business-action-object-dependency',action:action.title,objectType:action.objectType})
 const inputs=action.target.kind==='execution-tool'?[...action.inputs,action.target.targetFrom]:action.inputs
 const missing=inputs.find(input=>input.from==='field'&&!object.definition.fields.some(field=>field.name===input.field))
 if(missing?.from==='field')throw new WorkError('teloa/conflict','业务动作需要对象字段：'+missing.field+'。',
  {reason:'business-action-object-dependency',action:action.title,objectType:action.objectType,field:missing.field})
}

export function assertStandaloneBusinessActionDependencies(actions:readonly BusinessActionRecord[],bundles:readonly BusinessDefinitionBundleVersioned[]){
 const objects=new Map(bundles.flatMap(bundle=>bundle.objectTypes.map(record=>[record.definition.id,record] as const)))
 const packaged=new Set(bundles.flatMap(bundle=>bundle.actions.map(record=>record.definition.id)))
 for(const {definition} of actions){
  if(packaged.has(definition.id))throw new WorkError('teloa/conflict','业务动作标识与所选包内动作冲突。')
  assertBusinessActionObject(definition,objects.get(definition.objectType))
 }
}

/** 目录读取当前采用。配置恢复可用已核对的候选加载检查同一固定定义。 */
export async function readStandaloneBusinessActions(db:PoolClient,owner:string,scope:string,id?:string,loadIds?:readonly string[]):Promise<BusinessActionRecord[]>{
 if(loadIds?.length===0)return []
 const {rows}=await db.query(`select l.id load_id,l.content_hash,i.local_id,i.version,c.metadata->>'scope' fixed_scope,
  c.metadata->>'format' format,f.file_hash,f.bytes
  from teloa_industry_loads l join teloa_industry_load_items i on i.load_id=l.id and i.local_id=l.standalone_resource_id
  left join teloa_market_contents c on c.owner_id=l.owner_id and c.id=l.content_id and c.content_hash=l.content_hash
  left join lateral jsonb_array_elements(c.provides) p(value) on p.value->>'resourceId'=i.local_id
   and p.value->>'kind'=i.kind and p.value->>'version'=i.version
  left join teloa_market_files f on f.content_id=c.id and f.path=p.value->>'path'
  where l.owner_id=$1 and l.scope=$2 and ${loadIds?'l.id=any($4::uuid[])':"l.status='active'"} and i.kind='business-action' and i.status='pending-adapter'
   and ($3::text is null or i.local_id=$3)
  order by i.local_id,l.id`,[owner,scope,id??null,...(loadIds?[loadIds]:[])])
 const seen=new Set<string>()
 return rows.map(row=>{
  if(seen.has(row.local_id))throw new WorkError('teloa/conflict','此业务中有多个同标识的独立动作，请核对采用记录。')
  seen.add(row.local_id)
  try{
   if(row.format!=='teloa.business-package/v5'||row.fixed_scope!==scope||!Buffer.isBuffer(row.bytes)||row.bytes.length>128*1024||
    createHash('sha256').update(row.bytes).digest('hex')!==row.file_hash)throw Error()
   const original=readBusinessActionDefinition(JSON.parse(new TextDecoder('utf-8',{fatal:true,ignoreBOM:true}).decode(row.bytes)))
   if(original.id!==row.local_id||original.version!==row.version)throw Error()
   const definition={...original,domain:scope},definitionHash=createHash('sha256').update(JSON.stringify([scope,row.local_id,row.version,row.content_hash,row.file_hash])).digest('hex')
   return {definition,source:{loadId:row.load_id,scope,localId:row.local_id,version:row.version,contentHash:row.content_hash,fileHash:row.file_hash,definitionHash,origin:'template' as const}}
  }catch{throw new WorkError('teloa/source-unavailable','业务动作的固定定义与当前采用记录不一致。')}
 })
}
