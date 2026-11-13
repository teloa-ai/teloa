import {teamConfigurationPlansProjection,readTeamConfigurationPlansProjection} from './team-configuration-plans.ts'
import {teamApplicationAdoptionsProjection,readTeamApplicationAdoptions} from './application-adoption-state.ts'
import {createHash} from 'node:crypto'
import type {PoolClient} from 'pg'
import {WorkError,industryUpdateCanonical,readTeamConfigurationComposition,type TeamConfigurationComposition} from '@teloa/contract'
import {readIndustrySkillUsageInstallation,readStoredSkillInstallation} from '../market/skill-installations.ts'
import {teamConfigurationKnowledgeSql,teamConfigurationKnowledgeProjection,readTeamConfigurationKnowledgeProjection} from './team-configuration-knowledge.ts'
import {teamConfigurationApplicationsSql,teamConfigurationApplicationsProjection,readTeamConfigurationApplicationsProjection} from './team-configuration-applications.ts'
import {teamConfigurationInstanceTables,teamConfigurationPackageInstancesProjection,readTeamConfigurationPackageInstancesProjection} from './team-configuration-package-instances.ts'

export const teamConfigurationHash=(value:unknown)=>createHash('sha256').update(industryUpdateCanonical(value)).digest('hex')
const corrupt=()=>new WorkError('teloa/storage-corrupt','团队资源组合与实际采用记录不一致。')

/** 配置来自同一 MVCC 快照；员工定义是采用意图，不包含当前授权、凭据、项目成员或启停。 */
export async function readTeamConfigurationCompositionInTransaction(db:PoolClient,owner:string,scope:string):Promise<TeamConfigurationComposition>{
 const tables=(await db.query(`select to_regclass('teloa_industry_loads') is not null packages,
  to_regclass('teloa_skill_install_usages') is not null skills,
  to_regclass('teloa_business_configuration_heads') is not null configuration,
  to_regclass('teloa_roles') is not null employees,
  to_regclass('teloa_employee_knowledge_bindings') is not null knowledge,
  to_regclass('teloa_industry_knowledge_instances') is not null package_knowledge,
  to_regclass('teloa_application_connections') is not null applications,
  to_regclass('teloa_application_adoptions') is not null application_adoptions,
  to_regclass('teloa_plans') is not null and to_regclass('teloa_industry_plan_sources') is not null plans,
  ${teamConfigurationInstanceTables.map(({table})=>`to_regclass('${table}') is not null`).join(' and ')} instances`)).rows[0]
 const knowledge=tables.knowledge&&tables.employees,applications=knowledge&&tables.applications,instances=applications&&tables.packages&&tables.instances,plans=instances&&tables.plans,applicationAdoptions=plans&&tables.application_adoptions
 const row=(await db.query(`${knowledge?teamConfigurationKnowledgeSql(tables.packages&&tables.package_knowledge):''}${applications?teamConfigurationApplicationsSql:''}select
  ${tables.packages?`coalesce((select jsonb_agg(jsonb_build_object(
   'loadId',l.id,'contentId',l.content_id,'contentHash',l.content_hash,'templateId',l.template_id,'templateVersion',l.template_version,'mappingHash',l.mapping_hash,
   'items',coalesce((select jsonb_agg(
    jsonb_build_object('localId',i.local_id,'instanceId',i.instance_id,'kind',i.kind,'version',i.version,'required',i.required,'skipped',i.status='skipped','carriedFrom',i.carried_from)||
    case when fixed."definitionSource" is null then '{}'::jsonb else jsonb_build_object('definitionSource',fixed."definitionSource") end)
    from teloa_industry_load_items i
    left join jsonb_to_recordset(l.source_snapshot->'resources') fixed("localId" text,"definitionSource" jsonb) on fixed."localId"=i.local_id
    where i.load_id=l.id),'[]'::jsonb),
   'relations',l.relations,'entrypoints',l.entrypoints)||
   case when l.configuration_adoption is null then '{}'::jsonb else jsonb_build_object('configurationAdoption',l.configuration_adoption) end)
   from teloa_industry_loads l where l.owner_id=$1 and l.scope=$2 and l.status='active'),'[]'::jsonb)`:`'[]'::jsonb`} packages,
  ${tables.packages&&tables.skills?`coalesce((select jsonb_agg(jsonb_build_object('usage',to_jsonb(u),'installation',to_jsonb(s)))
   from teloa_skill_install_usages u join teloa_industry_loads l on l.owner_id=u.owner_id and l.id=u.load_id
   left join teloa_skill_installations s on s.owner_id=u.owner_id and s.id=u.installation_id
   where l.owner_id=$1 and l.scope=$2 and l.status='active'),'[]'::jsonb)`:`'[]'::jsonb`} skills,
  ${tables.configuration?`(select jsonb_build_object('version',h.version,'hash',v.hash,'manifest',v.manifest) from teloa_business_configuration_heads h
   left join teloa_business_configuration_versions v using(owner_id,scope_id,version) where h.owner_id=$1 and h.scope_id=$2)`:`null::jsonb`} configuration,
  ${tables.employees?`coalesce((select jsonb_agg(jsonb_build_object('roleId',r.id,'definition',r.definition)) from teloa_roles r
   where r.owner_id=$1 and r.definition->>'kind'='employee' and r.definition->'scopes' ? $2 and not r.configuration_detached),'[]'::jsonb)`:`'[]'::jsonb`} employees,
  ${knowledge?teamConfigurationKnowledgeProjection:'null::jsonb'} knowledge,
  ${applications?teamConfigurationApplicationsProjection:'null::jsonb'} applications,
  ${instances?teamConfigurationPackageInstancesProjection:'null::jsonb'} instances,
  ${plans?teamConfigurationPlansProjection:'null::jsonb'} plans,
  ${applicationAdoptions?teamApplicationAdoptionsProjection:'null::jsonb'} application_adoptions
   where $1::text is not null and $2::text is not null`,[owner,scope])).rows[0]
 try{
  const skills=row.skills.map((entry:Record<string,any>)=>{
   const u=entry.usage,s=entry.installation
   const installationId=readIndustrySkillUsageInstallation(u,owner,u.load_id,u.item_instance_id)
   if(!s)throw corrupt()
   const installation=readStoredSkillInstallation({...s,created_at:new Date(s.created_at),updated_at:new Date(s.updated_at)},owner)
   if(installation.id!==installationId)throw corrupt()
   return {loadId:u.load_id,itemInstanceId:u.item_instance_id,installationId,revision:u.adoption_revision,bundleHash:installation.bundleHash}
  })
  const configuration=row.configuration
  if(configuration&&(configuration.manifest?.scope!==scope||teamConfigurationHash(configuration.manifest)!==configuration.hash))throw corrupt()
  const layers=knowledge?{format:applicationAdoptions?'teloa.team-configuration/v7':plans?'teloa.team-configuration/v6':instances?'teloa.team-configuration/v5':applications?'teloa.team-configuration/v4':'teloa.team-configuration/v3',employees:row.employees,knowledge:readTeamConfigurationKnowledgeProjection(row.knowledge,owner),...(applications?{applications:readTeamConfigurationApplicationsProjection(row.applications)}:{}),...(instances?{packageInstances:readTeamConfigurationPackageInstancesProjection(row.instances,owner,scope)}:{}),...(plans?{plans:readTeamConfigurationPlansProjection(row.plans,owner,scope)}:{}),...(applicationAdoptions?{applicationAdoptions:readTeamApplicationAdoptions(row.application_adoptions,owner)}:{})}:tables.employees?{format:'teloa.team-configuration/v2',employees:row.employees}:{format:'teloa.team-configuration/v1'}
  return readTeamConfigurationComposition({...layers,packages:row.packages,skills,businessConfiguration:configuration?{version:configuration.version,hash:configuration.hash}:null})
 }catch{throw corrupt()}
}
