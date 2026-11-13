import type {PoolClient} from 'pg'
import {WorkError,roleDefinition,knowledgeAdoptionKey as key,teamPackageKnowledgeItems,readTeamPackageKnowledgeVersions,type TeamConfigurationComparison,type TeamPackageRestoration,type WorkResource} from '@teloa/contract'
import type {TeamConfigurationActor} from './team-configuration-revisions.ts'
import type {KnowledgeAdoptionService} from './knowledge-adoptions.ts'
import {knowledgeResourceRow,packageKnowledgeStates,writePackageKnowledgeAdoptions} from './knowledge-adoption-state.ts'
import {teamConfigurationHash as hash} from './team-configuration-composition.ts'

type Change={loadId:string;itemInstanceId:string;original:WorkResource;target:WorkResource;revision:number}
export type PreparedPackageKnowledge={preview:ReturnType<typeof readTeamPackageKnowledgeVersions>;changes:Change[]}
const corrupt=()=>new WorkError('teloa/storage-corrupt','历史包知识与固定资料或原接入关系不一致。')
export async function preparePackageKnowledge(db:PoolClient,actor:TeamConfigurationActor,comparison:TeamConfigurationComparison,removed:string[],restored:string[],service:KnowledgeAdoptionService,lock:boolean):Promise<PreparedPackageKnowledge|undefined>{
 const {current,target:{snapshot:target}}=comparison,items=teamPackageKnowledgeItems(current,target,removed,restored)
 if(!items.before.length&&!items.after.length)return
 if(!('knowledge'in current)||!('knowledge'in target)||!('employees'in target))throw corrupt()
 if(lock){const roles=[...new Set([...('employees'in current?current.employees.map(e=>e.roleId):[]),...target.employees.map(e=>e.roleId)])].sort();if(roles.length)await db.query('select id from teloa_roles where owner_id=$1 and id=any($2::uuid[]) order by id for update',[actor.ownerId,roles])}
 const ids=[...new Set([...items.before,...items.after].map(i=>i.loadId))],states=await packageKnowledgeStates(db,actor.ownerId,ids,{includeInactive:true}),byKey=new Map(states.map(s=>[key(s),s])),reset=new Set(restored)
 const specs=new Map([...current.knowledge.resources,...target.knowledge.resources].map(r=>[r.resourceId,r.spec])),resourceIds=[...new Set([...items.before,...items.after].map(i=>i.resourceId))],rows=(await db.query('select * from teloa_resources where owner_id=$1 and id=any($2::uuid[]) order by id'+(lock?' for share':''),[actor.ownerId,resourceIds])).rows,resources=new Map(rows.map(r=>[r.id,knowledgeResourceRow(r)]))
 if(resources.size!==resourceIds.length||rows.some(r=>hash(r.spec)!==hash(specs.get(r.id))))throw corrupt()
 const changes=items.after.map(item=>{const state=byKey.get(key(item));if(!state)throw new WorkError('teloa/conflict','历史资料的原接入尚未完成，不能恢复采用。');return {loadId:item.loadId,itemInstanceId:item.itemInstanceId,original:state.original,target:resources.get(item.resourceId)!,revision:reset.has(item.loadId)?0:state.revision}})
 const versions=await service.inspectRestorationVersionsInTransaction(db,actor,[...resources.values()],changes),holders=[...new Set(target.packages.flatMap(p=>p.items.filter(i=>i.kind==='role'&&!i.skipped).map(i=>i.carriedFrom??i.instanceId)))],links=holders.length?(await db.query('select item_instance_id,role_id,phase from teloa_industry_role_instances where owner_id=$1 and item_instance_id=any($2::uuid[]) order by item_instance_id',[actor.ownerId,holders])).rows:[],byHolder=new Map(links.map(r=>[r.item_instance_id,r])),definitions=new Map(target.employees.map(e=>[e.roleId,e.definition])),roleIds=[...new Set(links.flatMap(r=>r.role_id?[String(r.role_id)]:[]))].sort(),roles=roleIds.length?(await db.query('select * from teloa_roles where owner_id=$1 and id=any($2::uuid[]) order by id'+(lock?' for update':''),[actor.ownerId,roleIds])).rows:[],byRole=new Map(roles.map(r=>[r.id,r])),employees=new Map<string,Set<string>>()
 for(const pack of target.packages){
  const entries=new Map(pack.items.map(i=>[i.instanceId,i]))
  for(const edge of pack.relations.filter(r=>r.kind==='role-knowledge')){
   const employee=entries.get(edge.from),knowledge=entries.get(edge.to);if(employee?.kind!=='role'||employee.skipped||knowledge?.kind!=='knowledge'||knowledge.skipped)continue
   const link=byHolder.get(employee.carriedFrom??employee.instanceId);if(!link)continue
   const role=byRole.get(link.role_id),definition=definitions.get(link.role_id)
   if(link.phase!=='prepared'||!role)throw new WorkError('teloa/conflict','关联员工尚未接入，不能恢复资料关系。')
   if(!definition)continue
   if(role.state==='retired'&&role.configuration_detached!==true||[roleDefinition(role.definition),definition].some(d=>d.kind!=='employee'||d.scopes.length!==1||d.scopes[0]!==comparison.scope))throw new WorkError('teloa/conflict','关联员工不可用或跨业务共享，不能恢复资料关系。')
   const k=pack.loadId+':'+knowledge.instanceId,related=employees.get(k)??new Set<string>();related.add(link.role_id);employees.set(k,related)
  }
 }
 const version=(item:typeof items.before[number])=>{const v=versions.get(item.resourceId)!;return {...item,title:v.resource.title,publishedVersion:v.publishedVersion,status:v.resource.status}},before=items.before.map(version),after=items.after.map(i=>({...version(i),available:versions.get(i.resourceId)!.available,employees:[...(employees.get(key(i))??[])].sort().map(roleId=>({roleId,name:definitions.get(roleId)!.name}))}))
 return {preview:readTeamPackageKnowledgeVersions({before,after,stateHash:hash({before,after,states,rows,roles,links})},current,target,removed,restored),changes}
}
export async function applyPackageKnowledge(db:PoolClient,owner:string,plan:TeamPackageRestoration,prepared:PreparedPackageKnowledge,now:string){
 const mapped=new Map(plan.restored.flatMap(p=>p.items.map(i=>[p.sourceLoadId+':'+i.sourceItemId,{loadId:p.loadId,itemInstanceId:i.itemInstanceId}] as const))),changes=prepared.changes.map(c=>({...c,...mapped.get(key(c))}))
 for(let i=0;i<changes.length;i+=100)await writePackageKnowledgeAdoptions(db,owner,changes.slice(i,i+100),now)
}
