import {selectApplicationRules} from './application-selections.ts'
import {packageApplicationStates,roleApplicationDependencies,applicationAdoptionHash} from './application-adoption-state.ts'
import {createHash} from 'node:crypto'
import type {PoolClient} from 'pg'
import {WorkError,applicationKey,applicationOperationGrants,applicationGrantRule,readApplicationConnection,applicationCallToolName,readApplicationPreparation,type ApplicationPreparation,type ApplicationPreparationCheck,type TaskToolArgumentRule,type ApplicationDefinition,type ApplicationSubject,type ApplicationTarget} from '@teloa/contract'
import type {MarketContentStore} from '../market/content-store.ts'
import {validateApplicationGrants} from './application-access.ts'
import {readRoleToolGrant} from './role-tool-grants.ts'
import {readApplicationPreparationFacts} from './application-preparation-fingerprint.ts'
import {applicationPreparationChecks} from './application-preparation.ts'

type Market=Pick<MarketContentStore,'getInTransaction'>
export async function applicationDefinitionReadiness(db:PoolClient,owner:string,subject:ApplicationSubject,app:ApplicationDefinition,targets:readonly ApplicationTarget[]=[]):Promise<string|undefined>{
 if(!(await db.query("select to_regclass('teloa_application_connections') is not null present")).rows[0]?.present)return undefined
 let rules
 if(subject.kind==='employee'){
  const latest=(await db.query('select * from teloa_role_tool_grants where role_id=$1 order by role_version desc limit 1',[subject.id])).rows[0],grant=latest?readRoleToolGrant(latest):undefined
  rules=await selectApplicationRules(db,owner,subject.id,grant?.state==='active'?grant.rules:[])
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
 const target=targets.find(t=>t.application===applicationKey(app))?.connectionId??preferred?.connectionId
 if(target?!ids.includes(target):ids.length!==1)return undefined
 if(app.capabilities.kind==='mcp'&&app.capabilities.requiredTools.some(name=>!valid.some(grant=>grant.connectionId===(target??ids[0])&&grant.operation===name)))return undefined
 const selected=target??ids[0],facts=(await db.query('select c.value connection,b.value binding,k.value credential from teloa_application_connections c join teloa_application_bindings b on b.owner_id=c.owner_id and b.connection_id=c.id left join teloa_application_credentials k on k.owner_id=b.owner_id and k.id=(b.value->>\'credentialId\')::uuid where c.owner_id=$1 and c.id=$2 and b.subject_key=$3',[owner,selected,key])).rows
 return createHash('sha256').update(JSON.stringify({subject,valid,preferred,facts})).digest('hex')
}
/** 必需应用使用真实固定版本、绑定及员工许可就绪；安装定义本身不代表可调用。 */
export async function assertRoleApplicationsReady(db:PoolClient,owner:string,roleId:string,market:Market):Promise<boolean>{
 let local=false
 for(const {required,state} of await roleApplicationDependencies(db,owner,[roleId],market))if(required){
  const app=state.current.definition
  if(!await applicationDefinitionReadiness(db,owner,{kind:'employee',id:roleId},app))throw new WorkError('teloa/dependency-unavailable','请先完成员工必需应用的连接、身份绑定与工具授权：'+state.title,{reason:'application-access-unconfigured',roleId,itemInstanceId:state.itemInstanceId})
  local ||= app.capabilities.kind==='mcp'&&app.capabilities.transport==='stdio'
 }
 return local
}
/** 新工作按实际采用的定义收窄已有许可；已准备运行不经过此步骤。 */
export async function prepareRoleApplicationRules(db:PoolClient,owner:string,roleId:string,rules:TaskToolArgumentRule[],market:Market,targets:readonly ApplicationTarget[]=[]):Promise<TaskToolArgumentRule[]>{
 const dependencies=await roleApplicationDependencies(db,owner,[roleId],market),wanted=new Map<string,string>()
 for(const {required,state} of dependencies){const key=applicationKey(state.current.definition),digest=applicationAdoptionHash(state.current.definition);if(wanted.has(key)&&wanted.get(key)!==digest)throw new WorkError('teloa/conflict','同一员工的应用依赖指向不同版本，请先明确采用。');wanted.set(key,digest);if(required&&!await applicationDefinitionReadiness(db,owner,{kind:'employee',id:roleId},state.current.definition,targets))throw new WorkError('teloa/dependency-unavailable','员工必需应用尚未就绪：'+state.title,{reason:'application-access-unconfigured',roleId,itemInstanceId:state.itemInstanceId})}
 if(!wanted.size)return rules
 const grants=applicationOperationGrants(rules),connections=new Map((await db.query('select id,value from teloa_application_connections where owner_id=$1 and id=any($2::uuid[])',[owner,[...new Set(grants.map(g=>g.connectionId))]])).rows.map(r=>[r.id,readApplicationConnection(r.value)]))
 const selected=grants.filter(g=>!wanted.has(g.application)||connections.has(g.connectionId)&&applicationAdoptionHash(connections.get(g.connectionId)!.definition)===wanted.get(g.application))
 return rules.flatMap(r=>r.name!==applicationCallToolName?[r]:selected.length?[applicationGrantRule(selected)]:[])
}
export async function applicationReadinessForLoad(db:PoolClient,owner:string,loadId:string,market:Market):Promise<Record<string,{ready:boolean;fingerprint:string;preparation?:ApplicationPreparation}>>{
 const items=(await db.query("select i.*,l.content_id,l.content_hash,l.status load_status from teloa_industry_loads l join teloa_industry_load_items i on i.load_id=l.id where l.owner_id=$1 and l.id=$2 and i.kind='application'",[owner,loadId])).rows,result:Record<string,{ready:boolean;fingerprint:string;preparation?:ApplicationPreparation}>={}
 const adopted=new Map((await packageApplicationStates(db,owner,[loadId],market)).map(s=>[s.itemInstanceId,s]))
 const related=(await db.query(`select link->>'to' item_instance_id,ri.instance_id,r.role_id,r.phase from teloa_industry_loads l
  cross join lateral jsonb_array_elements(l.relations) link
  join teloa_industry_load_items ri on ri.load_id=l.id and ri.kind='role' and ri.instance_id::text=link->>'from'
  left join teloa_industry_role_instances r on r.owner_id=l.owner_id and r.item_instance_id=coalesce(ri.carried_from,ri.instance_id)
  where l.owner_id=$1 and l.id=$2 and link->>'kind'='role-connection' and link->>'to'=any($3::text[]) order by ri.instance_id`,[owner,loadId,items.map(item=>item.instance_id)])).rows
 const rolesByItem=new Map<string,typeof related>(items.map(item=>[item.instance_id,[]]))
 for(const row of related)rolesByItem.get(row.item_instance_id)!.push(row)
 const wanted=new Map<string,string[]>()
 for(const [id,state] of adopted){const key=applicationKey(state.current.definition),roles=rolesByItem.get(id)??[],subjects=roles.length?roles.filter(row=>row.role_id).map(row=>'employee:'+row.role_id):['owner'];wanted.set(key,[...(wanted.get(key)??[]),...subjects])}
 const facts=await readApplicationPreparationFacts(db,owner,wanted),inspect=new Map([...facts].map(([key,value])=>[key,applicationPreparationChecks(value.facts)]))
 for(const item of items){
  const roles=rolesByItem.get(item.instance_id)!,selected=adopted.get(item.instance_id),metadata=selected?facts.get(applicationKey(selected.current.definition))?.fingerprint:undefined
  const fingerprint=(hashes:unknown[]=[])=>applicationAdoptionHash([item.instance_id,item.status,item.load_status,roles,selected?.revision,selected?.current,metadata,hashes])
  if(!selected){result[item.instance_id]={ready:false,fingerprint:fingerprint()};continue}const app=selected.current.definition
  const hashes:Array<string|undefined>=[],checks:ApplicationPreparationCheck[]=[],describe=inspect.get(applicationKey(app))!
  for(const role of roles.length?roles:[null]){
   if(role&&(!role.role_id||!['prepared','needs-recovery'].includes(role.phase))){hashes.push(undefined);checks.push({subject:null,roleItemId:role.instance_id,state:'employee',connections:[]});continue}
   const subject:ApplicationSubject=role?{kind:'employee',id:role.role_id}:{kind:'owner'},hash=item.load_status==='active'?await applicationDefinitionReadiness(db,owner,subject,app):undefined
   hashes.push(hash);checks.push(describe(app,subject,role?.instance_id??null,!!hash))
  }
  const preparation=readApplicationPreparation({application:applicationKey(app),version:app.version,definitionHash:applicationAdoptionHash(app),local:app.capabilities.kind==='mcp'&&app.capabilities.transport==='stdio',checks})
  result[item.instance_id]={ready:hashes.every(Boolean),fingerprint:fingerprint(hashes),preparation}
 }
 return result
}
