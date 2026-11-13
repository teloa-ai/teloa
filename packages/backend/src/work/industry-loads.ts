import {industryUnloadBlockers} from './industry-unload-blockers.ts'
import {initializeTeamWorkLifecycle,lockTeamWorkLifecycle,lockTeamUnloadRequest,assertTeamUnloadNotCancelled,cancelTeamUnload,beginTeamUnload,recordTeamUnloadBlockers,finishTeamUnload,readTeamUnloadProgress,assertTeamNewWork,assertTeamLoadChange,claimTeamUnloadChecks} from './team-work-lifecycle.ts'
import {readIndustryUnloadRequest,type IndustryUnloadCancellation,type IndustryUnloadRequest} from '@teloa/contract'
import {readIndustryUpgradePreviewRequest,type IndustryUpgradePreview} from '@teloa/contract'
import {compareIndustryUpgradeResources,industryUpgradePreviewDigest} from './industry-upgrade-preview.ts'
import type {IndustryUnloadProgress,IndustryUnloadBlocker} from '@teloa/contract'
import {initializeIndustryLoadRestorations,readIndustryLoadRestorationInTransaction} from './industry-load-restorations.ts'
import {initializeTeamPurgeDatabaseAdmission,artifactPurgeDeleteAdmission} from './team-purge-database-admission.ts'
import {readIndustryConfigurationReviewRequest,readTeamPackageConfigurationAdoption,type IndustryLoadRestoration,type TeamPackageConfigurationAdoption,type TeamPackageConfigurationSource} from '@teloa/contract'
import {previewEmployeeKnowledgeImportResetInTransaction,confirmEmployeeKnowledgeImportResetInTransaction,stageEmployeeKnowledgeImportBaselinesInTransaction,cancelEmployeeKnowledgeImportBaselinesInTransaction,retireEmployeeKnowledgeImportDocumentsInTransaction} from '../capabilities/employee-knowledge.ts'
import {lockBusinessConfiguration} from './business-configuration-lock.ts'
import {industrySkillNameDigest} from './industry-skill-name.ts'
import {preparedIndustryKnowledgeResource} from './industry-knowledge-dependencies.ts'
import {industryKnowledgeDigests} from './industry-knowledge.ts'
import {carryPackageKnowledgeAdoptions,packageKnowledgeStates} from './knowledge-adoption-state.ts'
import {carryApplicationAdoptions} from './application-adoption-state.ts'
import {previewIndustryApplicationUpgrade,industryApplicationUpgradeDigest} from './industry-application-upgrade.ts'
import {assertMcpReplacements,industryUpgradeEmployeeIds,industryUpgradeRunBlockers} from './industry-upgrade-runs.ts'
import {assertTeamPluginAdoptionVersions,assertTeamPluginVersions} from './team-plugin-versions.ts'
import {MarketContentStore,type MarketContent} from '../market/content-store.ts'
import {isIndustryPackageWorkflowKind} from '@teloa/contract'
import {readInstalledMarketLibraryEntries} from '../market/library.ts'
import {teamResourceAdoptionContent} from '../market/team-resource-adoption.ts'
import {BusinessDefinitionSourceReader,type BusinessDefinitionBundleVersioned} from './business-definition-source.ts'
import {BusinessLocalDefinitionService} from './business-definition-local.ts'
import {activeSourceIds} from './industry-data-sources.ts'
import {assertIndustryUpgradeDefinitionDependencies} from './industry-upgrade-definition-dependencies.ts'
import {inspectBusinessStructureRecordImpact} from './business-configuration.ts'
import {lockBusinessRuntime} from './business-runtime.ts'
import {lockBusinessSnapshotWrites} from './business-warehouse.ts'
import {assertBusinessActionObject,assertStandaloneBusinessActionDependencies,readStandaloneBusinessActions} from './standalone-business-actions.ts'
import {prepareStandaloneResourceUpgrade} from './standalone-resource-upgrade.ts'
import {IndustryRoleSource,loadedIndustryRoleTarget,readIndustryRoleTemplate} from './industry-role-source.ts'
import {roleWorkOutstanding} from './role-delegations.ts'
import {employeeTemplateUpgradeTargets,planEmployeeTemplateChange,readAdoptedEmployeeTemplateRole,readEmployeeTemplateBasis,resolveEmployeeTemplateChange,type EmployeeTemplatePlan,type EmployeeTemplateWrite} from './employee-template-upgrade.ts'
import {readTeamConfigurationCompositionInTransaction,teamConfigurationHash} from './team-configuration-composition.ts'
import {BusinessConfigurationStore,readBusinessConfigurationManagement} from './business-configuration-store.ts'
import {lockBusinessConfigurationRequests} from './business-configuration-drafts.ts'
import type {IndustryConfigurationUpgradeService} from './industry-configuration-upgrade.ts'
import {automaticIndustryUpgradeChoices,automaticUpgradeReview,type IndustryAutomaticUpgradeAdmission} from './industry-automatic-update-checks.ts'
import type {Pool,PoolClient} from 'pg'
import {createHash} from 'node:crypto'
import {WorkError,isRecord,isResourceSpec,industryResourceModelDependencies,type IndustryModelDependency,compareIndustryUpdateCore,industryUpdateCanonical,industryUpdateChoiceProblem,readIndustryUpdateChoices,readIndustrySkillUpgradeSnapshot,readIndustryApplicationUpgradePreview,type IndustryApplicationUpgradePreview,type IndustrySkillUpgradeSnapshot,type IndustryUpdateChoices} from '@teloa/contract'
import {industryEmployeeTemplateSuccessors,readIndustryEmployeeUpgradePreview} from '@teloa/contract'
import {industryUpdateDetachableKinds} from '@teloa/contract'
import {isIndustryPackageConnectorKind,isIndustryPackageVersionSelectionKind,isIndustryPinnedDefinitionKind,readIndustryDefinitionSource,type IndustryDefinitionSource} from '@teloa/contract'
import {readIndustryConnectorDefinitionSources,readIndustryDefinitionContent} from './industry-definition-artifact.ts'
import {listPackageConnectorCandidates,preparePackageConnectorChanges} from './industry-package-connectors.ts'
import {
 industryConnectorAdoptionChoices,readIndustryConnectorAdoption,readIndustryConnectorPreviewRequest,
 type IndustryConnectorAdoption,type IndustryConnectorPreview,type IndustryConnectorPreviewRequest,
} from '@teloa/contract'
import {previewIndustrySkillUpgrade,carryIndustrySkillUpgrade,industrySkillUpgradeSnapshotDigest} from './industry-skill-upgrade.ts'
import {detachIndustryInstanceByItem} from './industry-instance-kit.ts'
import {initializeBusinessSpaces} from './business-spaces.ts'
import {BusinessScopeService,isBusinessScopeDomain} from './business-scopes.ts'
import {readEdition} from '../edition.ts'
import {detachTableByKind as retireDetachTableByKind,detachTables,presentTables,carriedInstanceHolders,retireIndustryLoadInTransaction,type IndustryLoadPlanPort} from './industry-load-retire.ts'
import {industryUpgradePlanBlockers,plansUsingIndustryLoad,retireIndustryUpgradePlanTriggers} from './industry-upgrade-plans.ts'
import {createIndustryLoadSource,type IndustryLoadContent,type IndustryLoadSource,type IndustryLoadSourceSnapshot} from './industry-load-source.ts'
import {isMarketTeamResourceKind,marketResourceIdentityKey,readMarketTeamAdoptionReceipt,readMarketTeamResourceConfirmation,readMarketTeamResourcePreview,readMarketTeamResourceSelection,type BusinessConfigurationCandidateV2,type MarketEmployeeTemplateChoice,type MarketLibraryEntry,type MarketTeamAdoptionReceipt,type MarketTeamResourceConfirmation,type MarketTeamResourcePreview,type MarketTeamResourceSelection} from '@teloa/contract'
import {initializeTeamConfigurationRevisions,assertTeamConfigurationChangeScopes,beginTeamConfigurationChange,finishTeamConfigurationChange,readTeamConfigurationHeadInTransaction,teamConfigurationLoadEmployeeScopes,type TeamConfigurationChangeSet} from './team-configuration-revisions.ts'
export type {IndustryLoadContent,IndustryLoadSource,IndustryLoadSourceSnapshot} from './industry-load-source.ts'

export type IndustryLoadResourceKind='role'|'knowledge'|'skill'|'application'|'mcp'|'plugin'|'data-source'|'execution-tool'|'work-template'|'plan'|'object-type'|'business-view'|'business-action'|'business-configuration'
/** 目标锁定用的版本判定。`enterprise` 尚未交付，只能由调用方显式注入：保留多空间分支，并让测试同时覆盖两侧。 */
export type IndustryLoadEdition='personal'|'enterprise'
export type IndustryLoadManagement={scope:string;sessionId?:string;assertCurrent:(db?:PoolClient)=>Promise<void>}
export type IndustryLoadStoredStatus='pending-adapter'|'skipped'
export type IndustryLoadItemStatus=IndustryLoadStoredStatus|'instantiated'|'active'|'detached'
/** `carriedFrom` 指向被替代加载上的同名资源实例：本项沿用旧实例，不再另行实例化；只有有实例投影的六类会带它。 */
export type IndustryLoadItem={localId:string;instanceId:string;kind:IndustryLoadResourceKind;title:string;version:string;required:boolean;status:IndustryLoadItemStatus;carriedFrom?:string;modelDependencies?:IndustryModelDependency[];definitionSource?:IndustryDefinitionSource}
/** 加载自身的生命周期：`unloaded` 由卸载产生，`superseded` 由升级产生，两者都不再提供可执行血缘。 */
export type IndustryLoadStatus='active'|'unloaded'|'superseded'
/** 继任加载的升级血缘：被替代的加载、它的模板版本，以及当时固定下来的升级计划。非继任加载没有这一段。 */
export type IndustryLoadUpgrade={loadId:string;templateVersion:string;choices:IndustryUpdateChoices;diffDigest:string;createdAt:string;skillAdoptions?:IndustrySkillUpgradeSnapshot;applicationAdoptions?:IndustryApplicationUpgradePreview}
/** `domain` 是市场行业归类；`scope`/`space.scope` 是这次加载所属的业务范围标签，不再是 `space-<id>`。 */
export type IndustryLoadRecord={id:string;ownerId:string;contentId:string;contentHash:string;templateId:string;templateVersion:string;templateTitle:string;domain:string;scope:string;description:string;targetVersion:number;space:{id:string;name:string;version:number;scope:string};items:IndustryLoadItem[];relations:Array<{kind:string;from:string;to:string}>;entrypoints:string[];createdAt:string;mappingHash:string;status:IndustryLoadStatus;standaloneResourceId?:string;unloadedAt?:string;pendingUnload?:IndustryUnloadProgress;upgrade?:IndustryLoadUpgrade;restoration?:IndustryLoadRestoration}
export type IndustryLoadPage={items:IndustryLoadRecord[]}
type UpgradeResult={superseded:IndustryLoadRecord;successor:IndustryLoadRecord;historical?:true}
type ConnectorAdoptionTransaction={db:PoolClient;scope:string;outer:TeamConfigurationChangeSet}
type UpgradeSpec={
 loadId:string;candidateContentId:string;expectedMappingHash:string;choices:IndustryUpdateChoices;
 comparisonDigest?:string;knowledgeResetDigest?:string;skillAdoptionDigest?:string;applicationAdoptionDigest?:string;employeeTemplateDigest?:string;
 configurationReview?:ReturnType<typeof readIndustryConfigurationReviewRequest>;connectorAdoption?:IndustryConnectorAdoption;
 automatic?:Pick<IndustryAutomaticUpgradeAdmission,'policyVersion'|'policy'>;
}
/** 待归档回报的在途事实：本人据此收尾，再沿原请求核对并完成卸载。 */
export type IndustryLoadUnloadBlocker=IndustryUnloadBlocker
/** 升级按 `use-template` 重放岗位模板字段所需的最小端口，由 `IndustryRoleService.applyTemplateInTransaction` 满足。 */
export type IndustryLoadRolePort={applyTemplateInTransaction:(db:PoolClient,ownerId:string,input:unknown,outer:TeamConfigurationChangeSet)=>Promise<unknown>;applySkillBindingsInTransaction?:(db:PoolClient,ownerId:string,change:import('@teloa/contract').IndustrySkillUpgradeRoleChange,outer:TeamConfigurationChangeSet)=>Promise<unknown>;applyEmployeeTemplateInTransaction?:(db:PoolClient,ownerId:string,change:EmployeeTemplateWrite,outer:TeamConfigurationChangeSet)=>Promise<void>}

const kinds:readonly IndustryLoadResourceKind[]=['role','knowledge','skill','application','mcp','plugin','data-source','execution-tool','work-template','plan','object-type','business-view','business-action','business-configuration']
const uuid=(value:unknown):value is string=>typeof value==='string'&&/^[0-9a-f]{8}-[0-9a-f]{4}-[1-8][0-9a-f]{3}-[89ab][0-9a-f]{3}-[0-9a-f]{12}$/i.test(value)
const hash=(value:unknown):value is string=>typeof value==='string'&&/^[0-9a-f]{64}$/.test(value)
const id=(value:unknown):value is string=>typeof value==='string'&&/^[a-zA-Z0-9][a-zA-Z0-9-]{0,119}$/.test(value)
const semver=(value:unknown):value is string=>typeof value==='string'&&value.length<=80&&/^\d+\.\d+\.\d+(?:-[0-9A-Za-z.-]+)?(?:\+[0-9A-Za-z.-]+)?$/.test(value)
const text=(value:unknown,max:number):value is string=>typeof value==='string'&&!!value.trim()&&value.length<=max
const positive=(value:unknown):value is number=>Number.isSafeInteger(value)&&Number(value)>0&&Number(value)<=2147483647
const exact=(value:unknown,keys:readonly string[]):Record<string,unknown>=>{if(!isRecord(value)||Object.keys(value).some(key=>!keys.includes(key)))throw invalid();return value}
const invalid=()=>new WorkError('teloa/invalid-input','行业模板加载请求格式不正确。')
const corrupt=()=>new WorkError('teloa/storage-corrupt','行业模板加载记录损坏，已停止读取。')
export async function lockIndustryLoadUpgradeRequest(db:PoolClient,owner:string,requestId:string):Promise<void>{
 await db.query('select pg_advisory_xact_lock(hashtextextended($1,0))',[JSON.stringify(['industry-load-upgrade-request',owner,requestId])])
}
/**
 * `scope` 是业务范围标签，要能当任务、计划、群与资料的业务身份用；`domain` 只保留市场行业归类。
 * （`taskDefinition` 限 `[-a-zA-Z0-9_]+`、`resourceScopes` 限 `[a-zA-Z0-9_-]{1,64}`）。
 * 不合规的模板在进入写事务之前就拒绝，免得加载成功却在该范围下寸步难行。
 */
const scopeLabel=(value:string)=>{if(!isBusinessScopeDomain(value))throw new WorkError('teloa/invalid-input','行业模板的业务范围只能是 1–64 位字母、数字、下划线或连字符。')}
const owner=(value:string)=>{if(!text(value,128))throw new WorkError('teloa/forbidden','需要有效的本人身份。')}
const stamp=(value:unknown)=>{if(!(value instanceof Date)||!Number.isFinite(value.getTime()))throw corrupt();return value.toISOString()}
const same=(a:unknown,b:unknown)=>JSON.stringify(a)===JSON.stringify(b)
/**
 * 加载项状态是读取时投影：存储列只记录加载当时的可用性（`pending-adapter`/`skipped`），
 * 真实进展来自各类资源实例表，按本表联合查询后映射，绝不回写存储列。
 * 知识与岗位实例表用 `phase` 记录协调阶段，真正的启用状态在下游资料表与岗位表里，因此联接取真值。
 */
const instanceProjections:readonly {tables:readonly string[];sql:string}[]=[
 {tables:['teloa_industry_data_source_instances'],sql:'select item_instance_id,state from teloa_industry_data_source_instances where owner_id=$1 and item_instance_id=any($2::uuid[])'},
 {tables:['teloa_industry_execution_tool_instances'],sql:'select item_instance_id,state from teloa_industry_execution_tool_instances where owner_id=$1 and item_instance_id=any($2::uuid[])'},
 {tables:['teloa_industry_mcp_instances'],sql:'select item_instance_id,state from teloa_industry_mcp_instances where owner_id=$1 and item_instance_id=any($2::uuid[])'},
 {tables:['teloa_industry_plugin_instances'],sql:'select item_instance_id,state from teloa_industry_plugin_instances where owner_id=$1 and item_instance_id=any($2::uuid[])'},
 {tables:['teloa_industry_knowledge_instances','teloa_resources'],sql:'select k.item_instance_id,coalesce(r.status,k.phase) as state from teloa_industry_knowledge_instances k left join teloa_resources r on r.id=k.resource_id where k.owner_id=$1 and k.item_instance_id=any($2::uuid[])'},
 {tables:['teloa_industry_role_instances','teloa_roles'],sql:'select i.item_instance_id,coalesce(r.state,i.phase) as state from teloa_industry_role_instances i left join teloa_roles r on r.id=i.role_id where i.owner_id=$1 and i.item_instance_id=any($2::uuid[])'},
 {tables:['teloa_package_knowledge_adoptions','teloa_resources'],sql:'select a.item_instance_id,r.status as state from teloa_package_knowledge_adoptions a join teloa_resources r on r.owner_id=a.owner_id and r.id=a.resource_id where a.owner_id=$1 and a.item_instance_id=any($2::uuid[])'},
]
const loadStatuses:readonly IndustryLoadStatus[]=['active','unloaded','superseded']
/** 由 industry-instance-kit 管理状态与修订的四类实例表（定义在卸载协议模块）；这里复核键集确实是资源类型的子集。 */
const detachTableByKind=retireDetachTableByKind satisfies Partial<Record<IndustryLoadResourceKind,string>>
/**
 * 允许标记"沿用"的资源类型：只有存在实例投影的六类（四类 kit 实例 + 知识 + 岗位）才有可沿用的实例。
 * Skill 的使用关系按 (加载,加载项) 绑定，由独立的采用清单携带实际安装；不使用 carriedFrom。
 * 计划、任务与工作模板没有实例行，计划随升级一并暂停后须重建。
 * 三类业务定制声明（对象类型、业务视图、业务动作）同理：声明没有实例投影，继任加载上一律是全新的待接入项。
 */
const carryKinds:readonly IndustryLoadResourceKind[]=['data-source','execution-tool','mcp','plugin','knowledge','role']
const projectStatus=(state:unknown):IndustryLoadItemStatus=>['active','paused','restart-required'].includes(String(state))?'active':['withdrawn','retired','detached'].includes(String(state))?'detached':'instantiated'
/** 版本按 semver 拆成三段数字与预发布标识；构建元数据（`+`）不参与比较。 */
const parseVersion=(value:string)=>{
 const main=value.split('+')[0]!,dash=main.indexOf('-')
 return {core:(dash<0?main:main.slice(0,dash)).split('.').map(part=>Number.parseInt(part,10)),pre:dash<0?[]:main.slice(dash+1).split('.')}
}
/** 预发布标识：两段都是数字按数值比较，数字段低于非数字段，其余按 ASCII。 */
const compareIdentifier=(a:string,b:string)=>{
 const numberA=/^\d+$/.test(a),numberB=/^\d+$/.test(b)
 if(numberA&&numberB)return Number(a)-Number(b)
 if(numberA!==numberB)return numberA?-1:1
 return a<b?-1:a>b?1:0
}
/**
 * 升级只认更高的 semver 版本（§11）：先比三段数字；三段相同时无预发布高于有预发布，
 * 两者都有预发布则逐段比较，前缀相同时段数多的更高。版本完全相同即视为没有更高版本。
 */
const newerVersion=(candidate:string,current:string)=>{
 const next=parseVersion(candidate),now=parseVersion(current)
 for(let index=0;index<3;index++)if(next.core[index]!==now.core[index])return Number(next.core[index])>Number(now.core[index])
 if(!next.pre.length||!now.pre.length)return !next.pre.length&&!!now.pre.length
 for(let index=0;index<Math.max(next.pre.length,now.pre.length);index++){
  const a=next.pre[index],b=now.pre[index]
  if(a===undefined||b===undefined)return b===undefined
  const order=compareIdentifier(a,b)
  if(order!==0)return order>0
 }
 return false
}
const mappingHash=(items:readonly {localId:string;instanceId:string}[])=>createHash('sha256').update(JSON.stringify(items.map(item=>[item.localId,item.instanceId.toLowerCase()]).sort(([a],[b])=>a!<b!?-1:a!>b!?1:0))).digest('hex')

type Input={requestId:string;contentId:string;contentHash:string;knowledgeResetDigest?:string;teamIntent?:'create'|'prepare-archived';target:{kind:'new';spaceId:string;name:string}|{kind:'existing';spaceId:string;expectedVersion:number};spec:Record<string,unknown>}
function input(ownerId:string,value:unknown):Input{
 owner(ownerId);const row=exact(value,['requestId','contentId','contentHash','target','knowledgeResetDigest','teamIntent']),target=exact(row.target,['kind','spaceId','name','expectedVersion'])
 if(row.knowledgeResetDigest!==undefined&&!hash(row.knowledgeResetDigest))throw invalid()
 if(!uuid(row.requestId)||!uuid(row.contentId)||!hash(row.contentHash)||!uuid(target.spaceId))throw invalid()
 let normalized:Input['target']
 if(target.kind==='new'){exact(target,['kind','spaceId','name']);if(!text(target.name,80))throw invalid();normalized={kind:'new',spaceId:target.spaceId.toLowerCase(),name:target.name.trim()}}
 else if(target.kind==='existing'){exact(target,['kind','spaceId','expectedVersion']);if(!positive(target.expectedVersion))throw invalid();normalized={kind:'existing',spaceId:target.spaceId.toLowerCase(),expectedVersion:target.expectedVersion}}
 else throw invalid()
 if(row.teamIntent!==undefined&&(row.teamIntent!=='create'&&row.teamIntent!=='prepare-archived'||normalized.kind!=='existing'))throw invalid()
 const selection:Pick<Input,'knowledgeResetDigest'|'teamIntent'>={...(row.knowledgeResetDigest===undefined?{}:{knowledgeResetDigest:row.knowledgeResetDigest as string}),...(row.teamIntent===undefined?{}:{teamIntent:row.teamIntent})}
 const spec={contentId:row.contentId.toLowerCase(),contentHash:row.contentHash,target:normalized,...selection}
 return {requestId:row.requestId.toLowerCase(),...spec,spec}
}
type ResolvedIndustryLoadSourceSnapshot=Omit<IndustryLoadSourceSnapshot,'format'>&{scope:string}
type MarketResourceAdoptionPlan={
 entry:MarketLibraryEntry;
 reuse?:{loadId:string;itemInstanceId:string};
 candidate?:ReturnType<typeof teamResourceAdoptionContent>;
 current?:IndustryLoadRecord;
 upgrade?:Awaited<ReturnType<typeof prepareStandaloneResourceUpgrade>>;
 dataSourceChange?:MarketTeamResourcePreview['items'][number]['dataSourceChange'];
 employeeUpgrade?:{
  change?:EmployeeTemplatePlan;
  roleIds:string[];
  applicationDigest:string;
  knowledge:{candidate:{id:string;hash:string};digest:string;documents:{title:string}[]};
 };
}
type MarketTeamAdoptionMode='resources'|'employees'|'all'
type MarketAdoptionAuthority=()=>void|Promise<void>
type MarketAdoptionPreparation={mode?:MarketTeamAdoptionMode;outer?:TeamConfigurationChangeSet;candidate?:BusinessConfigurationCandidateV2}

export async function lockMarketTeamAdoptionRequest(db:PoolClient,ownerId:string,requestId:string):Promise<void>{
 await db.query('select pg_advisory_xact_lock(hashtextextended($1,0))',[JSON.stringify(['market-team-adoption',ownerId,requestId])])
}
type LoadConfiguration={scope:string;version:number;hash:string;recordAdoption?:boolean;source?:TeamPackageConfigurationSource}
function sourceSnapshot(value:unknown):ResolvedIndustryLoadSourceSnapshot{
 const hasScope=isRecord(value)&&Object.hasOwn(value,'scope')
 const row=exact(value,['templateId','templateVersion','title','domain','scope','description','resources','relations','entrypoints','format'])
 if(row.format!==undefined&&row.format!=='teloa.business-package/v5')throw corrupt()
 if(!id(row.templateId)||!semver(row.templateVersion)||!text(row.title,120)||!text(row.domain,80)||hasScope&&!text(row.scope,80)||typeof row.description!=='string'||row.description.length>2000||!Array.isArray(row.resources)||!row.resources.length||row.resources.length>500||!Array.isArray(row.relations)||row.relations.length>2000||!Array.isArray(row.entrypoints)||row.entrypoints.length>500)throw corrupt()
 const resources=row.resources.map(value=>{
  const hasSourceNoun=isRecord(value)&&Object.hasOwn(value,'sourceNoun')
  const item=exact(value,['localId','kind','title','version','required','available','modelDependencies','skillName','skillNameDigest','definitionSource',...(hasSourceNoun?['sourceNoun']:[])])
  if(Object.hasOwn(item,'skillName')!==Object.hasOwn(item,'skillNameDigest')||Object.hasOwn(item,'skillName')&&(item.kind!=='skill'||typeof item.skillName!=='string'||!(/^[a-z0-9]+(?:-[a-z0-9]+)*$/).test(item.skillName)||!hash(item.skillNameDigest)))throw corrupt()
  const invalidNoun=hasSourceNoun&&(
   item.kind!=='data-source'||typeof item.sourceNoun!=='string'||!item.sourceNoun.trim()||
   item.sourceNoun!==item.sourceNoun.trim()||item.sourceNoun.length>12||/[\x00-\x1f\x7f]/.test(item.sourceNoun)
  )
  if(!id(item.localId)||!kinds.includes(item.kind as IndustryLoadResourceKind)||!text(item.title,120)||!semver(item.version)||typeof item.required!=='boolean'||typeof item.available!=='boolean'||invalidNoun)throw corrupt()
  const definitionSource=item.definitionSource===undefined?undefined:readIndustryDefinitionSource(item.definitionSource)
  if(definitionSource&&(!item.available||!isIndustryPinnedDefinitionKind(item.kind)||definitionSource.resourceId!==undefined&&!isIndustryPackageVersionSelectionKind(item.kind)))throw corrupt()
  return {localId:item.localId,kind:item.kind as IndustryLoadResourceKind,title:item.title.trim(),version:item.version,required:item.required,available:item.available,
   ...(hasSourceNoun?{sourceNoun:item.sourceNoun as string}:{}),...(item.skillName===undefined?{}:{skillName:item.skillName as string,skillNameDigest:item.skillNameDigest as string}),
   ...industryResourceModelDependencies(item.kind,item.modelDependencies),
   ...(definitionSource?{definitionSource}:{})}
 })
 const ids=new Set(resources.map(item=>item.localId));if(ids.size!==resources.length)throw corrupt()
 const relations=row.relations.map(value=>{const link=exact(value,['kind','from','to']);if(!text(link.kind,80)||!id(link.from)||!id(link.to)||!ids.has(link.from)||!ids.has(link.to))throw corrupt();return {kind:link.kind.trim(),from:link.from,to:link.to}})
 const entrypoints=row.entrypoints.map(value=>{if(!id(value)||!ids.has(value))throw corrupt();return value})
 if(new Set(entrypoints).size!==entrypoints.length||resources.some(item=>item.required&&!item.available))throw new WorkError('teloa/source-unavailable','行业模板包含不可用的必需资源。')
 return {templateId:row.templateId,templateVersion:row.templateVersion,title:row.title.trim(),domain:row.domain.trim(),scope:(hasScope?row.scope as string:row.domain).trim(),description:row.description.trim(),resources,relations,entrypoints}
}

export async function initializeIndustryLoads(pool:Pool):Promise<void>{
 // 加载表的外键指向业务空间表；空间表连同 `kind` 列与唯一索引统一由业务空间模块定义，这里先建好再建加载表。
 await initializeBusinessSpaces(pool)
 await initializeTeamWorkLifecycle(pool)
 await initializeTeamPurgeDatabaseAdmission(pool)
 await pool.query(`
 select pg_advisory_xact_lock(hashtextextended('teloa-industry-loads-schema:'||current_schema(),0));
 create table if not exists teloa_industry_loads(id uuid primary key,owner_id text not null,content_id uuid not null,content_hash text not null check(content_hash ~ '^[0-9a-f]{64}$'),template_id text not null,template_version text not null,template_title text not null,domain text not null,scope text not null,description text not null,source_snapshot jsonb not null check(jsonb_typeof(source_snapshot)='object'),space_id uuid not null,space_version integer not null check(space_version>0),mapping_hash text check(mapping_hash ~ '^[0-9a-f]{64}$'),relations jsonb not null check(jsonb_typeof(relations)='array'),entrypoints jsonb not null check(jsonb_typeof(entrypoints)='array'),created_at timestamptz not null,foreign key(space_id,owner_id) references teloa_business_spaces(id,owner_id));
 alter table teloa_industry_loads add column if not exists status text not null default 'active';
 alter table teloa_industry_loads add column if not exists configuration_adoption jsonb check(jsonb_typeof(configuration_adoption)='object');
 alter table teloa_industry_loads add column if not exists standalone_resource_id text;
 -- 历史加载保留；同一内容只能有一条生效加载，卸载后可建立新的加载代次。
 drop index if exists teloa_industry_loads_source_identity;
 create unique index teloa_industry_loads_source_identity on teloa_industry_loads(owner_id,space_id,content_id,content_hash) where status='active';
 create index if not exists teloa_industry_loads_scope_active on teloa_industry_loads(owner_id,scope,id) where status='active';
 -- 先建立新身份索引，再按列集移除旧约束；不依赖 PostgreSQL 自动截短后的名称，不改既有加载与映射。
 do $migration$ declare previous record; begin
  for previous in select c.conname from pg_constraint c where c.conrelid='teloa_industry_loads'::regclass and c.contype='u'
   and (select array_agg(a.attname::text order by a.attname) from unnest(c.conkey) k(attnum) join pg_attribute a on a.attrelid=c.conrelid and a.attnum=k.attnum)=array['content_hash','owner_id','space_id']::text[]
  loop execute format('alter table teloa_industry_loads drop constraint %I',previous.conname); end loop;
 end $migration$;
 alter table teloa_industry_loads add column if not exists scope text;
 update teloa_industry_loads set scope=domain where scope is null;
 alter table teloa_industry_loads alter column scope set not null;
 alter table teloa_industry_loads add column if not exists mapping_hash text check(mapping_hash ~ '^[0-9a-f]{64}$');
 create table if not exists teloa_industry_load_items(load_id uuid not null references teloa_industry_loads(id),local_id text not null,instance_id uuid not null unique,kind text not null,title text not null,version text not null,required boolean not null,status text not null check(status in ('pending-adapter','skipped')),primary key(load_id,local_id));
 create table if not exists teloa_industry_load_requests(owner_id text not null,request_id uuid not null,request_spec jsonb not null check(jsonb_typeof(request_spec)='object'),load_id uuid not null references teloa_industry_loads(id),primary key(owner_id,request_id));
 alter table if exists teloa_market_employee_adoption_requests rename to teloa_market_team_adoption_requests;
 alter index if exists teloa_market_employee_adoption_scope rename to teloa_market_team_adoption_scope;
 create table if not exists teloa_market_team_adoption_requests(owner_id text not null,request_id uuid not null,scope text not null,
  request_spec jsonb not null check(jsonb_typeof(request_spec)='object'),receipt jsonb not null check(jsonb_typeof(receipt)='object'),primary key(owner_id,request_id));
 alter table teloa_market_team_adoption_requests add column if not exists employee_only boolean not null default true;
 create index if not exists teloa_market_team_adoption_scope on teloa_market_team_adoption_requests(owner_id,scope);
 create table if not exists teloa_industry_load_request_repairs(owner_id text not null,request_id uuid not null,original_load_id uuid not null references teloa_industry_loads(id),corrected_load_id uuid not null references teloa_industry_loads(id),request_spec jsonb not null check(jsonb_typeof(request_spec)='object'),repaired_at timestamptz not null,primary key(owner_id,request_id),foreign key(owner_id,request_id) references teloa_industry_load_requests(owner_id,request_id),check(original_load_id<>corrected_load_id));
 alter table teloa_industry_loads add column if not exists status text not null default 'active';
 alter table teloa_industry_loads add column if not exists unloaded_at timestamptz;
 alter table teloa_industry_loads drop constraint if exists teloa_industry_loads_status_check;
 alter table teloa_industry_loads add constraint teloa_industry_loads_status_check check(status in ('active','unloaded','superseded'));
 create table if not exists teloa_industry_load_unload_requests(owner_id text not null,request_id uuid not null,request_spec jsonb not null check(jsonb_typeof(request_spec)='object'),load_id uuid not null references teloa_industry_loads(id),primary key(owner_id,request_id));
 alter table teloa_industry_loads add column if not exists reloads uuid references teloa_industry_loads(id);
 alter table teloa_industry_loads add column if not exists supersedes uuid references teloa_industry_loads(id);
 alter table teloa_industry_load_items add column if not exists carried_from uuid;
 create table if not exists teloa_industry_load_upgrade_requests(owner_id text not null,request_id uuid not null,request_spec jsonb not null check(jsonb_typeof(request_spec)='object'),load_id uuid not null references teloa_industry_loads(id),successor_load_id uuid not null references teloa_industry_loads(id),primary key(owner_id,request_id));
 create table if not exists teloa_industry_upgrade_plans(owner_id text not null,load_id uuid not null references teloa_industry_loads(id),successor_load_id uuid not null references teloa_industry_loads(id),choices jsonb not null check(jsonb_typeof(choices)='object'),diff_digest text not null check(diff_digest ~ '^[0-9a-f]{64}$'),created_at timestamptz not null,primary key(owner_id,successor_load_id));
 alter table teloa_industry_upgrade_plans add column if not exists skill_adoptions jsonb check(jsonb_typeof(skill_adoptions)='object');
 alter table teloa_industry_upgrade_plans add column if not exists skill_adoptions_digest text check(skill_adoptions_digest ~ '^[a-f0-9]{64}$');
 alter table teloa_industry_upgrade_plans add column if not exists application_adoptions jsonb check(jsonb_typeof(application_adoptions)='object');
 alter table teloa_industry_upgrade_plans add column if not exists application_adoptions_digest text check(application_adoptions_digest ~ '^[a-f0-9]{64}$');
 alter table teloa_industry_upgrade_plans drop constraint if exists teloa_industry_upgrade_skill_pair;
 alter table teloa_industry_upgrade_plans add constraint teloa_industry_upgrade_skill_pair check((skill_adoptions is null)=(skill_adoptions_digest is null));
 alter table teloa_industry_upgrade_plans drop constraint if exists teloa_industry_upgrade_application_pair;
 alter table teloa_industry_upgrade_plans add constraint teloa_industry_upgrade_application_pair check((application_adoptions is null)=(application_adoptions_digest is null));
 create or replace function teloa_industry_upgrade_skill_immutable() returns trigger language plpgsql as $body$ begin
  ${artifactPurgeDeleteAdmission(['owner_id','successor_load_id'])}
  if old.skill_adoptions is not null or old.application_adoptions is not null then raise exception 'industry upgrade adoption history is immutable'; end if;
  if TG_OP='DELETE' then return old; end if; return new;
 end $body$;
 drop trigger if exists teloa_industry_upgrade_skill_immutable on teloa_industry_upgrade_plans;
 create trigger teloa_industry_upgrade_skill_immutable before update or delete on teloa_industry_upgrade_plans for each row execute function teloa_industry_upgrade_skill_immutable();
 `)
 await initializeTeamConfigurationRevisions(pool)
 await initializeIndustryLoadRestorations(pool)
}


export class IndustryLoadService{
 readonly pool:Pool;readonly identity:{id:()=>string;now:()=>string};readonly source:IndustryLoadSource
 /** 只有卸载需要持续计划服务；其余读写路径不用，因此保持可选，未接入时卸载仍在生效的计划会显式失败。 */
 readonly plans:IndustryLoadPlanPort|undefined
 /** 只有升级里的 `use-template` 需要岗位服务；未接入时带该选择的升级显式失败，其余路径不受影响。 */
 readonly roles:IndustryLoadRolePort|undefined
 /** 目标锁定按版本判定；缺省读环境配置。显式注入只为让测试同时覆盖两条分支，不必改环境变量。 */
 readonly edition:IndustryLoadEdition
 readonly configurationUpgrade:(()=>Promise<IndustryConfigurationUpgradeService>)|undefined
 constructor(pool:Pool,identity:{id:()=>string;now:()=>string},source:IndustryLoadSource,plans?:IndustryLoadPlanPort,roles?:IndustryLoadRolePort,edition:IndustryLoadEdition=readEdition(),configurationUpgrade?:()=>Promise<IndustryConfigurationUpgradeService>){this.pool=pool;this.identity=identity;this.source=source;this.plans=plans;this.roles=roles;this.edition=edition;this.configurationUpgrade=configurationUpgrade}
 /**
  * 个人版的加载目标锁定（规格 §3.3）：只能加载到本人空间，不能顺手开新空间。
  *
  * 判据以「本人空间已引导」为前提：本人空间是这条规则要锁定的那个目标，还没有它时任何目标都无从比较，
  * 不加这个前提会让尚未引导的装配连 `kind:'existing'` 都无法通过，服务整体不可用。
  * 真实宿主装配在服务对外之前就调过 `ensurePersonal`，因此锁定在真实路径上始终生效。
  */
 private async assertTarget(ownerId:string,target:Input['target']):Promise<void>{
  if(this.edition!=='personal')return
  const personal=(await this.pool.query("select id from teloa_business_spaces where owner_id=$1 and kind='personal'",[ownerId])).rows[0]
  // 前提由宿主装配保证：`BusinessSpaceService.ensurePersonal` 在服务对外之前跑过一次。
  // 真落到这里说明装配顺序出了问题，锁定无从比较——不静默放行，先把它记出来。
  if(!personal){console.warn('[teloa] 个人版加载目标锁定未生效：本人工作空间尚未引导，请确认装配时已调用 ensurePersonal。');return}
  if(target.kind==='new')throw new WorkError('teloa/forbidden','个人版只有一个工作空间，新建空间是专业版 / 企业版功能。')
  if(target.spaceId!==String(personal.id).toLowerCase())throw new WorkError('teloa/forbidden','个人版只能加载到本人工作空间。')
 }
 private async read(db:PoolClient,ownerId:string,loadId:string):Promise<IndustryLoadRecord>{
  const row=(await db.query("select l.*,s.name as space_name,s.version as current_space_version,old.template_version as superseded_version,exists(select 1 from teloa_industry_load_restorations proof where proof.load_id=l.id) as has_restoration,g.request_id as unload_request_id,g.started_at as unload_started_at,g.checked_at as unload_checked_at,g.blockers as unload_blockers from teloa_industry_loads l join teloa_business_spaces s on s.id=l.space_id and s.owner_id=l.owner_id left join teloa_industry_loads old on old.id=l.supersedes and old.owner_id=l.owner_id left join teloa_team_work_gates g on g.owner_id=l.owner_id and g.load_id=l.id and g.state='draining' where l.id=$1",[loadId])).rows[0]
  if(!row)throw new WorkError('teloa/forbidden','行业模板加载记录不存在或不属于当前本人。')
  if(row.owner_id!==ownerId)throw new WorkError('teloa/forbidden','行业模板加载记录不存在或不属于当前本人。')
  const itemRows=(await db.query('select * from teloa_industry_load_items where load_id=$1 order by local_id',[loadId])).rows
  const restoration=await readIndustryLoadRestorationInTransaction(db,ownerId,row,itemRows)
  const reloadSource=row.reloads===null?undefined:(await db.query('select owner_id,content_id,content_hash,space_id,status,source_snapshot from teloa_industry_loads where id=$1',[row.reloads])).rows[0]
  const planRow=(await db.query('select choices,diff_digest,created_at,skill_adoptions,skill_adoptions_digest,application_adoptions,application_adoptions_digest from teloa_industry_upgrade_plans where owner_id=$1 and successor_load_id=$2',[ownerId,loadId])).rows[0]
  // 沿用项的实例挂在被替代的加载上，因此按实例身份（全表唯一）而不是按加载查询，两类身份一次取齐。
  const instanceStates=await this.instanceStates(db,ownerId,itemRows.flatMap(item=>[item.instance_id,item.carried_from]).filter((value):value is string=>uuid(value)))
  try{
   const snapshot=sourceSnapshot(row.source_snapshot)
   if(snapshot.resources.some(item=>item.skillName!==undefined&&item.skillNameDigest!==industrySkillNameDigest(row.content_id,row.content_hash,item.localId,item.version,item.skillName)||
    item.definitionSource&&(item.definitionSource.contentId===row.content_id||row.supersedes===null&&row.reloads===null&&!restoration)))throw Error()
   if(row.reloads!==null&&(!uuid(row.reloads)||row.supersedes!==null||!reloadSource||reloadSource.owner_id!==row.owner_id||reloadSource.content_id!==row.content_id||reloadSource.content_hash!==row.content_hash||!same(sourceSnapshot(reloadSource.source_snapshot),snapshot)||reloadSource.space_id!==row.space_id||reloadSource.status!=='unloaded'))throw Error()
   if(!loadStatuses.includes(row.status)||(row.status==='unloaded')!==(row.unloaded_at!==null))throw Error()
   // 继任血缘三件事同生共死：`supersedes` 指向的旧加载、它的模板版本与那次升级的计划，缺一即视为记录损坏。
   const superseded=row.supersedes===null?undefined:row.supersedes
   if((superseded!==undefined)!==!!planRow||(superseded!==undefined)!==(row.superseded_version!==null))throw Error()
   if(superseded!==undefined&&(!uuid(superseded)||!semver(row.superseded_version)||!hash(planRow.diff_digest)))throw Error()
   const upgrade:IndustryLoadUpgrade|undefined=superseded===undefined?undefined:{loadId:superseded,templateVersion:row.superseded_version,choices:readIndustryUpdateChoices(planRow.choices),diffDigest:planRow.diff_digest,createdAt:stamp(planRow.created_at)}
   if(!uuid(row.id)||!uuid(row.content_id)||!hash(row.content_hash)||row.template_id!==snapshot.templateId||row.template_version!==snapshot.templateVersion||row.template_title!==snapshot.title||row.domain!==snapshot.domain||row.scope!==snapshot.scope||row.description!==snapshot.description||!uuid(row.space_id)||!positive(row.space_version)||!positive(row.current_space_version)||row.current_space_version<row.space_version||!text(row.space_name,80)||!Array.isArray(row.relations)||!Array.isArray(row.entrypoints))throw Error()
   const items:IndustryLoadItem[]=itemRows.map(item=>{if(!id(item.local_id)||!uuid(item.instance_id)||!kinds.includes(item.kind)||!text(item.title,120)||!semver(item.version)||typeof item.required!=='boolean'||!['pending-adapter','skipped'].includes(item.status)||item.required&&item.status==='skipped')throw Error();if(item.carried_from!==null&&(superseded===undefined&&!uuid(row.reloads)&&!restoration||!uuid(item.carried_from)))throw Error();return {localId:item.local_id,instanceId:item.instance_id,kind:item.kind,title:item.title,version:item.version,required:item.required,status:item.status,...(item.carried_from===null?{}:{carriedFrom:item.carried_from})}})
   if(upgrade&&planRow){
    if((planRow.skill_adoptions===null)!==(planRow.skill_adoptions_digest===null))throw Error()
    if(planRow.skill_adoptions!==null){
     const fixed=readIndustrySkillUpgradeSnapshot(planRow.skill_adoptions,{previousLoadId:upgrade.loadId,contentId:row.content_id,items})
     if(industrySkillUpgradeSnapshotDigest(ownerId,upgrade.loadId,row.id,fixed)!==planRow.skill_adoptions_digest)throw Error()
     upgrade.skillAdoptions=fixed
    }
    if((planRow.application_adoptions===null)!==(planRow.application_adoptions_digest===null))throw Error()
    if(planRow.application_adoptions!==null){const fixed=readIndustryApplicationUpgradePreview(planRow.application_adoptions);if(fixed.loadId!==upgrade.loadId||fixed.candidateContentId!==row.content_id||industryApplicationUpgradeDigest(ownerId,upgrade.loadId,row.id,fixed)!==planRow.application_adoptions_digest)throw Error();upgrade.applicationAdoptions=fixed}
   }
   const carried=items.flatMap(item=>item.carriedFrom?[item.carriedFrom]:[]);if(new Set(carried).size!==carried.length)throw Error()
   const byLocal=new Map(items.map(item=>[item.localId,item])),byInstance=new Set(items.map(item=>item.instanceId));if(byLocal.size!==items.length||byInstance.size!==items.length||items.length!==snapshot.resources.length||row.mapping_hash!==mappingHash(items))throw Error()
   const standaloneResourceId=row.standalone_resource_id
   if(standaloneResourceId!==null&&(!isMarketTeamResourceKind(byLocal.get(standaloneResourceId)?.kind)||byLocal.get(standaloneResourceId)?.status==='skipped'||row.relations.length))throw Error()
   for(const expected of snapshot.resources){const actual=byLocal.get(expected.localId);if(!actual||actual.kind!==expected.kind||actual.title!==expected.title||actual.version!==expected.version||actual.required!==expected.required||actual.status!==(expected.available?'pending-adapter':'skipped'))throw Error()}
   const relations=row.relations.map((value:unknown)=>{const link=exact(value,['kind','from','to']);if(!text(link.kind,80)||!uuid(link.from)||!uuid(link.to)||!byInstance.has(link.from)||!byInstance.has(link.to))throw Error();return {kind:link.kind,from:link.from,to:link.to}})
   const entrypoints=row.entrypoints.map((value:unknown)=>{if(!uuid(value)||!byInstance.has(value))throw Error();return value})
   const expectedRelations=snapshot.relations.map(link=>({kind:link.kind,from:byLocal.get(link.from)!.instanceId,to:byLocal.get(link.to)!.instanceId})),expectedEntrypoints=snapshot.entrypoints.map(local=>byLocal.get(local)!.instanceId)
   if(!same(relations,expectedRelations)||!same(entrypoints,expectedEntrypoints))throw Error()
   // 沿用项自己没有实例，状态取来源实例的真实状态——这才是「沿用 vN 实例」在目录上看得见的含义。
   // 看板随完整业务配置采用，不走资源实例表；按同一加载的采用回执核对，不能仅因业务内存在其他看板就判已准备。
   const adoption=row.configuration_adoption==null?undefined:readTeamPackageConfigurationAdoption(row.configuration_adoption)
   if(adoption&&!items.some(item=>item.localId===adoption.resourceId&&item.kind==='business-configuration'&&item.status!=='skipped'))throw corrupt()
   const configurationPrepared=row.status==='active'&&items.some(item=>item.kind==='business-configuration'&&item.status!=='skipped')?await this.configurationPrepared(db,ownerId,row,adoption):new Set<string>()
   const resourcesByLocal=new Map(snapshot.resources.map(item=>[item.localId,item]))
   const projected=items.map(item=>{
    const source=resourcesByLocal.get(item.localId)!
    const state=item.kind==='business-configuration'&&item.status!=='skipped'&&configurationPrepared.has(item.localId)?'active':instanceStates.get(item.instanceId.toLowerCase())??(item.carriedFrom?instanceStates.get(item.carriedFrom.toLowerCase()):undefined)
    return {...item,...state?{status:state as IndustryLoadItemStatus}:{},...industryResourceModelDependencies(item.kind,source.modelDependencies),
     ...source.definitionSource?{definitionSource:source.definitionSource}:{}}
   })
   const pendingUnload=readTeamUnloadProgress(row)
   if(pendingUnload&&row.status!=='active')throw corrupt()
   return {...(pendingUnload?{pendingUnload}:{}),id:row.id,ownerId:row.owner_id,contentId:row.content_id,contentHash:row.content_hash,templateId:row.template_id,templateVersion:row.template_version,templateTitle:row.template_title,domain:row.domain,scope:row.scope,description:row.description,targetVersion:row.space_version,space:{id:row.space_id,name:row.space_name,version:row.current_space_version,scope:row.scope},items:projected,relations,entrypoints,createdAt:stamp(row.created_at),mappingHash:row.mapping_hash as string,status:row.status as IndustryLoadStatus,...(standaloneResourceId===null?{}:{standaloneResourceId}),...(row.unloaded_at===null?{}:{unloadedAt:stamp(row.unloaded_at)}),...(upgrade?{upgrade}:{}),...(restoration?{restoration}:{})}
  }catch(error){if(error instanceof WorkError&&error.code==='teloa/forbidden')throw error;throw corrupt()}
 }
 /** 配置采用的持久回执与加载身份、固定内容、业务及版本一致时，资源目录显示已采用。 */
 private async configurationPrepared(db:PoolClient,ownerId:string,load:Record<string,unknown>,adoption?:TeamPackageConfigurationAdoption):Promise<Set<string>>{
  if(adoption){
   const fixed=await db.query(`select 1 from teloa_business_configuration_versions v
    join teloa_business_configuration_heads h using(owner_id,scope_id)
    where v.owner_id=$1 and v.scope_id=$2 and v.version=$3 and v.hash=$4 and h.version>=v.version`,[ownerId,load.scope,adoption.version,adoption.hash])
   if(!fixed.rowCount)throw corrupt()
   return new Set([adoption.resourceId])
  }
  const prepared=new Set<string>(),present=await this.present(db,['teloa_business_setup_plans','teloa_business_dashboard_preparations','teloa_business_configuration_drafts','teloa_business_configuration_heads','teloa_business_configuration_versions'])
  if(!present.has('teloa_business_configuration_heads')||!present.has('teloa_business_configuration_versions'))return prepared
  if(present.has('teloa_business_setup_plans')){
   const result=await db.query(`select resource->>'id' as resource_id from teloa_business_setup_plans p
    join teloa_business_configuration_heads h on h.owner_id=p.owner_id and h.scope_id=$3
    join teloa_business_configuration_versions v on v.owner_id=h.owner_id and v.scope_id=h.scope_id
     and v.version::text=p.body#>>'{plan,adoption,configuration,version}' and v.hash=p.body#>>'{plan,adoption,configuration,configurationHash}'
    cross join lateral jsonb_array_elements(p.body#>'{plan,resources}') resource
    where p.owner_id=$1 and p.body#>>'{plan,state}'='applied' and p.body#>>'{plan,adoption,loadId}'=$2
     and p.body#>>'{plan,adoption,contentId}'=$4 and p.body#>>'{plan,adoption,contentHash}'=$5
     and p.body#>>'{plan,adoption,configuration,scope}'=$3 and h.version>=v.version and resource->>'kind'='business-configuration'`,[ownerId,load.id,load.scope,load.content_id,load.content_hash])
   for(const row of result.rows)if(id(row.resource_id))prepared.add(row.resource_id)
  }
  // 兼容原“添加业务”导入：看板准备和采用已有独立持久记录，不能只认新版完整方案。
  if(present.has('teloa_business_dashboard_preparations')&&present.has('teloa_business_configuration_drafts')){
   const result=await db.query(`select p.source->>'resourceId' as resource_id from teloa_business_dashboard_preparations p
    join teloa_business_configuration_drafts d on d.owner_id=p.owner_id and d.id=p.draft_id and d.status='applied' and d.scope_id=$2
    join teloa_business_configuration_heads h on h.owner_id=d.owner_id and h.scope_id=d.scope_id
    join teloa_business_configuration_versions v on v.owner_id=d.owner_id and v.scope_id=d.scope_id and v.version=d.base_version+1
    where p.owner_id=$1 and p.source->>'contentId'=$3 and p.source->>'contentHash'=$4 and h.version>=v.version`,[ownerId,load.scope,load.content_id,load.content_hash])
   for(const row of result.rows)if(id(row.resource_id))prepared.add(row.resource_id)
  }
  return prepared
 }
 /** 只读地汇总给定加载项身份在六张资源实例表中的真实状态；缺表的实例种类直接跳过。 */
 private async instanceStates(db:PoolClient,ownerId:string,itemInstanceIds:readonly string[]):Promise<Map<string,IndustryLoadItemStatus>>{
  const states=new Map<string,IndustryLoadItemStatus>()
  if(!itemInstanceIds.length)return states
  const names=[...new Set(instanceProjections.flatMap(row=>row.tables))]
  const present=new Set((await db.query('select name from unnest($1::text[]) as name where to_regclass(name) is not null',[names])).rows.map(row=>row.name as string))
  const parts=instanceProjections.filter(row=>row.tables.every(table=>present.has(table))).map((row,index)=>`select p.*,${index} as projection from (${row.sql}) p`)
  if(!parts.length)return states
  for(const row of (await db.query(parts.join(' union all ')+' order by projection',[ownerId,[...itemInstanceIds]])).rows){if(!uuid(row.item_instance_id))throw corrupt();states.set(row.item_instance_id.toLowerCase(),projectStatus(row.state))}
  return states
 }
 /** 读取加载项在存储列上的原始状态；实例化前置检查与固定来源核验都以它为准，不受投影影响。 */
 async storedItemStatus(db:Pool|PoolClient,ownerId:string,itemInstanceId:string):Promise<IndustryLoadStoredStatus>{
  owner(ownerId);if(!uuid(itemInstanceId))throw invalid()
  const row=(await db.query('select i.status from teloa_industry_load_items i join teloa_industry_loads l on l.id=i.load_id where i.instance_id=$1 and l.owner_id=$2',[itemInstanceId.toLowerCase(),ownerId])).rows[0]
  if(!row||!['pending-adapter','skipped'].includes(row.status))throw corrupt()
  return row.status as IndustryLoadStoredStatus
 }
 async create(ownerId:string,value:unknown,management?:IndustryLoadManagement):Promise<IndustryLoadRecord>{return this.createWithConfiguration(ownerId,value,undefined,management)}
 private async marketAdoptionSpace(db:PoolClient,ownerId:string,scope:string):Promise<string>{
  const target=(await db.query(`select s.space_id,p.kind from teloa_business_scopes s
   join teloa_business_spaces p on p.id=s.space_id and p.owner_id=s.owner_id
   where s.owner_id=$1 and s.scope=$2 and s.kind='domain'`,[ownerId,scope])).rows[0]
  if(!target||this.edition==='personal'&&target.kind!=='personal')throw new WorkError('teloa/forbidden','请选择本人已有业务作为采用方。')
  return target.space_id as string
 }
 private async prepareMarketAdoptions(db:PoolClient,ownerId:string,selection:MarketTeamResourceSelection,market:MarketContentStore,mode:MarketTeamAdoptionMode,lock:boolean,assertCurrent:MarketAdoptionAuthority,configuration?:BusinessConfigurationCandidateV2){
  const {scope,entryIds}=selection,actor={ownerId,kind:'human'} as const
  const entries=await readInstalledMarketLibraryEntries(db,ownerId,entryIds)
  if(entries.some(entry=>!entry.identity||(entry.kind==='role'?mode==='resources':mode==='employees'||!isMarketTeamResourceKind(entry.kind))))throw new WorkError('teloa/invalid-input','请选择已安装且支持此操作的资源。')
  if(new Set(entries.map(entry=>marketResourceIdentityKey(entry.identity!))).size!==entries.length)throw new WorkError('teloa/conflict','同一资源每次只能选择一个版本。')
  const existing=(await db.query(`select l.id load_id,i.instance_id,i.version,s.namespace,s.name
   from teloa_industry_loads l
   join teloa_industry_load_items i on i.load_id=l.id and i.status='pending-adapter'
   join teloa_market_resource_sources s on s.owner_id=l.owner_id and s.content_id=l.content_id and s.local_id=i.local_id and s.version=i.version
   where l.owner_id=$1 and l.scope=$2 and l.status='active'
    and (($4<>'employees' and l.standalone_resource_id=i.local_id) or ($4<>'resources' and i.kind='role'))
    and (s.namespace,s.name) in (
    select namespace,name from jsonb_to_recordset($3::jsonb) wanted(namespace text,name text))
   order by l.id,i.instance_id`,[ownerId,scope,JSON.stringify(entries.map(entry=>entry.identity)),mode])).rows
  const plans:MarketResourceAdoptionPlan[]=[],originals=new Map<string,MarketContent>()
  const replacing=new Set(existing.filter(row=>entries.some(entry=>entry.identity!.namespace===row.namespace&&entry.identity!.name===row.name&&entry.version!==row.version)).map(row=>row.load_id))
  let definitions:BusinessDefinitionBundleVersioned[]|undefined,actionIds:Set<string>|undefined
  const scopeDefinitions=async()=>{
   if(!definitions){
    const reader=new BusinessDefinitionSourceReader(market,this,{activeSourceIds},new BusinessLocalDefinitionService(this.pool,this.identity),new BusinessConfigurationStore(this.pool))
    definitions=configuration?await reader.forConfigurationCandidateVersioned(db,ownerId,configuration):await reader.forScopeVersioned(db,ownerId,scope)
   }
   return definitions
  }
  let remainingActions:Awaited<ReturnType<typeof readStandaloneBusinessActions>>|undefined
  const keptActions=async()=>remainingActions??=(await readStandaloneBusinessActions(db,ownerId,scope)).filter(action=>!replacing.has(action.source.loadId))
  if(configuration)assertStandaloneBusinessActionDependencies(await keptActions(),await scopeDefinitions())
  const fixed=async(contentId:string)=>{
   const content=originals.get(contentId)??await market.getInTransaction(db,actor,{contentId},lock)
   originals.set(contentId,content);return content
  }
  for(const entry of entries){
   const matches=existing.filter(item=>item.namespace===entry.identity!.namespace&&item.name===entry.identity!.name)
   if(matches.length>1)throw new WorkError('teloa/conflict','此业务有多处采用该资源，请先核对实际使用方。')
   const adopted=matches[0],current=adopted?await this.read(db,ownerId,adopted.load_id):undefined
   if(current&&(current.scope!==scope||!current.items.some(item=>item.kind===entry.kind&&item.instanceId===adopted.instance_id)))throw corrupt()
   if(current&&adopted.version===entry.version){
    // 同一版本可随不同包声明依赖。采用须沿用已安装工件的原来源。
    const direct=current.contentId===entry.source.contentId&&current.contentHash===entry.source.contentHash
    if(!direct&&!(await db.query(`select 1 from teloa_market_team_adoption_requests request
     cross join lateral jsonb_array_elements(request.receipt->'items') adopted(value)
     join teloa_industry_loads original on original.owner_id=request.owner_id and original.id::text=adopted.value->>'loadId'
     where request.owner_id=$1 and request.scope=$2 and adopted.value->>'entryId'=$3
      and original.scope=$2 and original.content_id=$4 and original.content_hash=$5 limit 1`,
    [ownerId,scope,entry.id,current.contentId,current.contentHash])).rowCount)throw new WorkError('teloa/conflict','当前团队的同版本资源来自另一份采用，请核对其依赖。')
    plans.push({entry,current,reuse:{loadId:current.id,itemInstanceId:adopted.instance_id}})
    continue
   }
   await assertCurrent()
   const original=await fixed(entry.source.contentId),candidate=teamResourceAdoptionContent(original,entry,scope,entry.id)
   if(candidate.action){
    const bundles=await scopeDefinitions()
    actionIds??=new Set([...bundles.flatMap(bundle=>bundle.actions.map(action=>action.definition.id)),
     ...(await keptActions()).map(action=>action.definition.id)])
    assertBusinessActionObject(candidate.action,bundles.flatMap(bundle=>bundle.objectTypes).find(record=>record.definition.id===candidate.action!.objectType))
    if(actionIds.has(candidate.action.id))throw new WorkError('teloa/conflict','此业务已使用同标识的动作，请先核对当前采用。')
    actionIds.add(candidate.action.id)
   }
   if(!current){plans.push({entry,candidate});continue}
   if(current.status!=='active')throw corrupt()
   const base=await fixed(current.contentId)
   if(base.hash!==current.contentHash)throw corrupt()
   if(candidate.employee){
    if(!adopted||base.logicalId!==candidate.employee.templateId||!isRecord(base.metadata.identity)||
     base.metadata.identity.namespace!=='teloa.employee-adoption'||base.metadata.purpose!=='employee')
     throw new WorkError('teloa/conflict','当前员工模板随团队包采用，请在该包的版本更新中调整。')
    const prior=current.items.find(item=>item.instanceId===adopted.instance_id)!
    const tables=await this.present(db,['teloa_roles','teloa_industry_role_instances','teloa_plans','teloa_industry_plan_sources','teloa_task_runs','teloa_task_run_skill_refs','teloa_skill_installations','teloa_skill_install_usages'])
    const roleIds=await industryUpgradeEmployeeIds(db,ownerId,current.id,tables,lock)
    const role=await readAdoptedEmployeeTemplateRole(db,ownerId,current,prior,lock)
    const source=createIndustryLoadSource({get:(actor,input)=>market.getInTransaction(db,actor,input,lock)})
    const origin=await source.read(ownerId,original.id,original.hash),ids=new Set(candidate.resources.map(item=>item.id))
    const snapshot={...origin,scope,relations:candidate.employee.relations,entrypoints:candidate.employee.entrypoints,resources:origin.resources.filter(item=>ids.has(item.localId))}
    const prepared=await this.preparedKnowledge(db,ownerId,current)
    const preparedKnowledge=new Set(current.items.filter(item=>prepared.has(item.carriedFrom??item.instanceId)).map(item=>item.localId))
    const upgrade=await prepareStandaloneResourceUpgrade(db,ownerId,current,base,original,candidate,entry.source.resourceId,lock,
     {previousRoot:prior.localId,retainRole:!!role,snapshot,preparedKnowledge})
    const baseline=role?(await new IndustryRoleSource(market,this).readTemplate(ownerId,{contentId:base.id,contentHash:base.hash,itemLocalId:prior.localId,itemVersion:prior.version},db,lock)).definition:undefined
    const change=role&&baseline?planEmployeeTemplateChange(role,baseline,candidate.employee.definition,upgrade.dependenciesChanged):undefined
    const blocked=await industryUpgradeRunBlockers(db,ownerId,current,roleIds,tables,upgrade.choices,upgrade.skills)
    if(blocked.length)throw new WorkError('teloa/conflict','此模板变更不能与当前运行同时使用，请等待工作结束。',{blockers:blocked})
    // 依赖换版会暂停员工，即使员工定义本身没有变化。提交时已锁定员工，先核对运行和子工作的回执。
    if(lock&&change?.dependenciesChanged&&change.role.state==='active'&&await roleWorkOutstanding(db,ownerId,change.role.id))
     throw new WorkError('teloa/conflict','员工仍有运行或子工作，请等待结束后再切换模板依赖。',{reason:'role-work-outstanding'})
    const fixedCandidate={id:original.id,hash:original.hash}
    const applications=await previewIndustryApplicationUpgrade(db,ownerId,current,fixedCandidate,upgrade.choices,
     {getInTransaction:(tx,actor,input)=>market.getInTransaction(tx,actor,input,lock)},snapshot.resources)
    const reset=await this.knowledgeResetPlan(db,ownerId,this.knowledgeUpgradeResetLoad(current,upgrade.choices),{...fixedCandidate,choices:upgrade.choices},role?[role.id]:[])
    plans.push({entry,current,candidate,upgrade,employeeUpgrade:{...(change?{change}:{}),roleIds:role?[role.id]:[],applicationDigest:applications.digest,
     knowledge:{candidate:fixedCandidate,digest:reset.plan.digest,documents:reset.plan.documents.map(({title})=>({title}))}}})
    continue
   }
   if(!current.standaloneResourceId)throw corrupt()
   const upgrade=await prepareStandaloneResourceUpgrade(db,ownerId,current,base,original,candidate,entry.source.resourceId,lock)
   const dataSourceChange=upgrade.sourceChange
   const synchronizations=dataSourceChange?(await scopeDefinitions()).flatMap(bundle=>bundle.mappings
    .filter(({definition:{source}})=>source.kind==='business-data-port'&&source.sourceId===dataSourceChange.previous.sourceId)
    .map(({definition:{id,title}})=>({id,title}))).sort((a,b)=>a.id.localeCompare(b.id)):[]
   plans.push({entry,current,candidate,upgrade,...dataSourceChange?{dataSourceChange:{...dataSourceChange,synchronizations}}:{}})
  }
  await assertTeamPluginAdoptionVersions(db,ownerId,market,scope,plans.flatMap(plan=>plan.candidate?.plugin?[plan.candidate.plugin]:[]),
   plans.flatMap(plan=>plan.current&&plan.upgrade?[plan.current.id]:[]),lock)
  return plans
 }
 private async marketAdoptionPreview(db:PoolClient,ownerId:string,scope:string,plans:readonly MarketResourceAdoptionPlan[],outer?:TeamConfigurationChangeSet):Promise<MarketTeamResourcePreview>{
  const items=plans.map(({entry,current,candidate,upgrade,reuse,dataSourceChange,employeeUpgrade})=>{
   const root=candidate?entry.source.resourceId:current?.items.find(item=>item.instanceId===reuse?.itemInstanceId)?.localId
   const resources=candidate?.resources??current?.items.map(item=>({...item,id:item.localId}))??[]
   const change=employeeUpgrade?.change,skills=upgrade?.skills.roleChanges?.find(item=>item.roleId===change?.role.id)?.after
   const employeeChange=change?{roleId:change.role.id,name:change.role.name,dependenciesChanged:change.dependenciesChanged,fields:change.fields,
    mayPause:resolveEmployeeTemplateChange(change,'keep-local',skills).pause||resolveEmployeeTemplateChange(change,'use-template',skills).pause,
    ...(employeeUpgrade?.knowledge.documents.length?{knowledgeDocuments:employeeUpgrade.knowledge.documents}:{})}:undefined
   return {entryId:entry.id,title:entry.title,version:entry.version,...current?{currentVersion:current.items.find(item=>item.instanceId===reuse?.itemInstanceId)?.version??current.templateVersion}:{},
    dependencies:resources.filter(item=>item.id!==root).map(({kind,title,version})=>({kind,title,version})),
    plansToPause:upgrade?.plansToPause??0,connectionsToPrepare:upgrade?.connectionsToPrepare??
     candidate?.resources.filter(item=>industryUpdateDetachableKinds.includes(item.kind)).length??0,
    ...dataSourceChange?{dataSourceChange}:{},...employeeChange?{employeeChange}:{}}
  })
  const start=outer?.find(item=>item.scope===scope)
  const composition=start?.snapshot??await readTeamConfigurationCompositionInTransaction(db,ownerId,scope)
  const revisionHash=start?start.head?.hash??null:(await db.query('select record_hash from teloa_team_configuration_heads where owner_id=$1 and scope=$2',[ownerId,scope])).rows[0]?.record_hash??null
  const states=plans.map(({entry,current,upgrade,employeeUpgrade})=>[entry.id,entry.source,entry.artifactHash,current?.id??null,current?.mappingHash??null,
   upgrade?{plans:upgrade.plans,skills:upgrade.skills.digest,carried:[...upgrade.carried],detach:upgrade.detach}:null,employeeUpgrade??null])
  return readMarketTeamResourcePreview({scope,items,previewHash:teamConfigurationHash({ownerId,scope,revisionHash,composition,items,states})})
 }
 async previewMarketTeamResources(ownerId:string,input:unknown,assertCurrent:()=>void,employeeOnly=false):Promise<MarketTeamResourcePreview>{
  const db=await this.pool.connect()
  try{
   await db.query('begin isolation level repeatable read read only')
   const {preview}=await this.prepareMarketTeamResourcesInTransaction(db,ownerId,input,assertCurrent,{mode:employeeOnly?'employees':'all'})
   await db.query('commit');return preview
  }catch(error){await db.query('rollback');throw error}finally{db.release()}
 }
 /** 整批采用和版本切换共用事务、配置修订及可恢复回执。 */
 async adoptInstalledTeamResources(ownerId:string,input:unknown,assertCurrent:()=>void,employeeOnly=false):Promise<MarketTeamAdoptionReceipt>{
  owner(ownerId)
  const request=readMarketTeamResourceConfirmation(input)
  const {scope,requestId,entryIds,previewHash,employeeChoices}=request,db=await this.pool.connect()
  try{
   await db.query('begin')
   await lockMarketTeamAdoptionRequest(db,ownerId,requestId)
   assertCurrent()
   const prior=(await db.query('select * from teloa_market_team_adoption_requests where owner_id=$1 and request_id=$2',[ownerId,requestId])).rows[0]
   if(prior){
    if(prior.employee_only!==employeeOnly||!same(readMarketTeamResourceConfirmation(prior.request_spec),request))throw new WorkError('teloa/conflict','原采用请求不能更换目标业务、资源或预览。')
    const receipt=readMarketTeamAdoptionReceipt(prior.receipt)
    if(prior.scope!==scope||receipt.scope!==scope||receipt.requestId!==requestId||!same(receipt.items.map(item=>item.entryId),entryIds))throw corrupt()
    assertCurrent();await db.query('commit');return receipt
   }
   await assertTeamLoadChange(db,ownerId,scope)
   const outer=await beginTeamConfigurationChange(db,ownerId,[scope])
   const prepared=await this.prepareMarketTeamResourcesInTransaction(db,ownerId,{scope,entryIds},assertCurrent,{outer,mode:employeeOnly?'employees':'all'})
   const receipt=await prepared.commit(requestId,previewHash,employeeChoices)
   await finishTeamConfigurationChange(db,outer,{kind:prepared.replacedLoadIds.size?'package-upgrade':'package-load',requestId},this.identity.now())
   assertCurrent();await db.query('commit');return receipt
  }catch(error){await db.query('rollback');throw error}finally{db.release()}
 }

 /** 页面与业务草稿使用同一次计划和提交。调用方负责请求锁、最终授权及团队修订。 */
 async prepareMarketTeamResourcesInTransaction(db:PoolClient,ownerId:string,input:unknown,assertCurrent:MarketAdoptionAuthority,options:MarketAdoptionPreparation={}){
  owner(ownerId)
  const selection=readMarketTeamResourceSelection(input),{scope,entryIds}=selection
  const {outer,candidate,mode='resources'}=options
  if(candidate&&candidate.scope!==scope)throw new WorkError('teloa/forbidden','候选配置必须属于当前采用业务。')
  await assertCurrent()
  await assertTeamLoadChange(db,ownerId,scope)
  const spaceId=await this.marketAdoptionSpace(db,ownerId,scope)
  if(outer){
   await assertTeamConfigurationChangeScopes(db,ownerId,[scope],outer)
   await db.query('select pg_advisory_xact_lock(hashtextextended($1,0))',['applications:'+ownerId])
  }
  const market=new MarketContentStore(this.pool,this.identity)
  const plans=await this.prepareMarketAdoptions(db,ownerId,selection,market,mode,!!outer,assertCurrent,candidate)
  const preview=await this.marketAdoptionPreview(db,ownerId,scope,plans,outer),previewDigest=preview.previewHash
  const replacedLoadIds=new Set(plans.flatMap(plan=>plan.upgrade&&plan.current?[plan.current.id]:[]))
  const mixedEmployeeBatch=plans.some(({entry})=>entry.kind==='role')&&plans.some(({entry})=>entry.kind!=='role')
  const transaction=outer?(await db.query<{id:string}>('select txid_current()::text id')).rows[0]?.id:undefined
  await assertCurrent()
  const commit=async(requestId:string,previewHash?:string,employeeChoices?:MarketEmployeeTemplateChoice[])=>{
   if(!transaction||transaction!==(await db.query('select txid_current_if_assigned()::text id')).rows[0].id)throw new WorkError('teloa/forbidden','资源采用必须在准备事务中提交。')
   const request=readMarketTeamResourceConfirmation({scope,entryIds,requestId,previewHash,employeeChoices})
   if(!previewHash&&(replacedLoadIds.size||mixedEmployeeBatch))throw new WorkError('teloa/conflict','请先核对并确认本次团队资源变更。')
   if(previewHash&&previewHash!==previewDigest)throw new WorkError('teloa/version-conflict','团队配置或资源采用已变化，请重新预览。')
   await assertCurrent()
   const conflicts=plans.filter(plan=>plan.employeeUpgrade?.change?.fields.some(field=>field.change==='conflict')).map(plan=>plan.entry.id)
   if(!same(conflicts,[...(request.employeeChoices??[])].map(item=>item.entryId)))throw new WorkError('teloa/conflict','请核对并明确选择员工模板与当前定制冲突的处理方式。',{entryIds:conflicts})
   const receipt=await this.commitMarketTeamResources(db,ownerId,request,spaceId,plans,market,mode==='employees',outer!)
   await assertCurrent()
   return receipt
  }
  return {preview,replacedLoadIds:replacedLoadIds as ReadonlySet<string>,commit}
 }

 private async commitMarketTeamResources(db:PoolClient,ownerId:string,request:MarketTeamResourceConfirmation,spaceId:string,plans:readonly MarketResourceAdoptionPlan[],market:MarketContentStore,employeeOnly:boolean,outer:TeamConfigurationChangeSet):Promise<MarketTeamAdoptionReceipt>{
   const {scope,requestId,previewHash}=request,actor={ownerId,kind:'human'} as const
   const source=createIndustryLoadSource({get:(actor,input)=>market.getInTransaction(db,actor,input)})
   const replacements=plans.filter(plan=>plan.upgrade)
   if(replacements.length){
    const ids=replacements.map(plan=>plan.current!.id)
    const locked=await db.query("select id from teloa_industry_loads where owner_id=$1 and scope=$2 and status='active' and id=any($3::uuid[]) order by id for update",[ownerId,scope,ids])
    if(locked.rowCount!==ids.length)throw new WorkError('teloa/version-conflict','所选资源的当前版本已变化，请重新预览。')
    for(const plan of replacements)await assertMcpReplacements(db,ownerId,plan.current!,plan.upgrade!.choices)
   }
   await db.query('select pg_advisory_xact_lock(hashtextextended($1,0))',[JSON.stringify(['industry-load-space',ownerId,spaceId])])
   let spaceVersion=(await db.query('select version from teloa_business_spaces where owner_id=$1 and id=$2 for update',[ownerId,spaceId])).rows[0]?.version
   if(!positive(spaceVersion))throw corrupt()
   const items:MarketTeamAdoptionReceipt['items']=[],pluginLoads:string[]=[],now=this.identity.now()
   for(const {entry,current,candidate,upgrade,reuse,employeeUpgrade} of plans){
    if(reuse){items.push({entryId:entry.id,...reuse});continue}
    if(!candidate)throw corrupt()
    const {content}=await market.importInTransaction(db,actor,{...candidate.content,requestId:this.identity.id()})
    const snapshot=sourceSnapshot(await source.read(ownerId,content.id,content.hash))
    if(employeeUpgrade&&upgrade&&current){
     const {knowledge,roleIds}=employeeUpgrade
     await this.resetKnowledgeForImport(db,ownerId,this.knowledgeUpgradeResetLoad(current,upgrade.choices),
      {...knowledge.candidate,choices:upgrade.choices},knowledge.digest,this.identity.id(),now,roleIds,outer)
    }
    const skills=upgrade&&current?await previewIndustrySkillUpgrade(db,ownerId,current,{id:content.id,hash:content.hash},upgrade.choices,true,
     employeeUpgrade?{snapshot,carriedFrom:upgrade.carried}:undefined):undefined
    const applications=employeeUpgrade&&upgrade&&current?await previewIndustryApplicationUpgrade(db,ownerId,current,{id:content.id,hash:content.hash},upgrade.choices,market,snapshot.resources):undefined
    const loadId=await this.insert(db,ownerId,{contentId:content.id,contentHash:content.hash,target:{kind:'existing',spaceId,expectedVersion:spaceVersion}},snapshot,now,
     {duplicate:upgrade?'reject':'reuse',marketAdoption:entry.source.resourceId,...upgrade&&current?{supersedes:current.id,carriedFrom:upgrade.carried}:{}})
    if(snapshot.resources.some(item=>item.kind==='plugin'&&item.available))pluginLoads.push(loadId)
    if(upgrade&&current&&skills){
     if(!same(skills.roleChanges??[],upgrade.skills.roleChanges??[]))throw new WorkError('teloa/version-conflict','员工绑定已变化，请重新预览。')
     const skillAdoptions=skills.items.length||skills.roleChanges?.length?await carryIndustrySkillUpgrade(db,ownerId,loadId,skills):undefined
     if(employeeUpgrade)await carryApplicationAdoptions(db,ownerId,current.id,loadId,upgrade.choices,market,now)
     await db.query('insert into teloa_industry_upgrade_plans(owner_id,load_id,successor_load_id,choices,diff_digest,created_at,skill_adoptions,skill_adoptions_digest,application_adoptions,application_adoptions_digest) values($1,$2,$3,$4,$5,$6,$7,$8,$9,$10)',
      [ownerId,current.id,loadId,JSON.stringify(upgrade.choices),previewHash,now,skillAdoptions?JSON.stringify(skillAdoptions):null,skillAdoptions?industrySkillUpgradeSnapshotDigest(ownerId,current.id,loadId,skillAdoptions):null,
       applications?.items.length?JSON.stringify(applications):null,applications?.items.length?industryApplicationUpgradeDigest(ownerId,current.id,loadId,applications):null])
     await db.query("update teloa_industry_loads set status='superseded' where owner_id=$1 and id=$2",[ownerId,current.id])
     for(const target of upgrade.detach)await detachIndustryInstanceByItem(db,target.table,ownerId,target.itemInstanceId,now)
     if(employeeUpgrade?.change){
      const choice=request.employeeChoices?.find(item=>item.entryId===entry.id)?.choice??'keep-local'
      const write=resolveEmployeeTemplateChange(employeeUpgrade.change,choice,skills.roleChanges?.[0]?.after)
      if(write.edit||write.pause){
       if(!this.roles?.applyEmployeeTemplateInTransaction)throw new WorkError('teloa/dependency-unavailable','员工模板配置写入口尚未接入。')
       await this.roles.applyEmployeeTemplateInTransaction(db,ownerId,write,outer)
      }
     }
     if(employeeUpgrade)await this.moveUpgradeKnowledge(db,ownerId,current,loadId,snapshot,upgrade.carried,upgrade.choices,employeeUpgrade.roleIds,now)
     await retireIndustryUpgradePlanTriggers(db,ownerId,{loadId:current.id,successorLoadId:loadId,requestId,at:now},upgrade.tables)
    }
    const load=await this.read(db,ownerId,loadId),item=load.items.find(item=>item.localId===entry.source.resourceId)
    if(!item||item.kind!==entry.kind||load.scope!==scope||load.contentId!==content.id||entry.kind!=='role'&&load.standaloneResourceId!==item.localId)throw corrupt()
    spaceVersion=load.space.version
    items.push({entryId:entry.id,loadId,itemInstanceId:item.instanceId})
   }
   await assertTeamPluginVersions(db,ownerId,market,pluginLoads)
   const receipt=readMarketTeamAdoptionReceipt({requestId,scope,items})
   await db.query('insert into teloa_market_team_adoption_requests(owner_id,request_id,scope,request_spec,receipt,employee_only) values($1,$2,$3,$4,$5,$6)',[ownerId,requestId,scope,JSON.stringify(request),JSON.stringify(receipt),employeeOnly])
   return receipt
 }
 /** 仅宿主可用的受管配置资源加载；公共 create 不接受此绑定。 */
 async createForConfiguration(ownerId:string,value:unknown,configuration:{scope:string;version:number;hash:string}):Promise<IndustryLoadRecord>{return this.createWithConfiguration(ownerId,value,configuration)}
 private async createWithConfiguration(ownerId:string,value:unknown,configuration?:{scope:string;version:number;hash:string},management?:IndustryLoadManagement):Promise<IndustryLoadRecord>{
  const data=input(ownerId,value)
  const assertScope=(scope:string)=>{
   if(management&&(scope!==management.scope||data.target.kind!=='existing'))throw new WorkError('teloa/forbidden','只能加载属于当前所选业务的方案。')
  }
  await management?.assertCurrent()
  const initialReceipt=(await this.pool.query('select *,request_spec=$3::jsonb as same_request from teloa_industry_load_requests where owner_id=$1 and request_id=$2',[ownerId,data.requestId,JSON.stringify(data.spec)])).rows[0]
  if(initialReceipt){
   if(!initialReceipt.same_request)throw new WorkError('teloa/conflict','同一加载请求不能更换来源或目标。')
   const db=await this.pool.connect()
   let result:IndustryLoadRecord
   try{
    await db.query('begin isolation level repeatable read read only')
    try{result=await this.read(db,ownerId,initialReceipt.load_id)}catch{throw corrupt()}
    if(result.contentHash!==data.contentHash||result.space.id!==data.target.spaceId)throw corrupt()
    assertScope(result.scope)
    await db.query('commit')
   }catch(error){await db.query('rollback');throw error}finally{db.release()}
   await management?.assertCurrent()
   if(result.contentId===data.contentId)return result
  }
  await this.assertTarget(ownerId,data.target)
  const source=await this.source.read(ownerId,data.contentId,data.contentHash),snapshot=sourceSnapshot(source);scopeLabel(snapshot.scope)
  assertScope(snapshot.scope)
  const configured=configuration?{...configuration,recordAdoption:source.format==='teloa.business-package/v5'}:undefined
  const now=this.identity.now();if(!Number.isFinite(Date.parse(now)))throw invalid()
  const db=await this.pool.connect()
  try{
   await db.query('begin');await db.query('select pg_advisory_xact_lock(hashtextextended($1,0))',[JSON.stringify(['industry-load-request',ownerId,data.requestId])])
   const receipt=(await db.query('select *,request_spec=$3::jsonb as same_request from teloa_industry_load_requests where owner_id=$1 and request_id=$2',[ownerId,data.requestId,JSON.stringify(data.spec)])).rows[0]
   if(receipt){
    if(!receipt.same_request)throw new WorkError('teloa/conflict','同一加载请求不能更换来源或目标。')
    let result:IndustryLoadRecord
    try{result=await this.read(db,ownerId,receipt.load_id)}catch{throw corrupt()}
    if(result.contentHash!==data.contentHash||result.space.id!==data.target.spaceId)throw corrupt()
    assertScope(result.scope)
    if(result.contentId!==data.contentId)result=await this.repairReceipt(db,ownerId,data,snapshot,now,result,configured)
    await management?.assertCurrent(db)
    await db.query('commit');return result
   }
   await assertTeamLoadChange(db,ownerId,snapshot.scope)
   const configurationChange=await beginTeamConfigurationChange(db,ownerId,[snapshot.scope])
   if(data.teamIntent){
    const team=(await db.query(`select g.state from teloa_business_scopes s left join teloa_team_work_gates g using(owner_id,scope)
     where s.owner_id=$1 and s.scope=$2`,[ownerId,snapshot.scope])).rows[0]
    if(data.teamIntent==='create'?(!!team||snapshot.scope==='general'||source.format!=='teloa.business-package/v5'):team?.state!=='archived')
     throw new WorkError('teloa/version-conflict','团队状态已变化，请刷新团队目录并重新选择。',{reason:'team-load-intent-changed'})
   }
   await management?.assertCurrent(db)
   await db.query('select pg_advisory_xact_lock(hashtextextended($1,0))',['applications:'+ownerId])
   const loadId=await this.insert(db,ownerId,data,snapshot,now,{duplicate:'reuse',...configured?{configuration:configured}:{}})
   await db.query('insert into teloa_industry_load_requests values($1,$2,$3,$4)',[ownerId,data.requestId,JSON.stringify(data.spec),loadId])
   const result=await this.read(db,ownerId,loadId)
   if(result.contentId!==data.contentId||result.contentHash!==data.contentHash||result.space.id!==data.target.spaceId)throw corrupt()
   const reload=(await db.query('select reloads from teloa_industry_loads where owner_id=$1 and id=$2',[ownerId,result.id])).rows[0]?.reloads
   const resetLoad=reload?await this.read(db,ownerId,reload):result
   await this.resetKnowledgeForImport(db,ownerId,resetLoad,{id:data.contentId,hash:data.contentHash},data.knowledgeResetDigest,data.requestId,now,undefined,configurationChange)
   await finishTeamConfigurationChange(db,configurationChange,{kind:'package-load',requestId:data.requestId},now)
   await management?.assertCurrent(db)
   await db.query('commit');return result
  }catch(error){await db.query('rollback');throw error}finally{db.release()}
 }
 /** 只纠正旧 hash 去重造成的 contentId 误绑定：原请求、旧加载及其成果保留，写入仍走原配置锁、权限和空间版本闸。 */
 private async repairReceipt(db:PoolClient,ownerId:string,data:Input,snapshot:ResolvedIndustryLoadSourceSnapshot,now:string,previous:IndustryLoadRecord,configuration?:LoadConfiguration):Promise<IndustryLoadRecord>{
  await assertTeamLoadChange(db,ownerId,snapshot.scope)
  if(configuration)await lockBusinessConfiguration(db,ownerId,snapshot.scope);else await this.lockConfiguration(db,ownerId,snapshot.scope)
  const configurationChange=await beginTeamConfigurationChange(db,ownerId,[snapshot.scope])
  await db.query('select pg_advisory_xact_lock(hashtextextended($1,0))',['applications:'+ownerId])
  const original=(await db.query('select source_snapshot from teloa_industry_loads where id=$1 and owner_id=$2 for update',[previous.id,ownerId])).rows[0]
  const current=await this.read(db,ownerId,previous.id)
  if(!original||current.contentId===data.contentId||current.contentHash!==data.contentHash||current.space.id!==data.target.spaceId||current.status!=='active'||current.upgrade||!same(sourceSnapshot(original.source_snapshot),snapshot))throw corrupt()
  if((await db.query('select 1 from teloa_industry_load_request_repairs where owner_id=$1 and request_id=$2',[ownerId,data.requestId])).rowCount)throw corrupt()
  const loadId=await this.insert(db,ownerId,data,snapshot,now,{duplicate:'reuse',...(configuration?{configuration}:{})}),result=await this.read(db,ownerId,loadId)
  if(result.contentId!==data.contentId||result.contentHash!==data.contentHash||result.space.id!==data.target.spaceId)throw corrupt()
  await db.query('insert into teloa_industry_load_request_repairs values($1,$2,$3,$4,$5,$6)',[ownerId,data.requestId,previous.id,loadId,JSON.stringify(data.spec),now])
  await db.query('update teloa_industry_load_requests set load_id=$3 where owner_id=$1 and request_id=$2',[ownerId,data.requestId,loadId])
  await finishTeamConfigurationChange(db,configurationChange,{kind:'package-load',requestId:data.requestId},now)
  return result
 }
 /** 配置锁必须早于加载行、空间咨询锁与空间行锁；同事务重复取得为可重入。 */
 private async lockConfiguration(db:PoolClient,ownerId:string,scope:string):Promise<void>{
  await lockBusinessConfiguration(db,ownerId,scope)
  await new BusinessConfigurationStore(this.pool).assertStandaloneMutationAllowed(db,ownerId,scope)
 }
 /**
  * 加载写入段：锁住业务空间、登记空间、加载行与加载项，返回加载身份。`create` 与 `upgrade` 共用；
  * 调用方须已在写事务内并已完成回执复放，回执由调用方按各自的回执表写。
  * 同空间同固定内容身份与摘要已有加载时，`reuse` 直接复用，`reject` 拒绝（升级不能把已在场的版本当作继任）。
  */
 private async insert(db:PoolClient,ownerId:string,data:Pick<Input,'contentId'|'contentHash'|'target'>,snapshot:ResolvedIndustryLoadSourceSnapshot,now:string,options:{duplicate:'reuse'|'reject';supersedes?:string;carriedFrom?:ReadonlyMap<string,string>;configuration?:LoadConfiguration;marketAdoption?:string;samePackage?:boolean}):Promise<string>{
  let adoption:TeamPackageConfigurationAdoption|undefined
  let standaloneResourceId:string|undefined
  if(options.configuration){
   const expected=options.configuration
   await lockBusinessConfiguration(db,ownerId,snapshot.scope)
   const current=await new BusinessConfigurationStore(this.pool).currentInTransaction(db,ownerId,snapshot.scope)
   const target=(await db.query('select space_id from teloa_business_scopes where owner_id=$1 and scope=$2',[ownerId,snapshot.scope])).rows[0]
   if(expected.scope!==snapshot.scope||!current||current.version!==expected.version||current.hash!==expected.hash||data.target.kind!=='existing'||target?.space_id!==data.target.spaceId)throw new WorkError('teloa/version-conflict','已采用配置版本或业务归属已变化，不能加载旧方案。')
   if(expected.recordAdoption){
    const resources=snapshot.resources.filter(item=>item.kind==='business-configuration'&&item.available)
    if(resources.length!==1)throw invalid()
    adoption={resourceId:resources[0]!.localId,version:current.version,hash:current.hash,...expected.source?{source:expected.source}:{}}
   }
  }else if(options.samePackage)await lockBusinessConfiguration(db,ownerId,snapshot.scope)
  else if(options.marketAdoption){
   await lockBusinessConfiguration(db,ownerId,snapshot.scope)
   const target=(await db.query("select space_id from teloa_business_scopes where owner_id=$1 and scope=$2 and kind='domain'",[ownerId,snapshot.scope])).rows[0]
   if(data.target.kind!=='existing'||target?.space_id!==data.target.spaceId||snapshot.resources.some(item=>['object-type','business-view','business-configuration'].includes(item.kind)||item.kind==='business-action'&&item.localId!==options.marketAdoption))throw corrupt()
   const resource=snapshot.resources.find(item=>item.localId===options.marketAdoption)
   if(!resource||resource.kind!=='role'&&!isMarketTeamResourceKind(resource.kind))throw corrupt()
   if(resource.kind!=='role')standaloneResourceId=resource.localId
  }else await this.lockConfiguration(db,ownerId,snapshot.scope)
  await db.query('select pg_advisory_xact_lock(hashtextextended($1,0))',[JSON.stringify(['industry-load-space',ownerId,data.target.spaceId])])
  let space=(await db.query('select * from teloa_business_spaces where id=$1 and owner_id=$2 for update',[data.target.spaceId,ownerId])).rows[0]
  const newName=data.target.kind==='new'?data.target.name:null
  if(data.target.kind==='new'){
   if(space&&space.name!==data.target.name)throw new WorkError('teloa/conflict','业务空间身份已用于其他名称。')
  }else if(!space)throw new WorkError('teloa/forbidden','目标业务空间不存在或不属于当前本人。')
  else if(space.version!==data.target.expectedVersion)throw new WorkError('teloa/version-conflict','目标业务空间版本已变化。')
  const duplicate=space&&(await db.query("select id,status,source_snapshot,configuration_adoption,scope from teloa_industry_loads where owner_id=$1 and space_id=$2 and content_id=$3 and content_hash=$4 order by (status='active') desc,space_version desc,created_at desc,id desc limit 1",[ownerId,data.target.spaceId,data.contentId,data.contentHash])).rows[0]
  if(options.samePackage){
   if(!duplicate||duplicate.status!=='active'||duplicate.id!==options.supersedes||duplicate.scope!==snapshot.scope)throw corrupt()
   if(duplicate.configuration_adoption!==null)adoption=readTeamPackageConfigurationAdoption(duplicate.configuration_adoption)
   await db.query("update teloa_industry_loads set status='superseded' where id=$1 and owner_id=$2",[duplicate.id,ownerId])
  }else if(duplicate){
   if(duplicate.status==='superseded'&&!options.marketAdoption)throw new WorkError('teloa/conflict','同一内容已被升级替代，请使用当前版本或在升级页面核对版本。')
   if(duplicate.status==='active'){
    if(options.duplicate==='reject')throw new WorkError('teloa/conflict','候选版本已加载到该业务空间，不能再作为继任加载。')
    return duplicate.id as string
   }
   if(options.duplicate==='reject'&&!options.marketAdoption)throw new WorkError('teloa/conflict','候选版本曾被卸载，请重新加载后核对升级。')
  }
  if(space&&data.target.kind==='new')throw new WorkError('teloa/conflict','业务空间已存在；加载其他版本须按当前空间版本提交。')
  if(!space)space=(await db.query('insert into teloa_business_spaces(id,owner_id,name,description,version,created_at,updated_at) values($1,$2,$3,$4,1,$5,$5) returning *',[data.target.spaceId,ownerId,newName!,snapshot.description,now])).rows[0]
  else if(data.target.kind==='existing')space=(await db.query('update teloa_business_spaces set version=version+1,updated_at=$3 where id=$1 and owner_id=$2 returning *',[space.id,ownerId,now])).rows[0]
  // 加载成功即把模板 `scope` 登记为业务范围标签（规格 §3.3）：与加载行同一事务，加载写不成标签也不会留下。
  // 标题优先用模板标题，超过标签上限就退回 `scope` 本身。同一 `scope` 重复加载时登记幂等，不改已有标题与来源。
  await BusinessScopeService.ensure(db,ownerId,{scope:snapshot.scope,title:snapshot.title.length<=80?snapshot.title:snapshot.scope,kind:'domain',spaceId:space.id})
  // 新代次不复活旧加载或旧请求；已保留且仍有效的员工、资料沿用原对象。
  // 连接与授权在卸载时已解除，必须重新确认，不随重装复活。
  const reloaded=duplicate?.status==='unloaded'&&!options.supersedes?await this.read(db,ownerId,duplicate.id):undefined
  if(reloaded)snapshot=sourceSnapshot(duplicate.source_snapshot)
  const carriedFrom=options.carriedFrom??new Map(reloaded?.items.filter(item=>['role','knowledge'].includes(item.kind)&&item.status==='active').map(item=>[item.localId,item.carriedFrom??item.instanceId]))
  const loadId=this.identity.id();if(!uuid(loadId))throw invalid()
  const mapping=new Map(snapshot.resources.map(item=>[item.localId,this.identity.id()]));if([...mapping.values()].some(value=>!uuid(value)))throw invalid()
  const relations=snapshot.relations.map(link=>({kind:link.kind,from:mapping.get(link.from)!,to:mapping.get(link.to)!})),entrypoints=snapshot.entrypoints.map(local=>mapping.get(local)!)
  const digest=mappingHash([...mapping].map(([localId,instanceId])=>({localId,instanceId})))
  await db.query('insert into teloa_industry_loads(id,owner_id,content_id,content_hash,template_id,template_version,template_title,domain,scope,description,source_snapshot,space_id,space_version,mapping_hash,relations,entrypoints,created_at,supersedes,reloads,configuration_adoption,standalone_resource_id) values($1,$2,$3,$4,$5,$6,$7,$8,$9,$10,$11,$12,$13,$14,$15,$16,$17,$18,$19,$20,$21)',[loadId,ownerId,data.contentId,data.contentHash,snapshot.templateId,snapshot.templateVersion,snapshot.title,snapshot.domain,snapshot.scope,snapshot.description,JSON.stringify(snapshot),space.id,space.version,digest,JSON.stringify(relations),JSON.stringify(entrypoints),now,options.supersedes??null,reloaded?.id??null,adoption?JSON.stringify(adoption):null,standaloneResourceId??reloaded?.standaloneResourceId??null])
  for(const item of snapshot.resources)await db.query('insert into teloa_industry_load_items(load_id,local_id,instance_id,kind,title,version,required,status,carried_from) values($1,$2,$3,$4,$5,$6,$7,$8,$9)',[loadId,item.localId,mapping.get(item.localId),item.kind,item.title,item.version,item.required,item.available?'pending-adapter':'skipped',carriedFrom.get(item.localId)??null])
  if(!options.marketAdoption&&snapshot.resources.some(item=>item.kind==='plugin'&&item.available)){
   await assertTeamPluginVersions(db,ownerId,new MarketContentStore(this.pool,this.identity),[loadId],options.supersedes?[options.supersedes]:[])
  }
  await carryPackageKnowledgeAdoptions(db,ownerId,options.supersedes??reloaded?.id,loadId,now)
  if(reloaded&&!options.supersedes)await carryApplicationAdoptions(db,ownerId,reloaded.id,loadId,{resources:{},roles:{},relations:'keep',entrypoints:'keep',positioning:'keep'},new MarketContentStore(this.pool,this.identity),now)
  return loadId
 }
 private async preparedKnowledge(db:PoolClient,ownerId:string,load:IndustryLoadRecord):Promise<Map<string,string>>{
  if((await db.query("select to_regclass('teloa_package_knowledge_adoptions') present")).rows[0]?.present){
   const states=await packageKnowledgeStates(db,ownerId,[load.id],{includeInactive:true}),byItem=new Map(states.map(s=>[s.itemInstanceId,s]))
   return new Map(load.items.flatMap(item=>{const state=byItem.get(item.instanceId);return state?[[item.carriedFrom??item.instanceId,state.current.id] as [string,string]]:[]}))
  }
  const tables=await this.present(db,['teloa_industry_knowledge_instances','teloa_resource_drafts','teloa_resources']),prepared=new Map<string,string>()
  if(tables.size!==3)return prepared
  const holders=load.items.filter(item=>item.kind==='knowledge').map(item=>item.carriedFrom??item.instanceId)
  const rows=(await db.query(`select k.item_instance_id,k.item_local_id,to_jsonb(k) knowledge,to_jsonb(d) draft,to_jsonb(r) resource
   from teloa_industry_knowledge_instances k left join teloa_resource_drafts d on d.owner_id=k.owner_id and d.request_id=k.downstream_request_id
   left join teloa_resources r on r.owner_id=k.owner_id and r.id=coalesce(k.resource_id,d.resource_id)
   where k.owner_id=$1 and k.item_instance_id=any($2::uuid[])`,[ownerId,holders])).rows
  for(const row of rows){
   const fixed=preparedIndustryKnowledgeResource(row.knowledge,row.draft,ownerId,load.scope)
   if(!fixed)continue
   const item=load.items.find(item=>(item.carriedFrom??item.instanceId)===row.item_instance_id),resource=row.resource
   if(!item||item.localId!==row.item_local_id||!isRecord(resource)||resource.id!==fixed.id||!isResourceSpec(resource.spec)||industryKnowledgeDigests.spec(resource.spec)!==fixed.digest)throw corrupt()
   prepared.set(row.item_instance_id,fixed.id)
  }
  return prepared
 }
 private async knowledgeResetTarget(db:PoolClient,ownerId:string,load:IndustryLoadRecord):Promise<{originResourceIds:string[]}>{
  if((await db.query("select to_regclass('teloa_package_knowledge_adoptions') present")).rows[0]?.present){
   const items=new Set(load.items.map(i=>i.instanceId)),states=await packageKnowledgeStates(db,ownerId,[load.id],{includeInactive:true})
   return {originResourceIds:[...new Set(states.filter(s=>items.has(s.itemInstanceId)).flatMap(s=>[s.original.id,s.current.id]))]}
  }
  return {originResourceIds:[...new Set((await this.preparedKnowledge(db,ownerId,load)).values())]}
 }
 private async knowledgeUpgradeRoles(db:PoolClient,ownerId:string,load:IndustryLoadRecord,snapshot:IndustryLoadSourceSnapshot,choices:IndustryUpdateChoices,employeeHolders:readonly string[]=[]):Promise<string[]>{
  if((await this.present(db,['teloa_industry_role_instances','teloa_roles'])).size!==2)return []
  const holders=[...new Set([...load.items.filter(item=>item.kind==='role'&&(choices.resources[item.localId]??'keep')==='keep'&&snapshot.resources.some(next=>next.kind==='role'&&next.localId===item.localId)).map(item=>item.carriedFrom??item.instanceId),...employeeHolders])]
  const rows=(await db.query(`select r.id,r.definition->'scopes' scopes,
   exists(select 1 from teloa_industry_role_instances other join teloa_industry_load_items oi on coalesce(oi.carried_from,oi.instance_id)=other.item_instance_id and oi.kind='role'
    join teloa_industry_loads ol on ol.id=oi.load_id where other.owner_id=r.owner_id and other.role_id=r.id and ol.owner_id=r.owner_id and ol.status='active' and ol.id<>$3) shared
   from teloa_roles r where r.owner_id=$1 and r.state<>'retired' and exists(select 1 from teloa_industry_role_instances i where i.owner_id=r.owner_id and i.role_id=r.id and i.item_instance_id=any($2::uuid[])) order by r.id for update of r`,[ownerId,holders,load.id])).rows
  const shared=rows.filter(row=>row.shared||!Array.isArray(row.scopes)||row.scopes.length!==1||row.scopes[0]!==load.scope)
  if(shared.length&&(await this.present(db,['teloa_employee_knowledge_baselines','teloa_employee_knowledge_retirements'])).size===2){
   const target=await this.knowledgeResetTarget(db,ownerId,this.knowledgeUpgradeResetLoad(load,choices))
   const affected=(await db.query(`select r.id from teloa_roles r where r.owner_id=$1 and r.id=any($2::uuid[]) and (r.definition->'knowledge' ?| $3::text[] or exists(select 1 from teloa_employee_knowledge_baselines b where b.owner_id=r.owner_id and b.role_id=r.id and b.current_resource_id=any($3::uuid[])) or exists(select 1 from teloa_employee_knowledge_retirements old where old.owner_id=r.owner_id and old.role_id=r.id and old.load_id=$4 and old.local_id=any($5::text[]))) limit 1`,[ownerId,shared.map(row=>row.id),target.originResourceIds,load.id,snapshot.resources.filter(item=>item.kind==='knowledge'&&item.available).map(item=>item.localId)])).rows[0]
   if(affected)throw new WorkError('teloa/conflict','该员工还用于其他业务或包，请先明确共享员工的知识调整范围。',{roleId:affected.id})
  }
  return rows.map(row=>String(row.id))
 }
 private knowledgeUpgradeResetLoad(load:IndustryLoadRecord,choices:IndustryUpdateChoices):IndustryLoadRecord{
  // 仅用于计算本次变更范围；未变项与明确保留项不会进入副本归档计划。
  return {...load,items:load.items.filter(item=>item.kind!=='knowledge'||['candidate','skip','detach'].includes(choices.resources[item.localId]??'keep'))}
 }
 private async moveUpgradeKnowledge(db:PoolClient,ownerId:string,current:IndustryLoadRecord,successorId:string,snapshot:ResolvedIndustryLoadSourceSnapshot,
  carriedFrom:ReadonlyMap<string,string>,choices:IndustryUpdateChoices,knowledgeRoles:string[],now:string){
  const awaitingKnowledge={...current,items:current.items.filter(item=>item.kind==='knowledge'&&!carriedFrom.has(item.localId)&&snapshot.resources.some(next=>next.kind==='knowledge'&&next.localId===item.localId&&next.available)&&!['skip','detach'].includes(choices.resources[item.localId]??'candidate'))}
  const pendingKnowledge=await this.knowledgeResetTarget(db,ownerId,awaitingKnowledge)
  if((await this.present(db,['teloa_employee_knowledge_retirements'])).has('teloa_employee_knowledge_retirements')){
   const restoring=(await db.query('select distinct removed_resource_id from teloa_employee_knowledge_retirements where owner_id=$1 and load_id=$2 and local_id=any($3::text[])',[ownerId,current.id,snapshot.resources.filter(item=>item.kind==='knowledge'&&item.available).map(item=>item.localId)])).rows
   pendingKnowledge.originResourceIds=[...new Set([...pendingKnowledge.originResourceIds,...restoring.map(row=>String(row.removed_resource_id))])]
  }
  await stageEmployeeKnowledgeImportBaselinesInTransaction(db,ownerId,{previousResourceIds:pendingKnowledge.originResourceIds,loadId:successorId,roleIds:knowledgeRoles,now})
  const removedKnowledge=current.items.filter(item=>item.kind==='knowledge'&&!snapshot.resources.some(next=>next.kind==='knowledge'&&next.localId===item.localId&&next.available)),removedResources=[]
  for(const item of removedKnowledge){const ids=await this.knowledgeResetTarget(db,ownerId,{...current,items:[item]});for(const resourceId of ids.originResourceIds)removedResources.push({resourceId,localId:item.localId})}
  await retireEmployeeKnowledgeImportDocumentsInTransaction(db,ownerId,{previousLoadId:current.id,loadId:successorId,resources:removedResources,roleIds:knowledgeRoles,now})
 }
 private async knowledgeResetPlan(db:PoolClient,ownerId:string,load:IndustryLoadRecord,candidate:{id:string;hash:string;choices?:IndustryUpdateChoices},roleIds?:string[]){
  const target={...await this.knowledgeResetTarget(db,ownerId,load),...(roleIds===undefined?{}:{roleIds})},plan=await previewEmployeeKnowledgeImportResetInTransaction(db,ownerId,target)
  const adoptions=(await db.query("select to_regclass('teloa_package_knowledge_adoptions') present")).rows[0]?.present?(await db.query('select item_instance_id,resource_id,digest,revision from teloa_package_knowledge_adoptions where owner_id=$1 and load_id=$2 and item_instance_id=any($3::uuid[]) order by item_instance_id',[ownerId,load.id,load.items.map(i=>i.instanceId)])).rows:[]
  const digest=createHash('sha256').update(JSON.stringify({schema:'teloa.industry-knowledge-reset/v1',loadId:load.id,mappingHash:load.mappingHash,baselineContentHash:load.contentHash,candidateContentId:candidate.id,candidateContentHash:candidate.hash,resourceChoices:candidate.choices?industryUpdateCanonical(candidate.choices.resources):undefined,documentsDigest:plan.digest,...adoptions.length?{adoptions}:{}})).digest('hex')
  return {target,rawDigest:plan.digest,plan:{digest,documents:plan.documents}}
 }
 private async resetKnowledgeForImport(db:PoolClient,ownerId:string,load:IndustryLoadRecord,candidate:{id:string;hash:string;choices?:IndustryUpdateChoices},expectedDigest:string|undefined,resetId:string,now:string,roleIds?:string[],configurationChange?:TeamConfigurationChangeSet):Promise<void>{
  const current=await this.knowledgeResetPlan(db,ownerId,load,candidate,roleIds)
  if(expectedDigest===undefined){if(current.plan.documents.length)throw new WorkError('teloa/conflict','本次变更涉及员工的本地知识副本；请确认按所选方案归档，原版本将保留在员工知识的导入前历史中。',{reason:'employee-knowledge-reset-required',knowledgeReset:current.plan});return}
  if(current.plan.digest!==expectedDigest)throw new WorkError('teloa/version-conflict','包内容、资源映射或本地知识已变化，请重新预览覆盖范围。',{reason:'employee-knowledge-reset-required',knowledgeReset:current.plan})
  try{await confirmEmployeeKnowledgeImportResetInTransaction(db,ownerId,{...current.target,expectedDigest:current.rawDigest,resetId,now},configurationChange)}catch(error){
   if(!(error instanceof WorkError)||error.code!=='teloa/version-conflict')throw error
   const latest=await this.knowledgeResetPlan(db,ownerId,load,candidate,roleIds)
   throw new WorkError('teloa/version-conflict','确认期间包关联知识又有修改，请重新核对覆盖范围。',{reason:'employee-knowledge-reset-required',knowledgeReset:latest.plan})
  }
 }
 async previewKnowledgeReset(ownerId:string,value:unknown){
  owner(ownerId);const row=exact(value,['loadId','expectedMappingHash','candidateContentId','candidateContentHash','choices'])
  if(!uuid(row.loadId)||!hash(row.expectedMappingHash)||(row.candidateContentId===undefined)!==(row.candidateContentHash===undefined)||row.candidateContentId!==undefined&&(!uuid(row.candidateContentId)||!hash(row.candidateContentHash)))throw invalid()
  const load=await this.get(ownerId,{loadId:row.loadId})
  if(load.mappingHash!==row.expectedMappingHash||load.status==='superseded')throw new WorkError('teloa/version-conflict','行业包映射已变化，请重新核对。')
  const candidate={id:row.candidateContentId===undefined?load.contentId:(row.candidateContentId as string).toLowerCase(),hash:row.candidateContentHash===undefined?load.contentHash:row.candidateContentHash as string}
  const snapshot=await this.source.read(ownerId,candidate.id,candidate.hash)
  if(snapshot.templateId!==load.templateId||snapshot.scope!==undefined&&snapshot.scope!==load.scope)throw new WorkError('teloa/invalid-input','覆盖确认的候选包与当前加载不一致。')
  let choices:IndustryUpdateChoices|undefined,employeeHolders:string[]=[]
  if(candidate.id!==load.contentId){
   if(!this.source.content)throw new WorkError('teloa/dependency-unavailable','行业模板内容读取尚未接入。')
   const baseline=await this.source.content(ownerId,load.contentId),next=await this.source.content(ownerId,candidate.id)
   if(baseline.hash!==load.contentHash||next.hash!==candidate.hash)throw new WorkError('teloa/version-conflict','固定包内容已变化。')
   const diff=compareIndustryUpdateCore(baseline,next,load.items)
   try{choices=row.choices===undefined?{resources:Object.fromEntries(diff.resources.filter(item=>item.change!=='unchanged').map(item=>[item.id,item.change==='removed'?'skip':'candidate'])),roles:{},relations:'candidate',entrypoints:'candidate',positioning:'candidate'}:readIndustryUpdateChoices(row.choices)}catch{throw invalid()}
   const problem=industryUpdateChoiceProblem(diff,choices,snapshot.format==='teloa.business-package/v5');if(problem)throw new WorkError('teloa/invalid-input',problem)
   if(snapshot.format==='teloa.business-package/v5')employeeHolders=employeeTemplateUpgradeTargets(load,industryEmployeeTemplateSuccessors(baseline.manifest,next.manifest),choices)
    .map(({item})=>item.carriedFrom??item.instanceId)
  }else if(row.choices!==undefined)throw invalid()
  const db=await this.pool.connect();try{await db.query('begin');const current=await this.read(db,ownerId,load.id);if(current.mappingHash!==load.mappingHash)throw new WorkError('teloa/version-conflict','加载映射已变化。');const result=(await this.knowledgeResetPlan(db,ownerId,choices?this.knowledgeUpgradeResetLoad(current,choices):current,{...candidate,...(choices?{choices}:{})},choices?await this.knowledgeUpgradeRoles(db,ownerId,current,snapshot,choices,employeeHolders):undefined)).plan;await db.query('commit');return result}catch(error){await db.query('rollback');throw error}finally{db.release()}
 }
 async get(ownerId:string,value:unknown):Promise<IndustryLoadRecord>{owner(ownerId);const row=exact(value,['loadId']);if(!uuid(row.loadId))throw invalid();const db=await this.pool.connect();try{await db.query('begin isolation level repeatable read read only');const result=await this.read(db,ownerId,row.loadId);await db.query('commit');return result}catch(error){await db.query('rollback');throw error}finally{db.release()}}
 async getInTransaction(db:PoolClient,ownerId:string,value:unknown):Promise<IndustryLoadRecord>{owner(ownerId);const row=exact(value,['loadId']);if(!uuid(row.loadId))throw invalid();return this.read(db,ownerId,row.loadId)}
 /** 目录默认只列出仍在生效的加载；已卸载与已被升级替代的加载要显式索取，`get` 则始终可读以便追溯。 */
 async list(ownerId:string,value:unknown,scope?:string):Promise<IndustryLoadPage>{
  // 入参先过一遍再去拿连接：非法请求不该占用连接池里的一个连接，也不该开一个随即回滚的事务（复审 T3 LOW-1）。
  // `listRows` 里那一遍照旧保留——它也被 `listInTransaction` 直接调用，校验不能只留在这一条入口上。
  owner(ownerId);const pre=exact(value,['includeUnloaded']);if(pre.includeUnloaded!==undefined&&typeof pre.includeUnloaded!=='boolean')throw invalid()
  const db=await this.pool.connect()
  try{await db.query('begin isolation level repeatable read read only');const result=await this.listRows(db,ownerId,value,scope);await db.query('commit');return result}catch(error){await db.query('rollback');throw error}finally{db.release()}
 }
 /**
  * `list()` 的同一事务变体：业务定制层的 `BusinessDefinitionSourceReader.forScope`（`business-definition-source.ts`）
  * 要在同一个只读可重复读事务里既确定"哪些加载参与本次台账"、又读每份加载的声明与快照行——分两次快照，
  * 加载列表与随后算出的视图结果可能互相矛盾（例如列表里还在但读的瞬间已被卸载）。
  */
 async listInTransaction(db:PoolClient,ownerId:string,value:unknown):Promise<IndustryLoadPage>{return this.listRows(db,ownerId,value)}
 private async listRows(db:PoolClient,ownerId:string,value:unknown,scope?:string):Promise<IndustryLoadPage>{
  owner(ownerId);const row=exact(value,['includeUnloaded']);if(row.includeUnloaded!==undefined&&typeof row.includeUnloaded!=='boolean')throw invalid()
  const includeUnloaded=row.includeUnloaded===true
  const rows=(await db.query("select id from teloa_industry_loads where owner_id=$1 and ($2::boolean or status='active') and ($3::text is null or scope=$3) order by created_at,id",[ownerId,includeUnloaded,scope??null])).rows,items=[]
  for(const row of rows)items.push(await this.read(db,ownerId,row.id))
  return {items}
 }
 /** 缺表即视为该类下游尚未接入：卸载不因未初始化的表而失败，也不会遗漏已存在表上的解除。 */
 private async present(db:PoolClient,names:readonly string[]):Promise<Set<string>>{return presentTables(db,names)}
 /**
  * 本加载沿用来的持有实例：继任加载上的沿用项自己没有实例行，实例仍挂在被替代（或更早）的加载上，
  * 因此按 `load_id` 一行都找不到。卸载继任加载要连它们一起解除，否则升级过的模板卸载后仍留着一批可写实例。
  * 只取四类 kit 实例：知识与岗位的沿用项同样不改下游对象状态，与卸载"本地对象一律保留"的取舍一致。
  */
 private async carriedHolders(db:PoolClient,loadId:string):Promise<{table:string;itemInstanceId:string}[]>{return carriedInstanceHolders(db,loadId)}
 async cancelUnload(ownerId:string,value:unknown):Promise<IndustryUnloadCancellation>{
  owner(ownerId);const input=readIndustryUnloadRequest(value),now=this.identity.now()
  if(!Number.isFinite(Date.parse(now)))throw invalid()
  const db=await this.pool.connect()
  try{await db.query('begin');const result=await cancelTeamUnload(db,ownerId,input,now);await db.query('commit');return result}
  catch(error){await db.query('rollback');throw error}finally{db.release()}
 }
 /**
  * 卸载已加载模板：先按 (本人,请求) 复放回执，再在同一事务里 `for update` 锁住加载行核对状态、映射与阻塞项；
  * 通过后一次性解除四类实例（含沿用来的持有实例）、删除该加载的 Skill 使用关系、暂停该加载创建的计划，
  * 最后落卸载状态与回执。岗位、知识与任务不改状态：模板只失去活跃血缘，本地对象一律保留。
  * 任一核对不通过都不落任何写。
  */
 async unload(ownerId:string,value:unknown):Promise<IndustryLoadRecord>{return this.applyUnload(ownerId,value)}
 /** 后台仅推进用户已受理的固定请求；不创建新请求、不停止工作、不重放外部调用。 */
 async advancePendingUnloads(ownerId:string,signal:AbortSignal,report:(loadId:string,code:string)=>void=()=>{},
  reconcileNativeWork?:(request:IndustryUnloadRequest,signal:AbortSignal)=>Promise<number>):Promise<{checked:number;completed:number}>{
  owner(ownerId);signal.throwIfAborted()
  const now=this.identity.now();if(!Number.isFinite(Date.parse(now)))throw invalid()
  const requests=await claimTeamUnloadChecks(this.pool,ownerId,now),result={checked:0,completed:0}
  for(const request of requests){
   signal.throwIfAborted();result.checked++
   try{
    await reconcileNativeWork?.(request,signal)
    signal.throwIfAborted()
    if((await this.applyUnload(ownerId,request,true)).status==='unloaded')result.completed++
   }
   catch(error){
    if(error instanceof WorkError&&['team-unload-cancelled','team-unload-finished','team-lifecycle-changing'].includes(String(error.details?.reason)))continue
    try{report(request.loadId,error instanceof WorkError?error.code:'teloa/host-unavailable')}catch{/* 观察端口不影响其他团队的核对。 */}
   }
  }
  return result
 }
 private async applyUnload(ownerId:string,value:unknown,pendingOnly=false):Promise<IndustryLoadRecord>{
  owner(ownerId);const row=exact(value,['requestId','loadId','expectedMappingHash'])
  if(!uuid(row.requestId)||!uuid(row.loadId)||!hash(row.expectedMappingHash))throw invalid()
  const requestId=row.requestId.toLowerCase(),loadId=row.loadId.toLowerCase(),spec={loadId,expectedMappingHash:row.expectedMappingHash}
  const query='select *,request_spec=$3::jsonb as same_request from teloa_industry_load_unload_requests where owner_id=$1 and request_id=$2'
  const replay=async(db:PoolClient,receipt:Record<string,unknown>):Promise<IndustryLoadRecord>=>{
   if(!receipt.same_request)throw new WorkError('teloa/conflict','同一卸载请求不能更换目标加载或映射指纹。')
   let result:IndustryLoadRecord;try{result=await this.read(db,ownerId,receipt.load_id as string)}catch{throw corrupt()}
   if(result.id.toLowerCase()!==loadId||result.status!=='unloaded')throw corrupt()
   return result
  }
  const initial=(await this.pool.query(query,[ownerId,requestId,JSON.stringify(spec)])).rows[0]
  if(initial){
   const db=await this.pool.connect()
   try{await db.query('begin isolation level repeatable read read only');const result=await replay(db,initial);await db.query('commit');return result}catch(error){await db.query('rollback');throw error}finally{db.release()}
  }
  const now=this.identity.now();if(!Number.isFinite(Date.parse(now)))throw invalid()
  const db=await this.pool.connect()
  try{
   await db.query('begin');await lockTeamUnloadRequest(db,ownerId,requestId,!pendingOnly)
   await assertTeamUnloadNotCancelled(db,ownerId,requestId)
   const receipt=(await db.query(query,[ownerId,requestId,JSON.stringify(spec)])).rows[0]
   if(receipt){const result=await replay(db,receipt);await db.query('commit');return result}
   const initialScope=(await db.query('select scope from teloa_industry_loads where id=$1 and owner_id=$2',[loadId,ownerId])).rows[0]?.scope
   if(typeof initialScope!=='string')throw new WorkError('teloa/forbidden','行业模板加载记录不存在或不属于当前本人。')
   await lockTeamWorkLifecycle(db,ownerId,initialScope,!pendingOnly)
   if(pendingOnly&&!(await db.query("select 1 from teloa_team_work_gates where owner_id=$1 and scope=$2 and state='draining' and request_id=$3 and load_id=$4 and mapping_hash=$5",[ownerId,initialScope,requestId,loadId,spec.expectedMappingHash])).rowCount)throw new WorkError('teloa/conflict','原归档请求已不再等待。',{reason:'team-unload-finished'})
   // 归档收尾只退役该加载的采用关系。受管业务的正式配置与历史记录继续供恢复核对。
   await lockBusinessConfiguration(db,ownerId,initialScope)
   if((await readBusinessConfigurationManagement(db,ownerId,initialScope)).managed)
    await new BusinessConfigurationStore(this.pool).currentInTransaction(db,ownerId,initialScope)
   const configurationChange=await beginTeamConfigurationChange(db,ownerId,[initialScope])
   await db.query('select pg_advisory_xact_lock(hashtextextended($1,0))',['applications:'+ownerId])
   const locked=(await db.query('select owner_id,status,mapping_hash from teloa_industry_loads where id=$1 for update',[loadId])).rows[0]
   if(!locked||locked.owner_id!==ownerId)throw new WorkError('teloa/forbidden','行业模板加载记录不存在或不属于当前本人。')
   if(locked.status!=='active')throw new WorkError('teloa/conflict','行业模板加载已卸载或已被升级替代。')
   if(locked.mapping_hash!==spec.expectedMappingHash)throw new WorkError('teloa/version-conflict','行业模板加载的资源映射已变化，请重新核对。')
   await beginTeamUnload(db,ownerId,{scope:initialScope,loadId,requestId,mappingHash:spec.expectedMappingHash,now})
   const present=await this.present(db,[...detachTables,'teloa_skill_install_usages','teloa_plan_occurrences','teloa_plans','teloa_industry_plan_sources','teloa_tasks','teloa_task_runs','teloa_task_run_skill_refs','teloa_conversation_work_requests','teloa_conversation_report_tasks','teloa_team_native_work','teloa_team_data_work','teloa_security_actions','teloa_security_action_executions','teloa_artifact_publication_jobs','teloa_artifact_publication_rule_versions','teloa_groups','teloa_group_messages','teloa_group_routing_decisions','teloa_group_routing_attempts','teloa_group_routing_wakes','teloa_group_routing_outbox','teloa_group_work_inputs'])
   const blocked=await industryUnloadBlockers(db,ownerId,loadId,present)
   await recordTeamUnloadBlockers(db,ownerId,initialScope,now,blocked)
   if(blocked.length){const result=await this.read(db,ownerId,loadId);await db.query('commit');return result}
   await retireIndustryLoadInTransaction(db,ownerId,loadId,now,{present,plans:this.plans,identity:this.identity,note:'模板已卸载',dependency:'持续计划服务尚未接入，不能卸载仍在生效的行业计划。'})
   await cancelEmployeeKnowledgeImportBaselinesInTransaction(db,ownerId,loadId,now)
   await db.query("update teloa_industry_loads set status='unloaded',unloaded_at=$3 where id=$1 and owner_id=$2",[loadId,ownerId,now])
   await finishTeamUnload(db,ownerId,initialScope,now)
   await db.query('insert into teloa_industry_load_unload_requests values($1,$2,$3,$4)',[ownerId,requestId,JSON.stringify(spec),loadId])
   await finishTeamConfigurationChange(db,configurationChange,{kind:'package-unload',requestId},now)
   const result=await this.read(db,ownerId,loadId);await db.query('commit');return result
  }catch(error){await db.query('rollback');throw error}finally{db.release()}
 }
 /**
  * 升级到候选版本：固定一份升级计划、建立继任加载，并在同一笔写里按选择应用。
  * 差异用 contract 的比较核按两份固定内容重算（与客户端同一函数），`choices` 必须逐项覆盖发生变化的资源；
  * 通过后旧加载转 `superseded`，继任加载 `supersedes` 指回旧加载，沿用项记 `carried_from`=旧实例身份。
  * v5 候选模板通过三方比较修改原员工；`detach` 解除旧加载上该项的 kit 实例。
  * `candidate`/新增资源留作继任加载上的待接入项；Skill 按当前采用另行携带引用，跳过的可选 Skill 不进入准备。
  */
 async connectorCandidates(ownerId:string,value:unknown,scope?:string){
  owner(ownerId);const {loadId}=exact(value,['loadId'])
  if(!uuid(loadId))throw invalid()
  const db=await this.pool.connect()
  try{
   await db.query('begin isolation level repeatable read read only')
   const load=await this.read(db,ownerId,loadId)
   if(scope!==undefined&&load.scope!==scope)throw new WorkError('teloa/forbidden','只能查看当前业务的包内连接版本。')
   if(load.status!=='active'||load.standaloneResourceId)throw new WorkError('teloa/conflict','请选择当前生效的业务包。')
   const market=new MarketContentStore(this.pool,this.identity)
   const content=await readIndustryDefinitionContent(market,ownerId,load,db,false)
   const result=await listPackageConnectorCandidates(db,ownerId,load,content,market)
   await db.query('commit')
   return result
  }catch(error){await db.query('rollback');throw error}finally{db.release()}
 }

 async previewConnectorAdoption(ownerId:string,value:unknown):Promise<IndustryConnectorPreview>{
  owner(ownerId)
  return this.upgradePackage(ownerId,undefined,readIndustryConnectorPreviewRequest(value))
 }

 async previewConnectorAdoptionInTransaction(db:PoolClient,ownerId:string,scope:string,value:unknown,outer:TeamConfigurationChangeSet):Promise<IndustryConnectorPreview>{
  owner(ownerId)
  return this.upgradePackage(ownerId,undefined,readIndustryConnectorPreviewRequest(value),undefined,{db,scope,outer})
 }

 /** 调用方持有升级请求锁和团队事务，并负责最终授权与团队修订。 */
 async adoptConnectorsInTransaction(db:PoolClient,ownerId:string,scope:string,requestId:string,value:IndustryConnectorPreviewRequest,previewHash:string,outer:TeamConfigurationChangeSet):Promise<UpgradeResult>{
  owner(ownerId)
  const {loadId,expectedMappingHash,changes}=readIndustryConnectorPreviewRequest(value)
  const connectorAdoption=readIndustryConnectorAdoption({changes,previewHash})
  if(!uuid(requestId))throw invalid()
  const row=(await db.query('select content_id from teloa_industry_loads where owner_id=$1 and scope=$2 and id=$3',[ownerId,scope,loadId])).rows[0]
  if(!row)throw new WorkError('teloa/forbidden','只能切换当前业务的包内连接版本。')
  return this.upgradePackage(ownerId,requestId,{loadId,expectedMappingHash,candidateContentId:row.content_id,
   choices:industryConnectorAdoptionChoices(changes),connectorAdoption},undefined,{db,scope,outer})
 }

 async previewUpgrade(ownerId:string,value:unknown):Promise<IndustryUpgradePreview>{
  owner(ownerId)
  const request=readIndustryUpgradePreviewRequest(value),db=await this.pool.connect()
  try{
   await db.query('begin isolation level repeatable read read only')
   const load=await this.read(db,ownerId,request.loadId)
   if(load.status!=='active'||load.mappingHash!==request.expectedMappingHash)
    throw new WorkError('teloa/version-conflict','当前包采用已经变化，请重新选择加载。')
   if(load.standaloneResourceId)throw new WorkError('teloa/invalid-input','请从市场的已安装资源中选择要切换的版本。')
   const market=new MarketContentStore(this.pool,this.identity)
   const {content}=createIndustryLoadSource({get:(actor,input)=>market.getInTransaction(db,actor,input,false)})
   const baseline=await content(ownerId,load.contentId),candidate=await content(ownerId,request.candidateContentId)
   if(baseline.hash!==load.contentHash)throw corrupt()
   if(baseline.manifest.format!=='teloa.business-package/v5'||candidate.manifest.format!=='teloa.business-package/v5'||
    candidate.templateId!==load.templateId||candidate.domain!==load.domain||candidate.scope!==load.scope||
    !newerVersion(candidate.templateVersion,load.templateVersion))
    throw new WorkError('teloa/invalid-input','候选内容必须是同一业务包的更高版本。')
   const diff=compareIndustryUpdateCore(baseline,candidate)
   if(diff.kindChanges.length)throw new WorkError('teloa/invalid-input','同一资源标识的类型发生变化，需换用新资源标识单独迁移。')
   const configuration=await readTeamConfigurationCompositionInTransaction(db,ownerId,load.scope)
   const resources=await compareIndustryUpgradeResources(db,load,baseline,candidate,request.candidateContentId,configuration)
   const revision=await readTeamConfigurationHeadInTransaction(db,ownerId,load.scope)
   const digest=industryUpgradePreviewDigest(load,{id:request.candidateContentId,hash:candidate.hash},configuration,revision?.hash??null)
   await db.query('commit')
   return {...request,digest,resources}
  }catch(error){await db.query('rollback');throw error}finally{db.release()}
 }

 async upgrade(ownerId:string,value:unknown,automatic?:IndustryAutomaticUpgradeAdmission,requireComparison=false):Promise<UpgradeResult>{
  owner(ownerId);const row=exact(value,['requestId','loadId','candidateContentId','choices','expectedMappingHash','comparisonDigest','knowledgeResetDigest','skillAdoptionDigest','applicationAdoptionDigest','employeeTemplateDigest','configurationReview','connectorAdoption'])
  if(row.comparisonDigest!==undefined&&(!hash(row.comparisonDigest)||automatic))throw invalid()
  if(row.knowledgeResetDigest!==undefined&&!hash(row.knowledgeResetDigest))throw invalid()
  if(row.skillAdoptionDigest!==undefined&&!hash(row.skillAdoptionDigest))throw invalid()
  if(row.applicationAdoptionDigest!==undefined&&!hash(row.applicationAdoptionDigest))throw invalid()
  if(row.employeeTemplateDigest!==undefined&&!hash(row.employeeTemplateDigest))throw invalid()
  if(!uuid(row.requestId)||!uuid(row.loadId)||!uuid(row.candidateContentId)||!hash(row.expectedMappingHash))throw invalid()
  let choices:IndustryUpdateChoices
  try{choices=readIndustryUpdateChoices(row.choices)}catch{throw invalid()}
  const configurationReview=row.configurationReview===undefined?undefined:readIndustryConfigurationReviewRequest(row.configurationReview)
  const connectorAdoption=row.connectorAdoption===undefined?undefined:readIndustryConnectorAdoption(row.connectorAdoption)
  if(connectorAdoption&&(automatic||configurationReview||row.comparisonDigest!==undefined||row.knowledgeResetDigest!==undefined||row.skillAdoptionDigest!==undefined||
   row.applicationAdoptionDigest!==undefined||row.employeeTemplateDigest!==undefined||
   industryUpdateCanonical(choices)!==industryUpdateCanonical(industryConnectorAdoptionChoices(connectorAdoption.changes))))throw invalid()
  const requestId=row.requestId.toLowerCase(),loadId=row.loadId.toLowerCase(),candidateContentId=row.candidateContentId.toLowerCase()
  const spec={loadId,candidateContentId,expectedMappingHash:row.expectedMappingHash,choices,
   ...(row.comparisonDigest===undefined?{}:{comparisonDigest:row.comparisonDigest}),
   ...(row.knowledgeResetDigest===undefined?{}:{knowledgeResetDigest:row.knowledgeResetDigest as string}),...(row.skillAdoptionDigest===undefined?{}:{skillAdoptionDigest:row.skillAdoptionDigest as string}),...(row.applicationAdoptionDigest===undefined?{}:{applicationAdoptionDigest:row.applicationAdoptionDigest as string}),...(row.employeeTemplateDigest===undefined?{}:{employeeTemplateDigest:row.employeeTemplateDigest as string}),...configurationReview?{configurationReview}:{},...automatic?{automatic:{policyVersion:automatic.policyVersion,policy:automatic.policy}}:{},...connectorAdoption?{connectorAdoption}:{}}
  return this.upgradePackage(ownerId,requestId,spec,automatic,undefined,requireComparison)
 }

 private async upgradePackage(ownerId:string,requestId:string,spec:UpgradeSpec,automatic?:IndustryAutomaticUpgradeAdmission,transaction?:ConnectorAdoptionTransaction,requireComparison?:boolean):Promise<UpgradeResult>
 private async upgradePackage(ownerId:string,requestId:undefined,spec:IndustryConnectorPreviewRequest,automatic?:undefined,transaction?:ConnectorAdoptionTransaction):Promise<IndustryConnectorPreview>
 private async upgradePackage(ownerId:string,requestId:string|undefined,input:UpgradeSpec|IndustryConnectorPreviewRequest,automatic?:IndustryAutomaticUpgradeAdmission,transaction?:ConnectorAdoptionTransaction,requireComparison=false):Promise<UpgradeResult|IndustryConnectorPreview>{
  const {loadId,expectedMappingHash}=input
  const persisted='choices' in input?input:undefined
  const connectorChanges='changes' in input?input.changes:input.connectorAdoption?.changes
  const reader=transaction?.db??this.pool
  const query='select *,request_spec=$3::jsonb as same_request from teloa_industry_load_upgrade_requests where owner_id=$1 and request_id=$2'
  const replay=async(db:PoolClient,receipt:Record<string,unknown>):Promise<UpgradeResult>=>{
   if(!receipt.same_request)throw new WorkError('teloa/conflict','同一升级请求不能更换目标加载、候选内容或处理方式。')
   let superseded:IndustryLoadRecord,successor:IndustryLoadRecord
   try{superseded=await this.read(db,ownerId,receipt.load_id as string);successor=await this.read(db,ownerId,receipt.successor_load_id as string)}catch{throw corrupt()}
   if(transaction&&superseded.scope!==transaction.scope)throw new WorkError('teloa/forbidden','只能恢复当前业务的升级回执。')
   if(superseded.id.toLowerCase()!==loadId||superseded.status!=='superseded'||successor.upgrade?.loadId.toLowerCase()!==loadId)throw corrupt()
   return {superseded,successor,...successor.status!=='active'?{historical:true}:{}}
  }
  const replaySaved=async()=>{
   if(!requestId)return
   const initial=(await reader.query(query,[ownerId,requestId,JSON.stringify(input)])).rows[0]
   if(!initial)return
   if(transaction)return replay(transaction.db,initial)
   const db=await this.pool.connect()
   try{await db.query('begin isolation level repeatable read read only');const result=await replay(db,initial);await db.query('commit');return result}catch(error){await db.query('rollback');throw error}finally{db.release()}
  }
  const initial=await replaySaved()
  if(initial)return initial
  const market=new MarketContentStore(this.pool,this.identity)
  const source=transaction?createIndustryLoadSource({get:(actor,input)=>market.getInTransaction(transaction.db,actor,input,false)}):this.source
  if(!source.content)throw new WorkError('teloa/dependency-unavailable','行业模板内容读取尚未接入，不能比较升级差异。')
  const current=transaction?await this.read(transaction.db,ownerId,loadId):await this.get(ownerId,{loadId})
  if(transaction&&current.scope!==transaction.scope)throw new WorkError('teloa/forbidden','只能切换当前业务的包内连接版本。')
  if(current.status!=='active'){
   const receipt=await replaySaved()
   if(receipt)return receipt
   throw new WorkError('teloa/conflict','行业模板加载已卸载或已被升级替代。')
  }
  if(current.standaloneResourceId)throw new WorkError('teloa/invalid-input','请从市场的已安装资源中选择要切换的版本。')
  if(current.mappingHash!==expectedMappingHash)throw new WorkError('teloa/version-conflict','行业模板加载的资源映射已变化，请重新核对。')
  const spec:UpgradeSpec=persisted??{loadId,expectedMappingHash,candidateContentId:current.contentId,choices:industryConnectorAdoptionChoices(connectorChanges!)}
  const {choices,candidateContentId,configurationReview}=spec
  const baseline=await source.content(ownerId,current.contentId)
  if(baseline.hash!==current.contentHash)throw new WorkError('teloa/source-unavailable','行业模板固定来源不一致，请重新核对。')
  if(connectorChanges&&candidateContentId!==current.contentId)throw invalid()
  const candidate=connectorChanges?baseline:await source.content(ownerId,candidateContentId)
  if(candidate.templateId!==current.templateId||candidate.domain!==current.domain||candidate.scope!==current.scope||
   !connectorChanges&&!newerVersion(candidate.templateVersion,current.templateVersion))throw new WorkError('teloa/invalid-input','候选内容必须是同一行业模板的更高版本。')
  const diff=compareIndustryUpdateCore(baseline,candidate,automatic?[]:current.items)
  if(automatic&&industryUpdateCanonical(choices)!==industryUpdateCanonical(automaticIndustryUpgradeChoices(baseline,candidate,automatic.policy)))
   throw automaticUpgradeReview('scope','候选包或自动采用范围已变化。')
  if(diff.kindChanges.length)throw new WorkError('teloa/invalid-input','同一资源标识的类型发生变化，需换用新资源标识单独迁移。')
  const candidateSnapshot=await source.read(ownerId,candidateContentId,candidate.hash)
  const v5=candidateSnapshot.format==='teloa.business-package/v5'
  if(connectorChanges&&!v5)throw invalid()
  if(spec.comparisonDigest!==undefined&&!v5)throw invalid()
  if(v5&&requireComparison&&!connectorChanges&&!spec.comparisonDigest)
   throw new WorkError('teloa/version-conflict','请先比较团队实际采用与候选包。',{reason:'industry-upgrade-preview-required'})
  const problem=connectorChanges?undefined:industryUpdateChoiceProblem(diff,choices,v5)
  if(problem)throw new WorkError('teloa/invalid-input',problem)
  const roleInstances=new Set(current.items.filter(item=>item.kind==='role').map(item=>item.instanceId.toLowerCase()))
  for(const key of Object.keys(choices.roles))if(!roleInstances.has(key.toLowerCase()))throw new WorkError('teloa/invalid-input','员工处理方式指向的员工不属于本次加载。')
  const publishedIds=new Set(baseline.manifest.resources.map(item=>item.id))
  const localTemplates=current.items.filter(item=>!publishedIds.has(item.localId)&&item.definitionSource)
  const stored=connectorChanges||localTemplates.length?(await reader.query('select source_snapshot from teloa_industry_loads where owner_id=$1 and id=$2',[ownerId,loadId])).rows[0]?.source_snapshot:undefined
  const snapshot=sourceSnapshot(connectorChanges?stored:candidateSnapshot);scopeLabel(snapshot.scope)
  const employeeReview=v5,resourceChoices=employeeReview?{...choices,roles:{}}:choices
  if(!employeeReview&&spec.employeeTemplateDigest!==undefined)throw invalid()
  const employeeSuccessors=employeeReview?industryEmployeeTemplateSuccessors(baseline.manifest,candidate.manifest):new Map()
  const employeeTargets=connectorChanges?[]:employeeTemplateUpgradeTargets(current,employeeSuccessors,choices)
  const rolesByCandidateId=new Map(current.items.flatMap(item=>{
   const next=employeeSuccessors.get(item.localId)
   return next&&item.kind==='role'?[[next.id,item] as const]:[]
  }))
  for(const item of localTemplates)if(item.kind==='role')rolesByCandidateId.set(item.localId,item)
  const retainedLocalIds=new Set<string>()
  if(!connectorChanges&&localTemplates.length){
   const currentResources=new Map(sourceSnapshot(stored).resources.map(item=>[item.localId,item]))
   const candidateIds=new Set(snapshot.resources.map(item=>item.localId))
   for(const item of localTemplates){
    if(!v5||candidateIds.has(item.localId))throw new WorkError('teloa/conflict','候选包与当前业务新增模板的编号冲突，请先核对本地采用。',{resourceId:item.localId})
    const resource=currentResources.get(item.localId)
    if(!resource?.definitionSource||!resource.available)throw corrupt()
    snapshot.resources.push(resource);retainedLocalIds.add(item.localId)
   }
   if(snapshot.resources.length>500)throw new WorkError('teloa/conflict','保留本地模板后资源超过 500 项，请先调整采用。')
  }
  if(snapshot.scope!==current.scope||snapshot.domain!==candidate.domain||snapshot.templateId!==candidate.templateId||snapshot.templateVersion!==candidate.templateVersion)throw new WorkError('teloa/source-unavailable','升级固定来源与候选身份或业务范围不一致。')
  if(v5&&!connectorChanges){
   const previous=new Map(current.items.map(item=>[item.localId,item]))
   for(const item of snapshot.resources){
    const old=item.kind==='role'?rolesByCandidateId.get(item.localId):previous.get(item.localId)
    const choice=choices.resources[item.localId]??'keep'
    if(choice==='skip'||choice==='keep'&&old?.status==='skipped'){
     if(item.required)throw new WorkError('teloa/invalid-input','必需资源不能跳过：'+item.title)
     item.available=false
    }else if(choice==='keep'&&old&&isIndustryPinnedDefinitionKind(item.kind)){
     item.available=true
     if(!isIndustryPackageConnectorKind(item.kind)){
      const fixed=old.definitionSource??{contentId:current.contentId,contentHash:current.contentHash}
      item.definitionSource=old.localId===item.localId||fixed.resourceId?fixed:{...fixed,resourceId:old.localId}
      item.title=old.title
      item.version=old.version
      if(old.modelDependencies)item.modelDependencies=old.modelDependencies
      else delete item.modelDependencies
     }
    }
   }
  }
  if(choices.relations==='keep'||retainedLocalIds.size){
   const locals=new Map(current.items.map(item=>[item.instanceId,employeeSuccessors.get(item.localId)?.id??item.localId])),present=new Set(snapshot.resources.map(item=>item.localId))
   const retained=current.relations.map(link=>({kind:link.kind,from:locals.get(link.from)!,to:locals.get(link.to)!}))
    .filter(link=>choices.relations==='keep'?present.has(link.from):retainedLocalIds.has(link.from)||retainedLocalIds.has(link.to))
   if(employeeReview&&retained.some(link=>!present.has(link.from)||!present.has(link.to)))throw new WorkError('teloa/conflict','保留的员工关系仍引用将移出的资源，请调整关系选择。')
   snapshot.relations=[...(choices.relations==='keep'?[]:snapshot.relations),...retained.filter(link=>present.has(link.from)&&present.has(link.to))]
  }
  if(v5&&!connectorChanges){
   const localIds=new Map(current.items.map(item=>[item.instanceId,item.localId]))
   const previousEntries=current.entrypoints.map(id=>localIds.get(id)!)
   const selected=choices.entrypoints==='keep'?previousEntries:snapshot.entrypoints
   const availableIds=new Set(snapshot.resources.map(item=>item.localId))
   if(selected.some(id=>!availableIds.has(id)||['skip','detach'].includes(choices.resources[id]!)))
    throw new WorkError('teloa/conflict','所选常用入口引用了将移出或跳过的资源，请调整入口选择。')
   snapshot.entrypoints=[...new Set([...selected,...previousEntries.filter(id=>retainedLocalIds.has(id))])]
  }
  if(employeeReview)for(const item of snapshot.resources)if(item.kind==='role'&&choices.resources[item.localId]==='skip'){
   if(item.required)throw new WorkError('teloa/invalid-input','候选包的必需员工模板不能跳过。')
   item.available=false
  }
  for(const item of snapshot.resources)if(item.kind==='skill'&&(choices.resources[item.localId]==='skip'||(choices.resources[item.localId]??'keep')==='keep'&&current.items.some(old=>old.localId===item.localId&&old.status==='skipped'))){
   if(item.required)throw new WorkError('teloa/invalid-input','候选包的必需技能不能跳过，请保留当前采用或选择候选版本。')
   item.available=false
  }
  for(const item of snapshot.resources)if(item.kind==='knowledge'&&(choices.resources[item.localId]==='skip'||(choices.resources[item.localId]??'keep')==='keep'&&current.items.some(old=>old.localId===item.localId&&old.status==='skipped'))){
   if(item.required)throw new WorkError('teloa/invalid-input','候选包的必需知识不能跳过，请保留当前采用或选择候选版本。')
   item.available=false
  }
  for(const item of snapshot.resources)if(item.kind==='application'&&(choices.resources[item.localId]==='skip'||(choices.resources[item.localId]??'keep')==='keep'&&current.items.some(old=>old.localId===item.localId&&old.status==='skipped'))){
   if(item.required)throw new WorkError('teloa/invalid-input','候选包的必需应用不能跳过，请保留当前采用或选择候选版本。')
   item.available=false
  }
  for(const item of snapshot.resources)if(item.kind==='plugin'&&(choices.resources[item.localId]==='skip'||(choices.resources[item.localId]??'keep')==='keep'&&current.items.some(old=>old.localId===item.localId&&old.status==='skipped'))){
   if(item.required)throw new WorkError('teloa/invalid-input','候选包的必需平台扩展不能跳过。')
   item.available=false
  }
  for(const item of snapshot.resources)if(item.kind==='business-configuration'&&(choices.resources[item.localId]==='skip'||(choices.resources[item.localId]??'keep')==='keep'&&current.items.some(old=>old.localId===item.localId&&old.status==='skipped'))){
   if(item.required)throw new WorkError('teloa/invalid-input','候选包的必需业务配置不能跳过。')
   item.available=false
  }
  let digest=createHash('sha256').update(industryUpdateCanonical(diff)).digest('hex')
  // 未列出选择的资源一律未变化，默认沿用旧实例；`candidate`/`skip`/`detach` 与新增资源都不带沿用来源。
  // 只有有实例投影的六类才标沿用（`carryKinds`），知识在事务内排除尚未准备的空实例，Skill 按实际采用清单携带。
  // 沿用来源恒指向**真正持有实例**的那一项：旧项自己也是沿用项时要继续往上指，否则链式升级第二跳就落空
  // （v1.1 的沿用项自身没有实例行，v1.2 指向它会让投影取不到状态、kit 的防重判据也失效）。
  const carriedFrom=new Map(snapshot.resources.flatMap(item=>{
   const old=carryKinds.includes(item.kind)&&!(v5&&isIndustryPackageConnectorKind(item.kind))?
    v5&&item.kind==='role'?rolesByCandidateId.get(item.localId):current.items.find(row=>row.localId===item.localId):undefined
   return old&&(!v5||item.available)&&(choices.resources[item.localId]??'keep')==='keep'?[[item.localId,old.carriedFrom??old.instanceId] as [string,string]]:[]
  }))
  // `detach` 只可能落在被移除的资源上（取值表已保证）。四类 kit 实例按类型定位到唯一一张表；
  // 知识、岗位、能力、计划与任务不改状态，只是随旧加载一起失去活跃血缘——与卸载的取舍一致。
  // 解除的是**持有实例的那一项**：本次加载自己就是继任加载时，被移除项的实例还挂在更早的加载上。
  const detachTargets=Object.entries(choices.resources).flatMap(([localId,choice])=>{
   const item=choice==='detach'||connectorChanges&&(choice==='candidate'||choice==='skip')?current.items.find(row=>row.localId===localId):undefined
   const table=item&&item.kind in detachTableByKind?detachTableByKind[item.kind as keyof typeof detachTableByKind]:undefined
   return item&&table?[{table,itemInstanceId:item.carriedFrom??item.instanceId}]:[]
  })
  // `use-template` 的岗位按候选内容里的同一资源标识重放模板字段；候选里没有这个岗位就无从重放。
  const roleTargets=employeeReview?[]:Object.entries(choices.roles).flatMap(([key,choice])=>{
   if(choice!=='use-template')return []
   const item=current.items.find(row=>row.instanceId.toLowerCase()===key.toLowerCase())!
   const resource=candidate.manifest.resources.find(row=>row.id===item.localId)
   if(!resource||resource.kind!=='role'||resource.source.kind!=='local')throw new WorkError('teloa/invalid-input','采用模板定义的员工在候选模板中已移除或不再是包内定义。')
   return [{loadId,itemInstanceId:item.instanceId,contentId:candidateContentId,contentHash:candidate.hash,itemLocalId:item.localId,itemVersion:resource.version}]
  })
  if(roleTargets.length&&!this.roles)throw new WorkError('teloa/dependency-unavailable','员工服务尚未接入，不能按模板重放员工定义。')
  const now=this.identity.now();if(!Number.isFinite(Date.parse(now)))throw invalid()
  const db=transaction?.db??await this.pool.connect()
  try{
   if(!transaction)await db.query('begin')
   if(requestId){
    await lockIndustryLoadUpgradeRequest(db,ownerId,requestId)
    const receipt=(await db.query(query,[ownerId,requestId,JSON.stringify(spec)])).rows[0]
    if(receipt){const result=await replay(db,receipt);if(!transaction)await db.query('commit');return result}
   }
   await lockBusinessConfigurationRequests(db,ownerId)
   await assertTeamNewWork(db,ownerId,[current.scope])
   const scopes=transaction?[current.scope]:[current.scope,...await teamConfigurationLoadEmployeeScopes(db,ownerId,loadId)]
   if(transaction)await assertTeamConfigurationChangeScopes(db,ownerId,scopes,transaction.outer)
   const configurationChange=transaction?.outer??await beginTeamConfigurationChange(db,ownerId,scopes)
   await lockBusinessConfiguration(db,ownerId,current.scope)
   if(spec.comparisonDigest){
    const start=configurationChange.find(change=>change.scope===current.scope)
    if(!start||industryUpgradePreviewDigest(current,{id:candidateContentId,hash:candidate.hash},start.snapshot,start.head?.hash??null)!==spec.comparisonDigest)
     throw new WorkError('teloa/version-conflict','团队配置已在预览后变化，请重新比较。',{reason:'industry-upgrade-preview-stale'})
   }
   if(v5)await this.retainConnectorDefinitions(db,ownerId,current,snapshot,candidateContentId,choices,carriedFrom)
   const {managed}=await readBusinessConfigurationManagement(db,ownerId,current.scope)
   const checkLedger=v5&&!managed&&[...current.items,...snapshot.resources].some(item=>['object-type','business-view','business-action'].includes(item.kind))
   if(checkLedger){
    await lockBusinessRuntime(db,ownerId,current.scope,'exclusive')
    await lockBusinessSnapshotWrites(db,ownerId,current.scope)
   }
   if(automatic&&!managed&&Object.keys(choices.resources).length)throw automaticUpgradeReview('dependencies','候选配置尚无已采用的受管配置基线。')
   if(!connectorChanges&&managed&&!this.configurationUpgrade)await this.lockConfiguration(db,ownerId,current.scope)
   if(!managed&&configurationReview)throw invalid()
   const configurationUpgrade=managed&&!connectorChanges?await this.configurationUpgrade!():undefined
   const managedConfiguration=await configurationUpgrade?.prepareInTransaction(db,ownerId,{load:current,candidate:{id:candidateContentId,hash:candidate.hash},items:snapshot.resources,choices:resourceChoices,
    ...configurationReview?{review:configurationReview}:{},...automatic?{automatic:automatic.policy.changes}:{},
   })
   await db.query('select pg_advisory_xact_lock(hashtextextended($1,0))',['applications:'+ownerId])
   await automatic?.beforeUpgrade(db,current,{id:candidateContentId,hash:candidate.hash,version:candidate.templateVersion})
   const present=await this.present(db,[...detachTables,'teloa_roles','teloa_industry_role_instances','teloa_skill_installations','teloa_skill_install_usages','teloa_plan_occurrences','teloa_plans','teloa_industry_plan_sources','teloa_tasks','teloa_task_runs','teloa_task_run_skill_refs','teloa_plan_task_links'])
   const upgradeRoleIds=await industryUpgradeEmployeeIds(db,ownerId,current.id,present,true)
   const locked=(await db.query('select owner_id,status,mapping_hash,content_hash,space_id from teloa_industry_loads where id=$1 for update',[loadId])).rows[0]
   if(!locked||locked.owner_id!==ownerId)throw new WorkError('teloa/forbidden','行业模板加载记录不存在或不属于当前本人。')
   if(locked.status!=='active')throw new WorkError('teloa/conflict','行业模板加载已卸载或已被升级替代。')
   if(locked.mapping_hash!==spec.expectedMappingHash)throw new WorkError('teloa/version-conflict','行业模板加载的资源映射已变化，请重新核对。')
   if(locked.content_hash!==current.contentHash||locked.space_id!==current.space.id)throw corrupt()
   if(v5){
    const retained=[...rolesByCandidateId].filter(([id])=>carriedFrom.has(id))
    const candidates=retained.flatMap(([,item])=>[item.instanceId,...(item.carriedFrom?[item.carriedFrom]:[])])
    const holders=new Set(candidates.length&&present.has('teloa_industry_role_instances')?(await db.query(`select item_instance_id
     from teloa_industry_role_instances where owner_id=$1 and scope=$2 and item_instance_id=any($3::uuid[])`,[ownerId,current.scope,candidates])).rows.map(row=>row.item_instance_id):[])
    for(const [id,item] of retained){
     if(holders.has(item.instanceId))carriedFrom.set(id,item.instanceId)
     else if(!holders.has(item.carriedFrom))carriedFrom.delete(id)
    }
   }
   const blocked=await industryUpgradePlanBlockers(db,ownerId,loadId,present)
   if(blocked.length)throw new WorkError('teloa/conflict','存在进行中的计划执行或运行，暂不能升级。',{blockers:blocked})
   if(connectorChanges)await assertMcpReplacements(db,ownerId,current,choices,connectorChanges.map(item=>item.localId))
   if((await db.query("select to_regclass('teloa_employee_knowledge_import_transitions') as present")).rows[0]?.present!=null&&(await db.query("select 1 from teloa_employee_knowledge_import_transitions where owner_id=$1 and load_id=$2 and state='pending' limit 1",[ownerId,loadId])).rowCount)throw new WorkError('teloa/conflict','当前包知识尚在接入，请先重试完成资料接入或卸载当前包，再升级。',{reason:'employee-knowledge-import-pending'})
   const preparedKnowledge=await this.preparedKnowledge(db,ownerId,current)
   for(const item of snapshot.resources.filter(item=>item.kind==='knowledge'&&carriedFrom.has(item.localId))){
    const old=current.items.find(old=>old.localId===item.localId)!
    if(old.status==='skipped')carriedFrom.delete(item.localId)
    else if(preparedKnowledge.has(carriedFrom.get(item.localId)!))item.available=true
    else{
     if(choices.resources[item.localId]==='keep')throw new WorkError('teloa/dependency-unavailable','当前知识尚未准备，不能把保留当前版本变成采用候选版本。请先准备原知识或选择候选版本。',{itemInstanceId:old.instanceId})
     carriedFrom.delete(item.localId)
    }
   }
   const candidateFixed={id:candidateContentId,hash:candidate.hash}
   const versionSelection=connectorChanges?await preparePackageConnectorChanges(db,ownerId,market,current,baseline.manifest,snapshot,connectorChanges):undefined
   const connectors=versionSelection?.items
   const employeePlans:{itemInstanceId:string;plan:EmployeeTemplatePlan}[]=[],employeeHolders:string[]=[]
   for(const {itemInstanceId,localId,holder,plan} of versionSelection?.employees??[]){
    carriedFrom.set(localId,holder);employeeHolders.push(holder);employeePlans.push({itemInstanceId,plan})
   }
   if(employeeTargets.length&&present.has('teloa_industry_role_instances')&&present.has('teloa_roles')){
    const actor={ownerId,kind:'human'} as const
    const originals=new Map<string,MarketContent>(),predecessors=new Map<string,IndustryLoadRecord|undefined>()
    const previous=async(load:IndustryLoadRecord)=>{
     if(predecessors.has(load.id))return predecessors.get(load.id)
     const priorId=load.restoration?.loadId??load.upgrade?.loadId??(await db.query('select reloads from teloa_industry_loads where owner_id=$1 and id=$2',[ownerId,load.id])).rows[0]?.reloads
     const prior=priorId?await this.read(db,ownerId,priorId):undefined
     predecessors.set(load.id,prior)
     return prior
    }
    let target:MarketContent|undefined
    for(const {item,next} of employeeTargets){
     const role=await readAdoptedEmployeeTemplateRole(db,ownerId,current,item,true)
     if(!role)continue
     const basis=await readEmployeeTemplateBasis(current,item,previous)
     const fixed=loadedIndustryRoleTarget(basis.load,basis.item)
     const original=originals.get(fixed.contentId)??await market.getInTransaction(db,actor,{contentId:fixed.contentId})
     originals.set(original.id,original)
     target??=await market.getInTransaction(db,actor,{contentId:candidateContentId})
     const before=readIndustryRoleTemplate(original,fixed)
     const after=readIndustryRoleTemplate(target,{contentId:candidateContentId,contentHash:candidate.hash,itemLocalId:next.id,itemVersion:next.version})
     if(before.definition.kind!==role.kind||after.definition.kind!==role.kind)throw new WorkError('teloa/conflict','候选模板改变了现有员工的身份类型，请调整升级选择。')
     const holder=item.carriedFrom??item.instanceId
     carriedFrom.set(next.id,holder);employeeHolders.push(holder)
     const plan=planEmployeeTemplateChange(role,before.definition,after.definition,false)
     if(plan.fields.length)employeePlans.push({itemInstanceId:item.instanceId,plan})
    }
   }
   const applicationPreview=await previewIndustryApplicationUpgrade(db,ownerId,current,candidateFixed,resourceChoices,market,snapshot.resources)
   if(!automatic&&!connectors&&(applicationPreview.items.some(i=>i.revision>0)||spec.applicationAdoptionDigest!==undefined)&&spec.applicationAdoptionDigest!==applicationPreview.digest)throw new WorkError(spec.applicationAdoptionDigest===undefined?'teloa/conflict':'teloa/version-conflict','请核对当前实际采用的应用版本及本次升级处理方式。',{reason:'industry-application-adoption-review',applicationAdoptions:applicationPreview})
   const skillPreview=await previewIndustrySkillUpgrade(db,ownerId,current,candidateFixed,resourceChoices,true,connectors?undefined:{snapshot,carriedFrom})
   if(v5)await assertIndustryUpgradeDefinitionDependencies(db,ownerId,market,{contentId:candidateContentId,contentHash:candidate.hash},
    snapshot,carriedFrom,skillPreview,versionSelection?.workflowOverrides)
   if(automatic&&skillPreview.roleChanges?.length)throw automaticUpgradeReview('permissions','员工技能绑定发生变化，需要人工核对。')
   if(!automatic&&!connectors&&(skillPreview.items.length||skillPreview.roleChanges?.length||spec.skillAdoptionDigest!==undefined)&&spec.skillAdoptionDigest!==skillPreview.digest)throw new WorkError(spec.skillAdoptionDigest===undefined?'teloa/conflict':'teloa/version-conflict','请核对当前实际采用的技能及本次升级处理方式。',{reason:'industry-skill-adoption-review',skillAdoptions:skillPreview})
   const selectedRoles=new Map(Object.entries(choices.roles).map(([key,choice])=>[key.toLowerCase(),choice]))
   const skillsByRole=new Map(skillPreview.roleChanges?.map(change=>[change.roleId,change.after]))
   if(versionSelection){
    for(const {itemInstanceId,plan,choice} of versionSelection.employees){
     if(choice)selectedRoles.set(itemInstanceId,choice)
     else if(requestId&&plan.fields.some(field=>field.change==='conflict'))
      throw new WorkError('teloa/conflict','员工有本地定制，请先确认冲突字段的处理方式。',{roleId:plan.role.id})
    }
   }else if(employeePlans.length){
    if(automatic)throw automaticUpgradeReview('permissions','员工模板变更需要本人核对。')
    const items=employeePlans.map(({itemInstanceId,plan})=>{
     const skills=skillsByRole.get(plan.role.id)
     return {itemInstanceId,change:{roleId:plan.role.id,name:plan.role.name,fields:plan.fields,dependenciesChanged:!!skills,
      mayPause:resolveEmployeeTemplateChange(plan,'keep-local',skills).pause||resolveEmployeeTemplateChange(plan,'use-template',skills).pause}}
    })
    const preview=readIndustryEmployeeUpgradePreview({loadId,candidateContentId,items,digest:teamConfigurationHash({ownerId,loadId,mappingHash:current.mappingHash,candidate:candidateFixed,
     choices:resourceChoices,employeePlans,skills:skillPreview.digest,applications:applicationPreview.digest})})
    const conflicts=items.filter(item=>item.change.fields.some(field=>field.change==='conflict')).map(item=>item.itemInstanceId).sort()
    if(spec.employeeTemplateDigest!==preview.digest||!same(Object.keys(choices.roles).map(id=>id.toLowerCase()).sort(),conflicts))
     throw new WorkError(spec.employeeTemplateDigest!==undefined&&spec.employeeTemplateDigest!==preview.digest?'teloa/version-conflict':'teloa/conflict',
      '请核对员工实际配置和所选模板，并确认冲突字段的处理方式。',{reason:'industry-employee-template-review',employeeTemplates:preview})
   }else if(employeeReview&&(spec.employeeTemplateDigest!==undefined||selectedRoles.size))throw new WorkError('teloa/version-conflict','员工差异已变化，请重新核对升级。')
   const employeeWrites=employeePlans.map(({itemInstanceId,plan})=>resolveEmployeeTemplateChange(plan,selectedRoles.get(itemInstanceId)??'keep-local',skillsByRole.get(plan.role.id)))
    .filter(write=>write.edit||write.pause)
   if(employeeWrites.length&&!this.roles?.applyEmployeeTemplateInTransaction)throw new WorkError('teloa/dependency-unavailable','员工模板配置写入口尚未接入。')
   const runChoices=managedConfiguration&&!managedConfiguration.change?{...choices,resources:{...choices.resources,
    ...Object.fromEntries(current.items.filter(item=>item.kind==='business-configuration').map(item=>[item.localId,'keep' as const])),
   }}:choices
   const incompatible=await industryUpgradeRunBlockers(db,ownerId,current,upgradeRoleIds,present,runChoices,skillPreview)
   if(incompatible.length)throw new WorkError('teloa/conflict','本次变更不能与这些工作的固定版本同时使用，请等待工作结束后再升级。',{blockers:incompatible})
   if(connectors){
    const plans=await plansUsingIndustryLoad(db,ownerId,loadId,present,true)
    const plansToPause=plans.filter(plan=>plan.state==='active'&&!plan.trigger_retirement).length
    const head=configurationChange.find(start=>start.scope===current.scope)?.head?.hash??null
    const previewHash=teamConfigurationHash({ownerId,loadId,expectedMappingHash,head,snapshot,connectorChanges,plans,employeePlans,
     carried:[...carriedFrom].sort(),skills:skillPreview.digest,applications:applicationPreview.digest})
    if(!requestId){if(!transaction)await db.query('rollback');return {loadId,mappingHash:expectedMappingHash,items:connectors,plansToPause,previewHash}}
    if(spec.connectorAdoption?.previewHash!==previewHash)throw new WorkError('teloa/version-conflict','资源版本预览已变化，请重新预览后确认。')
    digest=previewHash
   }
   if(!requestId)throw corrupt()
   for(const {item,input} of versionSelection?.derived??[]){
    const {content}=await market.importInTransaction(db,{ownerId,kind:'human'},{...input,requestId:this.identity.id()})
    item.definitionSource={contentId:content.id,contentHash:content.hash,...isIndustryPackageWorkflowKind(item.kind)?{}:{resourceId:item.localId}}
   }
   const templateRoles=new Set(employeeWrites.map(write=>write.role.id)),skillChanges=skillPreview.roleChanges?.filter(change=>!templateRoles.has(change.roleId))??[]
   if(skillChanges.length&&!this.roles?.applySkillBindingsInTransaction)throw new WorkError('teloa/dependency-unavailable','员工技能变更服务尚未接入，不能完成此升级。')
   const knowledgeRoles=await this.knowledgeUpgradeRoles(db,ownerId,current,snapshot,choices,employeeHolders)
   await this.resetKnowledgeForImport(db,ownerId,this.knowledgeUpgradeResetLoad(current,choices),{id:candidateContentId,hash:candidate.hash,choices},spec.knowledgeResetDigest,requestId,now,knowledgeRoles,configurationChange)
   const configuration=managedConfiguration?await configurationUpgrade!.applyInTransaction(db,ownerId,requestId,managedConfiguration,configurationChange):undefined
   const successorId=await this.insert(db,ownerId,{contentId:candidateContentId,contentHash:candidate.hash,target:{kind:'existing',spaceId:current.space.id,expectedVersion:current.space.version}},snapshot,now,{duplicate:'reject',supersedes:loadId,carriedFrom,...configuration?{configuration}:{},...connectors?{samePackage:true}:{}})
   await carryApplicationAdoptions(db,ownerId,loadId,successorId,choices,market,now)
   const skillAdoptions=skillPreview.items.length||skillPreview.roleChanges?.length?await carryIndustrySkillUpgrade(db,ownerId,successorId,skillPreview):undefined
   await db.query('insert into teloa_industry_upgrade_plans(owner_id,load_id,successor_load_id,choices,diff_digest,created_at,skill_adoptions,skill_adoptions_digest,application_adoptions,application_adoptions_digest) values($1,$2,$3,$4,$5,$6,$7,$8,$9,$10)',[ownerId,loadId,successorId,JSON.stringify(choices),digest,now,skillAdoptions?JSON.stringify(skillAdoptions):null,skillAdoptions?industrySkillUpgradeSnapshotDigest(ownerId,loadId,successorId,skillAdoptions):null,applicationPreview.items.length?JSON.stringify(applicationPreview):null,applicationPreview.items.length?industryApplicationUpgradeDigest(ownerId,loadId,successorId,applicationPreview):null])
   if(!connectors)await db.query("update teloa_industry_loads set status='superseded' where id=$1 and owner_id=$2",[loadId,ownerId])
   if(checkLedger)await this.assertUpgradeLedger(db,ownerId,current,successorId,market)
   for(const target of detachTargets)if(present.has(target.table)){
    if(connectors&&(await db.query(`select 1 from teloa_industry_load_items i join teloa_industry_loads l on l.id=i.load_id
     where l.owner_id=$1 and l.status='active' and coalesce(i.carried_from,i.instance_id)=$2 limit 1`,[ownerId,target.itemInstanceId])).rowCount)continue
    await detachIndustryInstanceByItem(db,target.table,ownerId,target.itemInstanceId,now)
   }
   for(const target of roleTargets)await this.roles!.applyTemplateInTransaction(db,ownerId,target,configurationChange)
   for(const write of employeeWrites)await this.roles!.applyEmployeeTemplateInTransaction!(db,ownerId,write,configurationChange)
   for(const change of skillChanges)await this.roles!.applySkillBindingsInTransaction!(db,ownerId,change,configurationChange)
   await this.moveUpgradeKnowledge(db,ownerId,current,successorId,snapshot,carriedFrom,choices,knowledgeRoles,now)
   await retireIndustryUpgradePlanTriggers(db,ownerId,{loadId,successorLoadId:successorId,requestId,at:now},present)
   await db.query('insert into teloa_industry_load_upgrade_requests values($1,$2,$3,$4,$5)',[ownerId,requestId,JSON.stringify(spec),loadId,successorId])
   if(!transaction)await finishTeamConfigurationChange(db,configurationChange,{kind:'package-upgrade',requestId},now)
   const superseded=await this.read(db,ownerId,loadId),successor=await this.read(db,ownerId,successorId)
   await automatic?.afterUpgrade(db,successor)
   if(!transaction)await db.query('commit')
   return {superseded,successor}
  }catch(error){if(!transaction)await db.query('rollback');throw error}finally{if(!transaction)db.release()}
 }

 /** 保留实际采用的发行。只有已登记且有效的实例才沿用，待准备项仍使用所选的固定定义。 */
 private async retainConnectorDefinitions(db:PoolClient,ownerId:string,current:IndustryLoadRecord,snapshot:ResolvedIndustryLoadSourceSnapshot,
  candidateContentId:string,choices:IndustryUpdateChoices,carriedFrom:Map<string,string>){
  const previous=new Map(current.items.map(item=>[item.localId,item]))
  const retained=snapshot.resources.flatMap(item=>{
   const old=previous.get(item.localId)
   return old&&item.available&&isIndustryPackageConnectorKind(item.kind)&&(choices.resources[item.localId]??'keep')==='keep'?[{item,old}]:[]
  })
  if(!retained.length)return
  const states=await this.instanceStates(db,ownerId,retained.flatMap(({old})=>old.carriedFrom?[old.instanceId,old.carriedFrom]:[old.instanceId]))
  const selected=retained.map(({item,old})=>{
   const holder=states.has(old.instanceId)?old.instanceId:old.carriedFrom,state=holder?states.get(holder):undefined
   const instanceId=state&&state!=='detached'?holder:undefined
   return {item,instanceId,sourceItemId:instanceId??old.instanceId}
  })
  const fixed=await readIndustryConnectorDefinitionSources(db,ownerId,current.scope,selected.map(item=>item.sourceItemId))
  for(const {item,instanceId,sourceItemId} of selected){
   const definition=fixed.get(sourceItemId)
   if(!definition||definition.kind!==item.kind||definition.localId!==item.localId)throw corrupt()
   const {contentId,contentHash,resourceId,version,title,modelDependencies,sourceNoun}=definition
   if(contentId===candidateContentId)delete item.definitionSource
   else item.definitionSource={contentId,contentHash,...resourceId===undefined?{}:{resourceId}}
   item.version=version;item.title=title
   if(modelDependencies)item.modelDependencies=modelDependencies
   else delete item.modelDependencies
   if(sourceNoun!==undefined)item.sourceNoun=sourceNoun
   else delete item.sourceNoun
   if(instanceId)carriedFrom.set(item.localId,instanceId)
  }
 }

 private async assertUpgradeLedger(db:PoolClient,ownerId:string,current:IndustryLoadRecord,successorId:string,market:MarketContentStore){
  const scope=current.scope,tables=await this.present(db,['teloa_industry_data_source_instances','teloa_business_object_snapshots'])
  const definitions=new BusinessDefinitionSourceReader(market,this,{
   activeSourceIds:tables.has('teloa_industry_data_source_instances')?activeSourceIds:async()=>new Set(),
  },new BusinessLocalDefinitionService(this.pool,this.identity))
  const {items}=await this.listRows(db,ownerId,{},scope)
  const after=await definitions.forPackageLayout(db,ownerId,scope,items)
  await assertStandaloneBusinessActionDependencies(await readStandaloneBusinessActions(db,ownerId,scope),after)
  if(!tables.has('teloa_business_object_snapshots'))return
  const before=await definitions.forPackageLayout(db,ownerId,scope,items.map(item=>item.id===successorId?current:item))
  const structure=(bundles:typeof before)=>({scope,definitions:bundles.flatMap(bundle=>bundle.objectTypes.map(({definition})=>({kind:'object-type' as const,definition})))})
  const previous=structure(before),candidate=structure(after)
  if(industryUpdateCanonical(previous)===industryUpdateCanonical(candidate))return
  const impact=await inspectBusinessStructureRecordImpact(db,ownerId,candidate,previous)
  if(impact.blocked)throw new WorkError('teloa/conflict','所选对象定义与已有业务记录不兼容，请调整采用方式。',{reason:'industry-upgrade-data-impact',impact})
 }
}
