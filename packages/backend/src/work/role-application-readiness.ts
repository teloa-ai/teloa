import {selectApplicationRules} from './application-selections.ts'
import {packageApplicationStates,roleApplicationDependencies,applicationAdoptionHash} from './application-adoption-state.ts'
import type {PoolClient} from 'pg'
import {WorkError,applicationKey,applicationOperationGrants,applicationGrantRule,readApplicationConnection,applicationCallToolName,readApplicationPreparation,type ApplicationPreparation,type ApplicationPreparationCheck,type TaskToolArgumentRule,type ApplicationDefinition,type ApplicationSubject,type ApplicationTarget} from '@teloa/contract'
import type {MarketContentStore} from '../market/content-store.ts'
import {applicationBindingUnavailable,prepareApplicationBinding} from './application-access.ts'
import {readRoleToolGrant} from './role-tool-grants.ts'
import {readApplicationPreparationFacts} from './application-preparation-fingerprint.ts'
import {applicationPreparationChecks} from './application-preparation.ts'

type Market=Pick<MarketContentStore,'getInTransaction'>
const requiredOperations=(app:ApplicationDefinition)=>app.capabilities.kind==='mcp'?app.capabilities.requiredTools:[]

export async function currentEmployeeApplicationRules(db:PoolClient,owner:string,roleId:string):Promise<TaskToolArgumentRule[]>{
 const latest=(await db.query('select * from teloa_role_tool_grants where role_id=$1 order by role_version desc limit 1',[roleId])).rows[0]
 const grant=latest?readRoleToolGrant(latest):undefined
 return selectApplicationRules(db,owner,roleId,grant?.state==='active'?grant.rules:[])
}

/** 两种入口都先按固定采用的定义收窄，避免同一应用的其他版本参与选择。 */
async function adoptedApplicationGrants(db:PoolClient,owner:string,rules:readonly TaskToolArgumentRule[],wanted:ReadonlyMap<string,string>){
 const grants=applicationOperationGrants(rules)
 const ids=[...new Set(grants.filter(g=>wanted.has(g.application)).map(g=>g.connectionId))]
 if(!ids.length)return grants.filter(g=>!wanted.has(g.application))
 const connections=new Map((await db.query('select id,value from teloa_application_connections where owner_id=$1 and id=any($2::uuid[]) order by id for share',
  [owner,ids])).rows.map(row=>[row.id,applicationAdoptionHash(readApplicationConnection(row.value).definition)]))
 return grants.filter(grant=>!wanted.has(grant.application)||connections.get(grant.connectionId)===wanted.get(grant.application))
}

export async function applicationDefinitionReadiness(db:PoolClient,owner:string,subject:ApplicationSubject,app:ApplicationDefinition,targets:readonly ApplicationTarget[]=[]):Promise<string|undefined>{
 if(!(await db.query("select to_regclass('teloa_application_connections') is not null present")).rows[0]?.present)return undefined
 let rules
 if(subject.kind==='employee')rules=await currentEmployeeApplicationRules(db,owner,subject.id)
 else{const row=(await db.query('select value from teloa_application_owner_permissions where owner_id=$1',[owner])).rows[0];rules=row?.value?.length?[applicationGrantRule(row.value)]:[]}
 const key=applicationKey(app),grants=await adoptedApplicationGrants(db,owner,rules,new Map([[key,applicationAdoptionHash(app)]]))
 try{
  const fixed=await prepareApplicationBinding(db,owner,subject,key,grants,null,targets,requiredOperations(app))
  return applicationAdoptionHash({subject,fixed})
 }catch(error){
  if(applicationBindingUnavailable(error)||error instanceof WorkError&&error.details?.reason==='application-target-required')return undefined
  throw error
 }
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
 const dependencies=await roleApplicationDependencies(db,owner,[roleId],market),wanted=new Map<string,string>(),selectedTargets=new Map<string,string>()
 for(const {state} of dependencies){
  const key=applicationKey(state.current.definition),digest=applicationAdoptionHash(state.current.definition)
  if(wanted.has(key)&&wanted.get(key)!==digest)throw new WorkError('teloa/conflict','同一员工的应用依赖指向不同版本，请先明确采用。')
  wanted.set(key,digest)
 }
 if(!wanted.size)return rules
 const grants=await adoptedApplicationGrants(db,owner,rules,wanted)
 for(const {required,state} of dependencies){
  const app=state.current.definition,key=applicationKey(app)
  if(!required||selectedTargets.has(key))continue
  try{
   const fixed=await prepareApplicationBinding(db,owner,{kind:'employee',id:roleId},key,grants,null,targets,requiredOperations(app))
   selectedTargets.set(key,fixed.connection.id)
  }catch(error){
   if(!applicationBindingUnavailable(error))throw error
   throw new WorkError('teloa/dependency-unavailable','员工必需应用尚未就绪：'+state.title,{
    ...error.details,reason:'application-access-unconfigured',roleId,itemInstanceId:state.itemInstanceId,application:key,title:state.title,
   })
  }
 }
 const selected=grants.filter(g=>!selectedTargets.has(g.application)||selectedTargets.get(g.application)===g.connectionId)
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
