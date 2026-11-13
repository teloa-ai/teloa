import type {PoolClient} from 'pg'
import {WorkError,applicationKey,applicationAdoptionKey,roleDefinition,teamPackageApplicationItems,readTeamPackageApplicationVersions,type ApplicationAdoptionResource,type TeamConfigurationComparison} from '@teloa/contract'
import {ApplicationAdoptionSources,packageApplicationStates,applicationAdoptionHash as hash,type writeApplicationAdoptions} from './application-adoption-state.ts'
import {applicationReadinessFacts} from './application-readiness-facts.ts'

export type PreparedPackageApplications={preview:ReturnType<typeof readTeamPackageApplicationVersions>;changes:Parameters<typeof writeApplicationAdoptions>[2]}
const corrupt=()=>new WorkError('teloa/storage-corrupt','团队历史应用与固定包来源不一致。')
/** 以历史修订构造最终依赖图，绝不拿历史加载后来采用的版本替代历史目标。 */
export async function preparePackageApplications(db:PoolClient,owner:string,comparison:TeamConfigurationComparison,removed:string[],restored:string[],sources:ApplicationAdoptionSources,lock:boolean):Promise<PreparedPackageApplications|undefined>{
 const {current,target:{snapshot:target}}=comparison,items=teamPackageApplicationItems(current,target,removed,restored),restoredIds=new Set(restored)
 if(!items.before.length&&!items.after.length||!('applicationAdoptions'in current)||!('applicationAdoptions'in target))return
 const states=await packageApplicationStates(db,owner,current.packages.map(p=>p.loadId),sources.market,{sources}),byKey=new Map(states.map(s=>[applicationAdoptionKey(s),s])),selected=new Map(target.applicationAdoptions.map(a=>[applicationAdoptionKey(a),a.target])),effective=new Map<string,ApplicationAdoptionResource>(),originals=new Map<string,ApplicationAdoptionResource>()
 await sources.entriesFor([...selected.values()])
 for(const pack of target.packages)for(const item of pack.items.filter(i=>i.kind==='application'&&!i.skipped)){
  const key=pack.loadId+':'+item.instanceId,original=byKey.get(key)?.original??await sources.original({content_id:pack.contentId,content_hash:pack.contentHash,local_id:item.localId}),saved=selected.get(key),resource=saved?await sources.verify(saved):original
  if(applicationKey(original.definition)!==applicationKey(resource.definition))throw corrupt()
  originals.set(key,original);effective.set(key,resource)
 }
 const holderIds=[...new Set(target.packages.flatMap(p=>p.items.filter(i=>i.kind==='role'&&!i.skipped).map(i=>i.carriedFrom??i.instanceId)))].sort()
 const links=holderIds.length?(await db.query('select item_instance_id,role_id,phase from teloa_industry_role_instances where owner_id=$1 and item_instance_id=any($2::uuid[]) order by item_instance_id',[owner,holderIds])).rows:[],holders=new Map(links.map(r=>[String(r.item_instance_id),r]))
 const roleIds=[...new Set([...current.employees.map(e=>e.roleId),...target.employees.map(e=>e.roleId),...links.flatMap(r=>r.role_id?[String(r.role_id)]:[])])].sort(),roles=roleIds.length?(await db.query('select * from teloa_roles where owner_id=$1 and id=any($2::uuid[]) order by id'+(lock?' for update':''),[owner,roleIds])).rows:[],byRole=new Map(roles.map(r=>[String(r.id),r])),definitions=new Map(target.employees.map(e=>[e.roleId,e.definition])),rolesByItem=new Map<string,Set<string>>(),versions=new Map<string,Map<string,string>>()
 for(const pack of target.packages){
  const packageItems=new Map(pack.items.map(i=>[i.instanceId,i]))
  for(const edge of pack.relations.filter(r=>r.kind==='role-connection')){
   const item=packageItems.get(edge.to),employee=packageItems.get(edge.from)
   if(item?.kind!=='application'||employee?.kind!=='role'||employee.skipped)continue
   const link=holders.get(employee.carriedFrom??employee.instanceId)
   if(!link)continue
   if(!link.role_id||link.phase!=='prepared')throw new WorkError('teloa/conflict','须先完成原员工接入，再恢复其应用依赖。')
   const role=byRole.get(link.role_id),definition=definitions.get(link.role_id)
   if(!role)throw corrupt()
   if(!definition)continue
   const actual=roleDefinition(role.definition)
   if(role.state==='retired'&&role.configuration_detached!==true||[actual,definition].some(d=>d.kind!=='employee'||d.scopes.length!==1||d.scopes[0]!==comparison.scope))throw new WorkError('teloa/conflict','关联员工不可用或跨业务共享，请先明确采用范围。')
   if(item.skipped){if(item.required)throw new WorkError('teloa/dependency-unavailable','历史组合跳过了员工必需应用，请先修复依赖。');continue}
   const key=pack.loadId+':'+item.instanceId,resource=effective.get(key);if(!resource)throw corrupt()
   const related=rolesByItem.get(key)??new Set<string>();related.add(link.role_id);rolesByItem.set(key,related)
   const applications=versions.get(link.role_id)??new Map<string,string>(),identity=applicationKey(resource.definition),digest=hash(resource.definition)
   if(applications.has(identity)&&applications.get(identity)!==digest)throw new WorkError('teloa/conflict','恢复后的同一员工依赖同一应用的不同版本，请先调整目标组合。',{reason:'package-application-version-conflict'})
   applications.set(identity,digest);versions.set(link.role_id,applications)
  }
 }
 const facts=await applicationReadinessFacts(db,owner,[...versions.keys()]),selections=new Map(target.applications.employees.map(e=>[e.roleId,e])),changes:PreparedPackageApplications['changes']=[]
 const before=items.before.map(item=>{const state=byKey.get(applicationAdoptionKey(item));if(!state)throw corrupt();return {...item,resource:state.current}})
 const after=items.after.map(item=>{
  const key=applicationAdoptionKey(item),resource=effective.get(key),original=originals.get(key);if(!resource||!original)throw corrupt()
  const state=byKey.get(key),isNew=restoredIds.has(item.loadId)
  if(!isNew&&!state)throw corrupt()
  if(isNew?selected.has(key):hash(state!.current)!==hash(resource)){
   if(!isNew&&state!.revision>=2147483647)throw new WorkError('teloa/conflict','应用采用版本已达上限。')
   changes.push({...item,revision:isNew?0:state!.revision,target:selected.get(key)??null})
  }
  const employees=[...(rolesByItem.get(key)??[])].sort().map(roleId=>{
   const role=byRole.get(roleId)!,definition=definitions.get(roleId)!,selection=selections.get(roleId)
   return {roleId,name:definition.name,version:role.version,ready:facts.ready(roleId,resource.definition,{connectionIds:selection?.connections??[],defaultConnectionId:selection?.defaults.find(d=>d.application===applicationKey(resource.definition))?.connectionId??null})}
  })
  return {...item,resource,employees}
 })
 const preview=readTeamPackageApplicationVersions({before,after,stateHash:hash({states,roles,links,facts:facts.digest,changes,before,after})},current,target,removed,restored)
 return {preview,changes}
}
