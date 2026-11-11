import type {PoolClient} from 'pg'
import {WorkError,roleSupportsScope,type DigitalRole} from '@teloa/contract'
import {teamConfigurationInstanceTables} from './team-configuration-package-instances.ts'

type Kind=typeof teamConfigurationInstanceTables[number]['kind']
export type IndustryConnectionReadiness='ready'|'configuration'|'permission'|'unavailable'
export type RoleIndustryConnectionReadiness=(db:PoolClient,owner:string,kind:Kind,itemInstanceId:string,scope:string,role:DigitalRole,signal:AbortSignal)=>Promise<IndustryConnectionReadiness>

const labels={plugin:'平台扩展','data-source':'数据源','execution-tool':'执行工具',mcp:'MCP 连接'}
const messages={configuration:'请完成登记、连接或启用。',permission:'请为该员工授予声明的工具。',unavailable:'当前运行状态未通过核验。'}

/** 加载在员工行之前锁定；沿用项核对原实例，当前包关系决定是否必需。 */
export async function assertRoleIndustryConnectionsReady(db:PoolClient,owner:string,role:DigitalRole,loadIds:readonly string[],verify?:RoleIndustryConnectionReadiness){
 if(!loadIds.length)return
 const dependencies=(await db.query<{load_id:string;scope:string;item_id:string;source_item_id:string;kind:Kind;title:string;status:string}>(`select distinct l.id load_id,l.scope,i.instance_id item_id,
   coalesce(i.carried_from,i.instance_id) source_item_id,i.kind,i.title,i.status
  from teloa_industry_loads l
  join teloa_market_contents c on c.owner_id=l.owner_id and c.id=l.content_id and c.metadata->>'format'='teloa.business-package/v5'
  join teloa_industry_load_items ri on ri.load_id=l.id and ri.kind='role'
  join teloa_industry_role_instances r on r.owner_id=l.owner_id and r.item_instance_id=coalesce(ri.carried_from,ri.instance_id)
  join teloa_industry_load_items i on i.load_id=l.id and i.kind=any($4::text[]) and i.required
  where l.owner_id=$1 and l.id=any($2::uuid[]) and l.status='active' and r.role_id=$3 and r.phase in ('prepared','needs-recovery')
  and l.relations @> jsonb_build_array(jsonb_build_object('kind','role-connection','from',ri.instance_id::text,'to',i.instance_id::text))
  order by source_item_id,load_id,item_id`,[owner,loadIds,role.id,teamConfigurationInstanceTables.map(entry=>entry.kind)])).rows
 const checked=new Map<string,IndustryConnectionReadiness>()
 const signal=AbortSignal.timeout(30000)
 for(const item of dependencies){
  let state:IndustryConnectionReadiness='configuration'
  if(item.status!=='skipped'&&item.status!=='detached'&&roleSupportsScope(role.scopes,item.scope)){
   const key=item.scope+':'+item.source_item_id
   try{state=checked.get(key)??(verify?await verify(db,owner,item.kind,item.source_item_id,item.scope,role,signal):'unavailable')}
   catch(error){if(signal.aborted||error instanceof WorkError&&['teloa/dependency-unavailable','teloa/source-unavailable','teloa/unavailable'].includes(error.code))state='unavailable';else throw error}
   checked.set(key,state)
  }
  if(state!=='ready')throw new WorkError('teloa/dependency-unavailable',`员工「${role.name}」的必需${labels[item.kind]}「${item.title}」尚未就绪。${messages[state]}`,{reason:'role-industry-connection-'+state,roleId:role.id,loadId:item.load_id,itemInstanceId:item.item_id,kind:item.kind,title:item.title})
 }
}
