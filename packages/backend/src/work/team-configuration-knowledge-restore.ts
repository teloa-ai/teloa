import type {PoolClient} from 'pg'
import {WorkError,isResourceSpec,roleDefinition,type TeamConfigurationComparison,type TeamConfigurationRestoreKnowledge,type TeamConfigurationRestoreBlocker} from '@teloa/contract'
import {teamConfigurationHash} from './team-configuration-composition.ts'
import {assertTeamConfigurationChangeScopes,type TeamConfigurationActor,type TeamConfigurationChangeSet} from './team-configuration-revisions.ts'
import {employeeKnowledgeSelectionsForRoles,employeeKnowledgeSelectionEvidence,setEmployeeKnowledgeSelection,type EmployeeKnowledgeSelection} from '../capabilities/employee-knowledge-selection.ts'
import type {EmployeeKnowledgeService} from '../capabilities/employee-knowledge.ts'

export type PreparedTeamKnowledgeRestoration={previews:TeamConfigurationRestoreKnowledge[];blockers:TeamConfigurationRestoreBlocker[]}
type Change={selection:EmployeeKnowledgeSelection;revision:number}
/** 仅切换采用，不修改正文、编辑链、归档、原资源和当前授权。 */
export class TeamKnowledgeConfigurationRestore{
 readonly knowledge:EmployeeKnowledgeService;readonly identity:{now:()=>string}
 private readonly prepared=new WeakMap<object,{db:PoolClient;owner:string;transaction:string;hash:string;changes:Change[];writable:boolean}>()
 constructor(knowledge:EmployeeKnowledgeService,identity:{now:()=>string}){this.knowledge=knowledge;this.identity=identity}
 async prepareInTransaction(db:PoolClient,actor:TeamConfigurationActor,comparison:TeamConfigurationComparison,lock=false,outer?:TeamConfigurationChangeSet):Promise<PreparedTeamKnowledgeRestoration>{
  const differences=comparison.differences.filter(d=>d.layer==='knowledge-adoptions'&&d.key.startsWith('knowledge-adoptions:employee:')&&d.action==='replace'),previews:TeamConfigurationRestoreKnowledge[]=[],blockers:TeamConfigurationRestoreBlocker[]=[]
  const current=comparison.current,target=comparison.target.snapshot
  if(!('knowledge'in current)||!('knowledge'in target)||!('employees'in target))throw new WorkError('teloa/storage-corrupt','历史配置缺少知识采用。')
  const selected=new Map(target.knowledge.employees.map(row=>['knowledge-adoptions:employee:'+row.roleId+':'+row.originResourceId,row])),targetRoles=new Map(target.employees.map(row=>[row.roleId,row.definition])),specs=new Map(target.knowledge.resources.map(row=>[row.resourceId,row.spec]))
  const roleIds=[...new Set(differences.map(d=>selected.get(d.key)!.roleId))].sort(),roles=new Map((roleIds.length?(await db.query('select * from teloa_roles where owner_id=$1 and id=any($2::uuid[]) order by id'+(lock?' for update':''),[actor.ownerId,roleIds])).rows:[]).map(row=>[row.id,row]))
  if(lock){if(!outer)throw new WorkError('teloa/forbidden','知识恢复必须属于团队配置事务。');await assertTeamConfigurationChangeScopes(db,actor.ownerId,[comparison.scope],outer)}
  const adoptions=await employeeKnowledgeSelectionsForRoles(db,actor.ownerId,roleIds)
  const changes:Change[]=[]
  for(const difference of differences){
   const selection=selected.get(difference.key)!,role=roles.get(selection.roleId),after=targetRoles.get(selection.roleId),before=role&&roleDefinition(role.definition)
   const block=(code:TeamConfigurationRestoreBlocker['code'])=>blockers.push({layer:difference.layer,key:difference.key,code})
   if(!before||!after||role.state==='retired'){block('knowledge-unavailable');continue}
   if(before.scopes.length!==1||after.scopes.length!==1||before.scopes[0]!==comparison.scope||after.scopes[0]!==comparison.scope){block('shared-employee');continue}
   if(!before.knowledge.includes(selection.originResourceId)||!after.knowledge.includes(selection.originResourceId)){block('unsupported-change');continue}
   const resources=(await db.query('select id,revision,status,spec from teloa_resources where owner_id=$1 and id=any($2::uuid[]) order by id'+(lock?' for share':''),[actor.ownerId,[...new Set([selection.originResourceId,selection.baselineResourceId,selection.resourceId])]])).rows
   if(resources.length!==new Set([selection.originResourceId,selection.baselineResourceId,selection.resourceId]).size||resources.some(row=>!isResourceSpec(row.spec)||teamConfigurationHash(row.spec)!==teamConfigurationHash(specs.get(row.id))))throw new WorkError('teloa/storage-corrupt','历史知识定义与固定资源不一致。')
   const state=(await db.query(`select
    exists(select 1 from teloa_employee_knowledge_import_transitions where owner_id=$1 and role_id=$2 and origin_resource_id=$3 and state='pending') pending,
    exists(select 1 from teloa_employee_knowledge_source_retirements d join teloa_resources r on r.owner_id=d.owner_id and r.spec->>'sourceId'=d.source_id and r.spec->>'sourceVersion'=d.source_version where r.owner_id=$1 and r.id=$4) retired`,[actor.ownerId,selection.roleId,selection.originResourceId,selection.resourceId])).rows[0]
   if(state.pending){block('knowledge-unavailable');continue}
   await employeeKnowledgeSelectionEvidence(db,actor.ownerId,selection)
   const available=!selection.removed&&!state.retired&&resources.every(row=>row.status==='active')
   // 撤回记录可以作为配置目标保留，但不能通过预览读取正文或恢复其使用权。
   if(available)await this.knowledge.verifySelectionInTransaction(db,{...actor,kind:'human',scopeIds:[...actor.scopeIds]},selection)
   const revision=adoptions.get(selection.roleId)?.get(selection.originResourceId)?.revision??0
   previews.push({roleId:selection.roleId,originResourceId:selection.originResourceId,resourceId:selection.resourceId,revision,available,stateHash:teamConfigurationHash({resources,state})});changes.push({selection,revision})
  }
  const result={previews,blockers},transaction=String((await db.query('select txid_current()::text id')).rows[0].id)
  this.prepared.set(result,{db,owner:actor.ownerId,transaction,hash:teamConfigurationHash(result),changes:structuredClone(changes),writable:lock&&!!outer});return result
 }
 async applyInTransaction(db:PoolClient,owner:string,value:PreparedTeamKnowledgeRestoration):Promise<void>{
  const saved=this.prepared.get(value),transaction=String((await db.query('select txid_current()::text id')).rows[0].id)
  if(!saved||!saved.writable||saved.db!==db||saved.owner!==owner||saved.transaction!==transaction||saved.hash!==teamConfigurationHash(value)||value.blockers.length)throw new WorkError('teloa/forbidden','知识恢复准备结果失效。')
  this.prepared.delete(value)
  for(const change of saved.changes){
   await setEmployeeKnowledgeSelection(db,owner,change.selection,change.revision,this.identity.now())
   if(!change.selection.removed)await db.query(`insert into teloa_retrieval_enrollments(owner_id,source_id,created_at)
    select $1,r.spec->>'sourceId',$4 from teloa_resources r where r.owner_id=$1 and r.id=$2 and exists(
     select 1 from teloa_retrieval_enrollments e join teloa_resources original on original.owner_id=e.owner_id and original.spec->>'sourceId'=e.source_id where e.owner_id=$1 and original.id=any($3::uuid[])) on conflict do nothing`,[owner,change.selection.resourceId,[change.selection.originResourceId,change.selection.baselineResourceId],this.identity.now()])
  }
 }
}
