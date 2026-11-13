import {randomUUID} from 'node:crypto'
import type {PoolClient} from 'pg'
import {WorkError,isRecord,roleDefinition,skillAdoptionKey,teamPackageSkillItems,readTeamPackageSkillVersions,assertIndustryModelsReady,industryResourceModelDependencies,type TeamConfigurationComparison,type TeamPackageRestoration,type TeamConfigurationComposition} from '@teloa/contract'
import type {SkillAdoptionService} from '../market/skill-adoptions.ts'
import {teamConfigurationHash as hash} from './team-configuration-composition.ts'

type Adoption=TeamConfigurationComposition['skills'][number]
export type PreparedPackageSkills={preview:ReturnType<typeof readTeamPackageSkillVersions>;before:Adoption[];after:Adoption[]}
const corrupt=()=>new WorkError('teloa/storage-corrupt','历史技能采用与固定安装或包关系不一致。')
const conflict=()=>new WorkError('teloa/version-conflict','技能采用已变化，请重新核对团队恢复。')
/** 从目标组合读取依赖；历史加载上的当前 usage 可能已迁移或删除，不能作为历史目标。 */
export async function preparePackageSkills(db:PoolClient,owner:string,comparison:TeamConfigurationComparison,removed:string[],restored:string[],service:SkillAdoptionService,lock:boolean):Promise<PreparedPackageSkills|undefined>{
 const {current,target:{snapshot:target}}=comparison,items=teamPackageSkillItems(current,target,removed,restored)
 if(!items.before.length&&!items.after.length)return
 if(!('employees'in target)||!('employees'in current))throw new WorkError('teloa/conflict','历史尚未记录完整员工范围，不能推断技能影响。')
 const selected=new Map(target.skills.map(s=>[skillAdoptionKey(s),s])),versions=await service.inspectRestorationVersionsInTransaction(db,owner,[...current.skills,...target.skills].map(s=>s.installationId),new Set(target.skills.map(s=>s.installationId)),lock)
 for(const saved of [...current.skills,...target.skills])if(versions.get(saved.installationId)?.installation.bundleHash!==saved.bundleHash)throw corrupt()
 const loadRows=(await db.query('select id,source_snapshot from teloa_industry_loads where owner_id=$1 and id=any($2::uuid[]) order by id',[owner,target.packages.map(p=>p.loadId)])).rows,sources=new Map<string,Map<string,Record<string,unknown>>>(loadRows.map(r=>{if(!isRecord(r.source_snapshot)||!Array.isArray(r.source_snapshot.resources))throw corrupt();return [String(r.id),new Map(r.source_snapshot.resources.map((s:unknown)=>{if(!isRecord(s)||typeof s.localId!=='string')throw corrupt();return [s.localId,s] as const}))] as const}))
 const holders=[...new Set(target.packages.flatMap(p=>p.items.filter(i=>i.kind==='role'&&!i.skipped).map(i=>i.carriedFrom??i.instanceId)))].sort(),links=holders.length?(await db.query('select item_instance_id,role_id,phase from teloa_industry_role_instances where owner_id=$1 and item_instance_id=any($2::uuid[]) order by item_instance_id',[owner,holders])).rows:[],byHolder=new Map(links.map(r=>[String(r.item_instance_id),r]))
 const roleIds=[...new Set([...current.employees.map(e=>e.roleId),...target.employees.map(e=>e.roleId),...links.flatMap(r=>r.role_id?[String(r.role_id)]:[])])].sort(),roles=roleIds.length?(await db.query('select * from teloa_roles where owner_id=$1 and id=any($2::uuid[]) order by id'+(lock?' for update':''),[owner,roleIds])).rows:[],byRole=new Map(roles.map(r=>[String(r.id),r])),definitions=new Map(target.employees.map(e=>[e.roleId,e.definition]))
 const employees=new Map<string,Set<string>>(),names=new Map<string,Map<string,string|null>>(),readiness=new Map<string,boolean>(),modelReadiness=new Map<string,boolean>()
 for(const pack of target.packages){
  const packageItems=new Map(pack.items.map(i=>[i.instanceId,i]))
  for(const item of pack.items.filter(i=>i.kind==='skill'&&!i.skipped)){
   const key=pack.loadId+':'+item.instanceId,saved=selected.get(key),source=sources.get(pack.loadId)?.get(item.localId)
   if(!source||source.kind!=='skill'||source.version!==item.version)throw corrupt()
   if(!saved)continue
   const version=versions.get(saved.installationId)!,dependencies=industryResourceModelDependencies('skill',source.modelDependencies).modelDependencies,dependencyKey=hash(dependencies??[]);let modelsReady=modelReadiness.get(dependencyKey)
   if(modelsReady===undefined){modelsReady=true;try{await assertIndustryModelsReady(dependencies,service.models)}catch(error){if(!(error instanceof WorkError)||error.code!=='teloa/dependency-unavailable')throw error;modelsReady=false}modelReadiness.set(dependencyKey,modelsReady)}
   readiness.set(key,modelsReady&&version.modelsReady&&version.version.availability==='enabled'&&version.installation.native.modelInvocable===true)
  }
  for(const edge of pack.relations.filter(r=>r.kind==='role-skill')){
   const item=packageItems.get(edge.to),employee=packageItems.get(edge.from)
   if(item?.kind!=='skill'||employee?.kind!=='role'||employee.skipped)continue
   const link=byHolder.get(employee.carriedFrom??employee.instanceId);if(!link)continue
   if(!link.role_id||link.phase!=='prepared')throw new WorkError('teloa/conflict','须先完成原员工接入，再恢复其技能关系。')
   const role=byRole.get(link.role_id),definition=definitions.get(link.role_id);if(!role)throw corrupt()
   if(!definition)continue
   if(role.state==='retired'&&role.configuration_detached!==true||[roleDefinition(role.definition),definition].some(d=>d.kind!=='employee'||d.scopes.length!==1||d.scopes[0]!==comparison.scope))throw new WorkError('teloa/conflict','关联员工不可用或跨业务共享，不能恢复技能关系。')
   const key=pack.loadId+':'+item.instanceId,saved=selected.get(key),version=saved?versions.get(saved.installationId):undefined,source=sources.get(pack.loadId)?.get(item.localId),name=version?.version.nativeName??source?.skillName
   if(!item.skipped&&saved){const related=employees.get(key)??new Set<string>();related.add(link.role_id);employees.set(key,related)}
   if(typeof name!=='string')continue
   const related=names.get(link.role_id)??new Map<string,string|null>(),installationId=!item.skipped&&saved?saved.installationId:null
   if(related.has(name)&&related.get(name)!==installationId)throw new WorkError('teloa/conflict','恢复后的同一员工存在同名技能的不同采用，请先调整目标组合。',{reason:'package-skill-version-conflict'})
   related.set(name,installationId);names.set(link.role_id,related)
  }
 }
 const version=(s:Adoption)=>({loadId:s.loadId,itemInstanceId:s.itemInstanceId,version:versions.get(s.installationId)!.version}),before=items.before.map(version),after=items.after.map(s=>({...version(s),ready:readiness.get(skillAdoptionKey(s))??false,employees:[...(employees.get(skillAdoptionKey(s))??[])].sort().map(id=>({id,name:definitions.get(id)!.name,version:byRole.get(id)!.version}))}))
 return {preview:readTeamPackageSkillVersions({before,after,stateHash:hash({before,after,roles,links,current:current.skills,target:target.skills})},current,target,removed,restored),before:items.before,after:items.after}
}

/** 只替换采用关系；旧工件由团队历史和运行引用保留，不改全局选择、启停或员工授权。 */
export async function applyPackageSkills(db:PoolClient,owner:string,restored:TeamPackageRestoration['restored'],prepared:PreparedPackageSkills):Promise<void>{
 const before=new Map(prepared.before.map(s=>[skillAdoptionKey(s),s])),mapped=new Map(restored.flatMap(p=>p.items.map(i=>[p.sourceLoadId+':'+i.sourceItemId,{loadId:p.loadId,itemInstanceId:i.itemInstanceId}] as const))),after=new Map(prepared.after.map(s=>[skillAdoptionKey(s),s]))
 const removed=prepared.before.filter(s=>!after.has(skillAdoptionKey(s))),changed=prepared.after.filter(s=>!mapped.has(skillAdoptionKey(s))&&before.has(skillAdoptionKey(s))),added=prepared.after.filter(s=>mapped.has(skillAdoptionKey(s))||!before.has(skillAdoptionKey(s)))
 for(let offset=0;offset<removed.length;offset+=100){const batch=removed.slice(offset,offset+100),deleted=await db.query('delete from teloa_skill_install_usages u using unnest($2::uuid[],$3::uuid[],$4::uuid[]) i(load,item,revision) where u.owner_id=$1 and u.load_id=i.load and u.item_instance_id=i.item and u.adoption_revision=i.revision',[owner,batch.map(s=>s.loadId),batch.map(s=>s.itemInstanceId),batch.map(s=>s.revision)]);if(deleted.rowCount!==batch.length)throw conflict()}
 const records=(batch:Adoption[])=>batch.map(s=>{const id=mapped.get(skillAdoptionKey(s))??s;return {load:id.loadId,item:id.itemInstanceId,installation:s.installationId,digest:hash([owner,id.loadId,id.itemInstanceId,s.installationId]),revision:randomUUID(),expected:before.get(skillAdoptionKey(s))?.revision??null}})
 for(let offset=0;offset<changed.length;offset+=100){const input=records(changed.slice(offset,offset+100)),updated=await db.query(`update teloa_skill_install_usages u set installation_id=i.installation,usage_hash=i.digest,adoption_revision=i.revision from jsonb_to_recordset($2::jsonb) i(load uuid,item uuid,installation uuid,digest text,revision uuid,expected uuid) where u.owner_id=$1 and u.load_id=i.load and u.item_instance_id=i.item and u.adoption_revision=i.expected`,[owner,JSON.stringify(input)]);if(updated.rowCount!==input.length)throw conflict()}
 for(let offset=0;offset<added.length;offset+=100){const input=records(added.slice(offset,offset+100)),inserted=await db.query(`insert into teloa_skill_install_usages(owner_id,load_id,item_instance_id,installation_id,usage_hash,adoption_revision) select $1,i.load,i.item,i.installation,i.digest,i.revision from jsonb_to_recordset($2::jsonb) i(load uuid,item uuid,installation uuid,digest text,revision uuid) on conflict(owner_id,load_id,item_instance_id) do nothing`,[owner,JSON.stringify(input)]);if(inserted.rowCount!==input.length)throw conflict()}
}
