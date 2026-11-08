import {WorkError,type TeamConfigurationPackageInstance,type TeamConfigurationPackageInstanceKind} from '@teloa/contract'
import {industryInstanceMapping} from './industry-instance-identity.ts'

export const teamConfigurationInstanceTables=[
 {kind:'data-source',table:'teloa_industry_data_source_instances',refs:'teloa_team_configuration_data_source_refs'},
 {kind:'execution-tool',table:'teloa_industry_execution_tool_instances',refs:'teloa_team_configuration_execution_tool_refs'},
 {kind:'mcp',table:'teloa_industry_mcp_instances',refs:'teloa_team_configuration_mcp_refs'},
 {kind:'plugin',table:'teloa_industry_plugin_instances',refs:'teloa_team_configuration_plugin_refs'},
] as const
const corrupt=()=>new WorkError('teloa/storage-corrupt','团队包内实例与固定采用来源不一致。')
/** 当前加载项解析到实际沿用实例，原加载作为来源核验；不读取代码、密钥或远端状态。 */
export const teamConfigurationPackageInstancesProjection=`(select coalesce(jsonb_agg(value),'[]'::jsonb) from (${teamConfigurationInstanceTables.map(({kind,table})=>`
 select jsonb_build_object('kind','${kind}','loadId',l.id,'itemInstanceId',i.instance_id,'value',to_jsonb(x),'sourceLoad',jsonb_build_object('id',s.id,'ownerId',s.owner_id,'scope',s.scope,'contentId',s.content_id,'contentHash',s.content_hash),'sourceItem',jsonb_build_object('id',si.instance_id,'loadId',si.load_id,'localId',si.local_id,'version',si.version,'kind',si.kind)) value
 from teloa_industry_loads l join teloa_industry_load_items i on i.load_id=l.id and i.kind='${kind}' and i.status<>'skipped'
 join ${table} x on x.item_instance_id=coalesce(i.carried_from,i.instance_id)
 left join teloa_industry_loads s on s.id=x.load_id left join teloa_industry_load_items si on si.instance_id=x.item_instance_id
 where l.owner_id=$1 and l.scope=$2 and l.status='active'`).join(' union all ')} ) actual_instances)`

export function readTeamConfigurationPackageInstancesProjection(value:Record<string,any>[],owner:string,scope:string):TeamConfigurationPackageInstance[]{
 try{return value.map(entry=>{
  const r=entry.value,s=entry.sourceLoad,i=entry.sourceItem,source={loadId:r.load_id,itemInstanceId:r.item_instance_id,itemLocalId:r.item_local_id,contentId:r.content_id,contentHash:r.content_hash,itemVersion:r.item_version}
  if(r.owner_id!==owner||r.scope!==scope||s.ownerId!==owner||s.scope!==scope||s.id!==source.loadId||s.contentId!==source.contentId||s.contentHash!==source.contentHash||i.id!==source.itemInstanceId||i.loadId!==source.loadId||i.localId!==source.itemLocalId||i.version!==source.itemVersion||i.kind!==entry.kind)throw corrupt()
  if(r.mapping_digest!==industryInstanceMapping({id:r.id,ownerId:owner,...source,scope}))throw corrupt()
  const base={loadId:entry.loadId,itemInstanceId:entry.itemInstanceId,instanceId:r.id,source,kind:entry.kind as TeamConfigurationPackageInstanceKind}
  if(entry.kind==='plugin')return {...base,kind:'plugin',definition:r.definition,definitionHash:r.definition_hash,installationId:r.installation_id}
  if(r.binding===null){if(r.binding_hash!==null)throw corrupt();return {...base,kind:entry.kind,binding:null}}
  if(r.binding_hash!==r.binding.definitionHash)throw corrupt()
  const binding={...r.binding},stamp=entry.kind==='data-source'?'probedAt':entry.kind==='mcp'?'observedAt':null
  if(stamp){if(typeof binding[stamp]!=='string'||!Number.isFinite(Date.parse(binding[stamp])))throw corrupt();delete binding[stamp]}
  return {...base,kind:entry.kind,binding}
 })}catch{throw corrupt()}
}
