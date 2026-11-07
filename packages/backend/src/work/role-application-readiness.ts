import {createHash} from 'node:crypto'
import type {PoolClient} from 'pg'
import {WorkError,applicationKey,applicationOperationGrants,applicationGrantRule,readApplicationConnection,type ApplicationDefinition,type ApplicationSubject} from '@teloa/contract'
import {readMarketApplicationResource,type MarketContentStore} from '../market/content-store.ts'
import {validateApplicationGrants} from './application-access.ts'
import {readRoleToolGrant} from './role-tool-grants.ts'

type Market=Pick<MarketContentStore,'getInTransaction'>
async function definition(db:PoolClient,owner:string,row:Record<string,unknown>,market:Market):Promise<ApplicationDefinition>{
 const content=await market.getInTransaction(db,{ownerId:owner,kind:'human'},{contentId:row.content_id},true)
 if(content.hash!==row.content_hash)throw new WorkError('teloa/source-unavailable','员工应用依赖的固定来源已变化。')
 const ref=content.references.find(value=>value.resourceId===row.local_id)
 const source=ref?await market.getInTransaction(db,{ownerId:owner,kind:'human'},{contentId:ref.sourceContentId},true):content
 return readMarketApplicationResource(source,ref?.sourceResourceId??String(row.local_id))
}
async function readiness(db:PoolClient,owner:string,subject:ApplicationSubject,app:ApplicationDefinition):Promise<string|undefined>{
 if(!(await db.query("select to_regclass('teloa_application_connections') is not null present")).rows[0]?.present)return undefined
 let rules
 if(subject.kind==='employee'){
  const latest=(await db.query('select * from teloa_role_tool_grants where role_id=$1 order by role_version desc limit 1',[subject.id])).rows[0],grant=latest?readRoleToolGrant(latest):undefined
  rules=grant?.state==='active'?grant.rules:[]
 }else{const row=(await db.query('select value from teloa_application_owner_permissions where owner_id=$1',[owner])).rows[0];rules=row?.value?.length?[applicationGrantRule(row.value)]:[]}
 const grants=applicationOperationGrants(rules).filter(value=>value.application===applicationKey(app)),valid:typeof grants=[]
 for(const grant of grants){
  const row=(await db.query('select value from teloa_application_connections where owner_id=$1 and id=$2 for share',[owner,grant.connectionId])).rows[0]
  if(!row)continue;const c=readApplicationConnection(row.value)
  if(c.definition.version!==app.version||JSON.stringify(c.definition)!==JSON.stringify(app))continue
  try{await validateApplicationGrants(db,owner,subject,[applicationGrantRule([grant])]);valid.push(grant)}catch(error){if(error instanceof WorkError&&['teloa/dependency-unavailable','teloa/forbidden'].includes(error.code))continue;throw error}
 }
 if(!valid.length)return undefined
 const key=subject.kind==='owner'?'owner':subject.kind+':'+subject.id,preferred=(await db.query('select value from teloa_application_defaults where owner_id=$1 and subject_key=$2 and application=$3',[owner,key,applicationKey(app)])).rows[0]?.value,ids=[...new Set(valid.map(value=>value.connectionId))]
 if(preferred?!ids.includes(preferred.connectionId):ids.length!==1)return undefined
 if(app.capabilities.kind==='mcp'&&app.capabilities.requiredTools.some(name=>!valid.some(grant=>grant.connectionId===(preferred?.connectionId??ids[0])&&grant.operation===name)))return undefined
 const selected=preferred?.connectionId??ids[0],facts=(await db.query('select c.value connection,b.value binding,k.value credential from teloa_application_connections c join teloa_application_bindings b on b.owner_id=c.owner_id and b.connection_id=c.id left join teloa_application_credentials k on k.owner_id=b.owner_id and k.id=(b.value->>\'credentialId\')::uuid where c.owner_id=$1 and c.id=$2 and b.subject_key=$3',[owner,selected,key])).rows
 return createHash('sha256').update(JSON.stringify({subject,valid,preferred,facts})).digest('hex')
}
/** 必需应用使用真实固定版本、绑定及员工许可就绪；安装定义本身不代表可调用。 */
export async function assertRoleApplicationsReady(db:PoolClient,owner:string,roleId:string,market:Market):Promise<void>{
 if(!(await db.query("select to_regclass('teloa_industry_role_instances') is not null installed")).rows[0]?.installed)return
 const rows=(await db.query(`select i.instance_id,i.kind,i.title,i.required,i.local_id,l.content_id,l.content_hash from teloa_industry_role_instances r
  cross join lateral jsonb_array_elements(r.declarations) d
  left join teloa_industry_load_items i on i.instance_id::text=d->>'itemInstanceId'
  left join teloa_industry_loads l on l.id=i.load_id and l.owner_id=r.owner_id
  where r.owner_id=$1 and r.role_id=$2 and d->>'kind'='application'`,[owner,roleId])).rows
 for(const row of rows){
  if(!row.instance_id||row.kind!=='application'||typeof row.required!=='boolean')throw new WorkError('teloa/storage-corrupt','员工应用依赖记录不完整，不能确认就绪。')
  if(row.required&&!await readiness(db,owner,{kind:'employee',id:roleId},await definition(db,owner,row,market)))throw new WorkError('teloa/dependency-unavailable','请先完成员工必需应用的连接、身份绑定与工具授权：'+row.title,{reason:'application-access-unconfigured',roleId,itemInstanceId:row.instance_id})
 }
}
export async function applicationReadinessForLoad(db:PoolClient,owner:string,loadId:string,market:Market):Promise<Record<string,{ready:boolean;fingerprint:string}>>{
 const items=(await db.query("select i.*,l.content_id,l.content_hash from teloa_industry_loads l join teloa_industry_load_items i on i.load_id=l.id where l.owner_id=$1 and l.id=$2 and i.kind='application'",[owner,loadId])).rows,result:Record<string,{ready:boolean;fingerprint:string}>={}
 for(const item of items){
  const app=await definition(db,owner,item,market),roles=(await db.query("select r.role_id from teloa_industry_role_instances r where r.owner_id=$1 and exists(select 1 from jsonb_array_elements(r.declarations) d where d->>'kind'='application' and d->>'itemInstanceId'=$2)",[owner,item.instance_id])).rows
  const subjects:ApplicationSubject[]=roles.length?roles.map(row=>({kind:'employee',id:row.role_id})):[{kind:'owner'}],hashes=[]
  for(const subject of subjects)hashes.push(await readiness(db,owner,subject,app))
  result[item.instance_id]={ready:hashes.every(Boolean),fingerprint:createHash('sha256').update(JSON.stringify(hashes)).digest('hex')}
 }
 return result
}
