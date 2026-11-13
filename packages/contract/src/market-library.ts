import {isRecord,resourceId} from './resources.ts'
import {WorkError} from './work-error.ts'
import {readMarketResourceIdentity,type MarketResourceIdentity} from './market-resource-identity.ts'
import {businessConfigurationLimits} from './business-configuration.ts'
import {readIndustryDataSourceDefinition} from './industry-definitions.ts'
import {businessSourceMappingLimits} from './business-source-mapping.ts'
import {isBusinessScopeKey} from './business-scopes.ts'
import {readMarketTaxonomy,type MarketTaxonomy} from './market-taxonomy.ts'

export const marketLibraryEndpoints=['market-library/inspect','market-library/install','market-library/list','market-library/receipt','market-library/prepare-knowledge','market-library/preview-employees','market-library/adopt-employees','market-library/preview-team-resources','market-library/adopt-team-resources'] as const
/** 导入格式的适配器种类；不是最终市场的模块导航分类。 */
export const marketLibraryKinds=['role','knowledge','skill','application','mcp','plugin','data-source','execution-tool','work-template','plan','object-type','business-view','business-action','business-configuration'] as const
export type MarketLibraryKind=typeof marketLibraryKinds[number]
export type MarketLibrarySource={contentId:string;contentHash:string;resourceId:string}
export type MarketLibraryEntry={id:string;resourceKey:string;identity?:MarketResourceIdentity;kind:MarketLibraryKind;version:string;artifactHash:string;title:string;taxonomy?:MarketTaxonomy;source:MarketLibrarySource;installedAt:string}
export type MarketLibraryItem={localId:string;resourceKey:string;identity?:MarketResourceIdentity;kind:MarketLibraryKind;version:string;artifactHash:string;title:string;taxonomy?:MarketTaxonomy;installed:MarketLibraryEntry|null}
export type MarketLibraryInspection={contentId:string;contentHash:string;items:MarketLibraryItem[]}
export type MarketLibraryInstallTarget={contentId:string;contentHash:string;resourceIds:string[]}
export type MarketLibraryInstall=MarketLibraryInstallTarget&{requestId:string}
export type MarketLibraryBatchInstall={requestId:string;targets:MarketLibraryInstallTarget[]}
export type MarketLibraryInstallRequest=MarketLibraryInstall|MarketLibraryBatchInstall
export const marketLibraryInstallLimits={targets:50,resources:500} as const
export type MarketDefinitionPreparation={requestId:string;scope:string;expectedVersion:number;entryIds:string[]}
export type MarketLibraryTeamSelection={requestId:string;scope:string;entryIds:string[]}
export type MarketTeamResourceSelection=Omit<MarketLibraryTeamSelection,'requestId'>
export const marketEmployeeTemplateFields=['name','avatarKey','duty','dataScope','executionScope','responsibility','runtimeConfig'] as const
export type MarketEmployeeTemplateField=typeof marketEmployeeTemplateFields[number]
export type MarketEmployeeTemplateChoice={entryId:string;choice:'keep-local'|'use-template'}
export type MarketEmployeeTemplateChange={
 roleId:string;name:string;dependenciesChanged:boolean;mayPause:boolean;
 fields:{field:MarketEmployeeTemplateField;current:string;candidate:string;change:'update'|'keep-local'|'conflict'}[];
 knowledgeDocuments?:{title:string}[];
}
export type MarketTeamResourceConfirmation=MarketLibraryTeamSelection&{previewHash?:string;employeeChoices?:MarketEmployeeTemplateChoice[]}
export type MarketKnowledgePreparation=MarketLibraryTeamSelection
export type MarketKnowledgePreparationReceipt={requestId:string;scope:string;items:{entryId:string;resourceId:string}[]}
export const marketTeamResourceKinds=['skill','data-source','work-template','plan','business-action','mcp','execution-tool','plugin'] as const
export const isMarketTeamResourceKind=(kind:unknown):kind is typeof marketTeamResourceKinds[number]=>marketTeamResourceKinds.some(value=>value===kind)
export type MarketTeamAdoptionReceipt={requestId:string;scope:string;items:{entryId:string;loadId:string;itemInstanceId:string}[]}
type MarketDataSourceEndpoint={sourceId:string;scopes:string[]}
export type MarketDataSourceChange={
 previous:MarketDataSourceEndpoint;candidate:MarketDataSourceEndpoint;
 synchronizations:{id:string;title:string}[];
}
export type MarketTeamResourcePreview={
 scope:string;previewHash:string;items:{
  entryId:string;title:string;version:string;currentVersion?:string;
  dependencies:{kind:MarketLibraryKind;title:string;version:string}[];
  plansToPause:number;connectionsToPrepare:number;
  dataSourceChange?:MarketDataSourceChange;
  employeeChange?:MarketEmployeeTemplateChange;
 }[]
}
export const marketKnowledgeSourcePrefix='market_knowledge_'
export const isMarketKnowledgeSourceId=(id:string)=>id.startsWith(marketKnowledgeSourcePrefix)&&resourceId(id.slice(marketKnowledgeSourcePrefix.length))
type MarketLibraryInstalledTarget={contentId:string;contentHash:string;resources:{localId:string;entry:MarketLibraryEntry}[]}
export type MarketLibraryReceipt=MarketLibraryInstalledTarget&{requestId:string;createdAt:string}
export type MarketLibraryBatchReceipt={requestId:string;targets:MarketLibraryInstalledTarget[];createdAt:string}
export type MarketLibraryInstallReceipt=MarketLibraryReceipt|MarketLibraryBatchReceipt
export type MarketConfigurationAdoption={
 draftId:string;scope:string;title:string;source:MarketLibrarySource;version:string;configuration:boolean
 modules:{kind:'object-type'|'business-view';id:string;version:string}[]
}
const adoptedModuleKinds=['role','application','knowledge','object-type','business-view',...marketTeamResourceKinds] as const
export type MarketModuleAdoption={
 itemInstanceId:string;scope:string;teamTitle:string;title:string;sourceTitle:string;source:MarketLibrarySource;loadId?:string;
 kind:typeof adoptedModuleKinds[number];identity:MarketResourceIdentity;version:string;artifactHash:string;taxonomy?:MarketTaxonomy;withdrawn?:true
}
export type MarketLibraryPage={items:MarketLibraryEntry[];nextCursor:string|null;total:number;configurationAdoptions?:MarketConfigurationAdoption[];moduleAdoptions?:MarketModuleAdoption[]}
const uuid=(value:unknown):value is string=>typeof value==='string'&&/^[0-9a-f]{8}-[0-9a-f]{4}-[1-8][0-9a-f]{3}-[89ab][0-9a-f]{3}-[0-9a-f]{12}$/i.test(value)
const hex=(value:unknown):value is string=>typeof value==='string'&&/^[0-9a-f]{64}$/.test(value)
const id=(value:unknown):value is string=>typeof value==='string'&&/^[a-zA-Z0-9][a-zA-Z0-9-]{0,119}$/.test(value)
const version=(value:unknown):value is string=>typeof value==='string'&&value.length<=80&&/^\d+\.\d+\.\d+(?:-[0-9A-Za-z.-]+)?(?:\+[0-9A-Za-z.-]+)?$/.test(value)
const timestamp=(value:unknown):value is string=>typeof value==='string'&&Number.isFinite(Date.parse(value))&&new Date(value).toISOString()===value
const bad=()=>new WorkError('teloa/invalid-input','个人资源库请求或响应格式不正确。')
const object=(value:unknown,keys:readonly string[])=>{if(!isRecord(value)||Object.keys(value).some(key=>!keys.includes(key)))throw bad();return value}
export function readMarketLibraryTarget(input:unknown):{contentId:string;contentHash:string}{
 const row=object(input,['contentId','contentHash']);if(!uuid(row.contentId)||!hex(row.contentHash))throw bad()
 return {contentId:row.contentId.toLowerCase(),contentHash:row.contentHash}
}
export function readMarketLibraryInstall(input:unknown):MarketLibraryInstall{
 const {requestId,...value}=object(input,['requestId','contentId','contentHash','resourceIds'])
 if(!uuid(requestId))throw bad()
 return {requestId:requestId.toLowerCase(),...readMarketLibraryInstallTarget(value)}
}
function readMarketLibraryInstallTarget(input:unknown):MarketLibraryInstallTarget{
 const {resourceIds,...source}=object(input,['contentId','contentHash','resourceIds'])
 const target=readMarketLibraryTarget(source)
 if(!Array.isArray(resourceIds)||!resourceIds.length||resourceIds.length>marketLibraryInstallLimits.resources||!resourceIds.every(id)||new Set(resourceIds).size!==resourceIds.length)throw bad()
 return {...target,resourceIds:[...resourceIds].sort()}
}
export function readMarketLibraryInstallRequest(input:unknown):MarketLibraryInstallRequest{
 if(!isRecord(input)||!Object.hasOwn(input,'targets'))return readMarketLibraryInstall(input)
 const {requestId,targets}=object(input,['requestId','targets'])
 if(!uuid(requestId)||!Array.isArray(targets)||!targets.length||targets.length>marketLibraryInstallLimits.targets)throw bad()
 const normalized=targets.map(readMarketLibraryInstallTarget).sort((a,b)=>a.contentId.localeCompare(b.contentId))
 if(new Set(normalized.map(target=>target.contentId)).size!==normalized.length||
  normalized.reduce((total,target)=>total+target.resourceIds.length,0)>marketLibraryInstallLimits.resources)throw bad()
 return {requestId:requestId.toLowerCase(),targets:normalized}
}
export function readMarketDefinitionPreparation(input:unknown):MarketDefinitionPreparation{
 const row=object(input,['requestId','scope','expectedVersion','entryIds'])
 if(!uuid(row.requestId)||!isBusinessScopeKey(row.scope)||row.scope==='general'||!Number.isSafeInteger(row.expectedVersion)||Number(row.expectedVersion)<1||
  !Array.isArray(row.entryIds)||!row.entryIds.length||row.entryIds.length>businessConfigurationLimits.definitions||!row.entryIds.every(uuid))throw bad()
 const entryIds=row.entryIds.map(id=>id.toLowerCase()).sort()
 if(new Set(entryIds).size!==entryIds.length)throw bad()
 return {requestId:row.requestId.toLowerCase(),scope:row.scope,expectedVersion:Number(row.expectedVersion),entryIds}
}
export function readMarketTeamResourceSelection(input:unknown):MarketTeamResourceSelection{
 const row=object(input,['scope','entryIds'])
 if(!isBusinessScopeKey(row.scope)||row.scope==='general'||!Array.isArray(row.entryIds)||
  !row.entryIds.length||row.entryIds.length>100||!row.entryIds.every(uuid))throw bad()
 const entryIds=row.entryIds.map(id=>id.toLowerCase()).sort()
 if(new Set(entryIds).size!==entryIds.length)throw bad()
 return {scope:row.scope,entryIds}
}
export function readMarketLibraryTeamSelection(input:unknown):MarketLibraryTeamSelection{
 const row=object(input,['requestId','scope','entryIds'])
 if(!uuid(row.requestId))throw bad()
 return {requestId:row.requestId.toLowerCase(),...readMarketTeamResourceSelection({scope:row.scope,entryIds:row.entryIds})}
}
export function readMarketTeamResourceConfirmation(input:unknown):MarketTeamResourceConfirmation{
 const {previewHash,employeeChoices:rawChoices,...selection}=object(input,['requestId','scope','entryIds','previewHash','employeeChoices'])
 if(previewHash!==undefined&&!hex(previewHash))throw bad()
 const checked=readMarketLibraryTeamSelection(selection)
 const employeeChoices=rawChoices===undefined?undefined:readMarketEmployeeTemplateChoices(rawChoices,checked.entryIds)
 if(employeeChoices&&!previewHash)throw bad()
 return {...checked,...(previewHash?{previewHash}:{}),...(employeeChoices?{employeeChoices}:{})}
}
export function readMarketEmployeeTemplateChoices(input:unknown,entryIds:readonly string[]):MarketEmployeeTemplateChoice[]{
 if(!Array.isArray(input)||!input.length||input.length>entryIds.length)throw bad()
 const choices=input.map<MarketEmployeeTemplateChoice>(value=>{
  const {entryId,choice}=object(value,['entryId','choice'])
  if(!uuid(entryId)||!entryIds.includes(entryId.toLowerCase())||choice!=='keep-local'&&choice!=='use-template')throw bad()
  return {entryId:entryId.toLowerCase(),choice}
 }).sort((a,b)=>a.entryId.localeCompare(b.entryId))
 if(new Set(choices.map(item=>item.entryId)).size!==choices.length)throw bad()
 return choices
}
export function readMarketEmployeeTemplateChange(input:unknown):MarketEmployeeTemplateChange{
 const {roleId,name,dependenciesChanged,mayPause,fields,knowledgeDocuments}=object(input,['roleId','name','dependenciesChanged','mayPause','fields','knowledgeDocuments'])
 if(!uuid(roleId)||typeof name!=='string'||!name.trim()||name.length>80||typeof dependenciesChanged!=='boolean'||typeof mayPause!=='boolean'||
  !Array.isArray(fields)||fields.length>marketEmployeeTemplateFields.length)throw bad()
 const changes=fields.map<MarketEmployeeTemplateChange['fields'][number]>(value=>{
  const {field,current,candidate,change}=object(value,['field','current','candidate','change'])
  if(!marketEmployeeTemplateFields.includes(field as MarketEmployeeTemplateField)||typeof current!=='string'||current.length>8000||
   typeof candidate!=='string'||candidate.length>8000||change!=='update'&&change!=='keep-local'&&change!=='conflict')throw bad()
  return {field:field as MarketEmployeeTemplateField,current,candidate,change}
 })
 if(new Set(changes.map(item=>item.field)).size!==changes.length)throw bad()
 if(knowledgeDocuments!==undefined&&(!Array.isArray(knowledgeDocuments)||knowledgeDocuments.length>500))throw bad()
 const documents=(knowledgeDocuments as unknown[]|undefined)?.map(value=>{
  const {title}=object(value,['title'])
  if(typeof title!=='string'||!title.trim()||title.length>200)throw bad()
  return {title}
 })
 return {roleId:roleId.toLowerCase(),name,dependenciesChanged,mayPause,fields:changes,...(documents?{knowledgeDocuments:documents}:{})}
}
export function readMarketTeamResourcePreview(input:unknown):MarketTeamResourcePreview{
 const row=object(input,['scope','previewHash','items'])
 if(!hex(row.previewHash)||!Array.isArray(row.items)||row.items.length>100)throw bad()
 const title=(v:unknown):v is string=>typeof v==='string'&&!!v.trim()&&v.length<=120
 const count=(v:unknown):v is number=>typeof v==='number'&&Number.isSafeInteger(v)&&v>=0
 const items=row.items.map(value=>{
  const i=object(value,['entryId','title','version','currentVersion','dependencies','plansToPause','connectionsToPrepare','dataSourceChange','employeeChange'])
  if(!uuid(i.entryId)||!title(i.title)||!version(i.version)||i.currentVersion!==undefined&&!version(i.currentVersion)||
   !Array.isArray(i.dependencies)||i.dependencies.length>500||!count(i.plansToPause)||!count(i.connectionsToPrepare))throw bad()
  const dependencies=i.dependencies.map(value=>{
   const d=object(value,['kind','title','version'])
   if(!marketLibraryKinds.includes(d.kind as MarketLibraryKind)||!title(d.title)||!version(d.version))throw bad()
   return {kind:d.kind as MarketLibraryKind,title:d.title,version:d.version}
  })
  const dataSourceChange=i.dataSourceChange===undefined?undefined:readMarketDataSourceChange(i.dataSourceChange)
  const employeeChange=i.employeeChange===undefined?undefined:readMarketEmployeeTemplateChange(i.employeeChange)
  if(dataSourceChange&&(!i.currentVersion||i.currentVersion===i.version||!i.connectionsToPrepare||
    !dataSourceChange.previous.scopes.includes(String(row.scope))||!dataSourceChange.candidate.scopes.includes(String(row.scope))))throw bad()
  if(employeeChange&&(!i.currentVersion||i.currentVersion===i.version||dataSourceChange))throw bad()
  return {entryId:i.entryId.toLowerCase(),title:i.title,version:i.version,...(i.currentVersion?{currentVersion:i.currentVersion}:{}),dependencies,
   plansToPause:i.plansToPause,connectionsToPrepare:i.connectionsToPrepare,...dataSourceChange?{dataSourceChange}:{},...employeeChange?{employeeChange}:{}}
 }).sort((a,b)=>a.entryId.localeCompare(b.entryId))
 const {scope}=readMarketTeamResourceSelection({scope:row.scope,entryIds:items.map(i=>i.entryId)})
 return {scope,previewHash:row.previewHash,items}
}
function readMarketDataSourceChange(input:unknown):MarketDataSourceChange{
 const row=object(input,['previous','candidate','synchronizations'])
 const endpoint=(value:unknown)=>{
  const {sourceId,scopes}=object(value,['sourceId','scopes'])
  const checked=readIndustryDataSourceDefinition({format:'teloa.data-source/v1',sourceId,scopes})
  return {sourceId:checked.sourceId,scopes:checked.scopes}
 }
 if(!Array.isArray(row.synchronizations)||row.synchronizations.length>businessSourceMappingLimits.mappingsPerScope)throw bad()
 const synchronizations=row.synchronizations.map(value=>{
  const row=object(value,['id','title'])
  if(!id(row.id)||typeof row.title!=='string'||!row.title.trim()||row.title.length>120)throw bad()
  return {id:row.id,title:row.title}
 })
 if(new Set(synchronizations.map(row=>row.id)).size!==synchronizations.length)throw bad()
 return {previous:endpoint(row.previous),candidate:endpoint(row.candidate),synchronizations}
}
export const readMarketKnowledgePreparation=readMarketLibraryTeamSelection
export function readMarketTeamAdoptionReceipt(input:unknown):MarketTeamAdoptionReceipt{
 const row=object(input,['requestId','scope','items'])
 if(!Array.isArray(row.items)||row.items.length>100)throw bad()
 const items=row.items.map(value=>{
  const item=object(value,['entryId','loadId','itemInstanceId'])
  if(!uuid(item.entryId)||!uuid(item.loadId)||!uuid(item.itemInstanceId))throw bad()
  return {entryId:item.entryId.toLowerCase(),loadId:item.loadId.toLowerCase(),itemInstanceId:item.itemInstanceId.toLowerCase()}
 }).sort((a,b)=>a.entryId.localeCompare(b.entryId))
 const {requestId,scope}=readMarketLibraryTeamSelection({requestId:row.requestId,scope:row.scope,entryIds:items.map(item=>item.entryId)})
 if(new Set(items.map(item=>item.itemInstanceId)).size!==items.length)throw bad()
 return {requestId,scope,items}
}
export function readMarketKnowledgePreparationReceipt(input:unknown):MarketKnowledgePreparationReceipt{
 const row=object(input,['requestId','scope','items'])
 if(!uuid(row.requestId)||!isBusinessScopeKey(row.scope)||row.scope==='general'||!Array.isArray(row.items)||!row.items.length||row.items.length>100)throw bad()
 const items=row.items.map(value=>{
  const item=object(value,['entryId','resourceId'])
  if(!uuid(item.entryId)||!uuid(item.resourceId))throw bad()
  return {entryId:item.entryId.toLowerCase(),resourceId:item.resourceId.toLowerCase()}
 }).sort((a,b)=>a.entryId.localeCompare(b.entryId))
 if(new Set(items.map(item=>item.entryId)).size!==items.length||new Set(items.map(item=>item.resourceId)).size!==items.length)throw bad()
 return {requestId:row.requestId.toLowerCase(),scope:row.scope,items}
}
export function readMarketLibraryList(input:unknown):{kind?:MarketLibraryKind;query:string;cursor?:string;limit:number}{
 const row=object(input,['kind','query','cursor','limit']),query=row.query===undefined?'':row.query,limit=row.limit===undefined?50:row.limit
 if(row.kind!==undefined&&!marketLibraryKinds.includes(row.kind as MarketLibraryKind)||typeof query!=='string'||query.length>200||row.cursor!==undefined&&!uuid(row.cursor)||!Number.isSafeInteger(limit)||Number(limit)<1||Number(limit)>100)throw bad()
 return {...(row.kind===undefined?{}:{kind:row.kind as MarketLibraryKind}),query:query.trim(),...(row.cursor===undefined?{}:{cursor:(row.cursor as string).toLowerCase()}),limit:Number(limit)}
}
export function readMarketLibraryReceiptRequest(input:unknown):{requestId:string}{
 const row=object(input,['requestId']);if(!uuid(row.requestId))throw bad();return {requestId:row.requestId.toLowerCase()}
}
function fields(row:Record<string,unknown>){
 if(!hex(row.resourceKey)||!marketLibraryKinds.includes(row.kind as MarketLibraryKind)||!version(row.version)||!hex(row.artifactHash)||typeof row.title!=='string'||!row.title.trim()||row.title.length>120)throw bad()
 return {resourceKey:row.resourceKey,kind:row.kind as MarketLibraryKind,version:row.version,artifactHash:row.artifactHash,title:row.title,...(row.identity===undefined?{}:{identity:readMarketResourceIdentity(row.identity)}),...(row.taxonomy===undefined?{}:{taxonomy:readMarketTaxonomy(row.taxonomy)})}
}
export function readMarketLibraryEntry(input:unknown):MarketLibraryEntry{
 const row=object(input,['id','resourceKey','identity','kind','version','artifactHash','title','taxonomy','source','installedAt']),source=object(row.source,['contentId','contentHash','resourceId'])
 if(!uuid(row.id)||!id(source.resourceId)||!timestamp(row.installedAt))throw bad()
 return {id:row.id.toLowerCase(),...fields(row),source:{...readMarketLibraryTarget({contentId:source.contentId,contentHash:source.contentHash}),resourceId:source.resourceId},installedAt:row.installedAt}
}
export function readMarketLibraryInspection(input:unknown):MarketLibraryInspection{
 const row=object(input,['contentId','contentHash','items']),target=readMarketLibraryTarget({contentId:row.contentId,contentHash:row.contentHash})
 if(!Array.isArray(row.items)||row.items.length>500)throw bad()
 const items=row.items.map(value=>{
  const item=object(value,['localId','resourceKey','identity','kind','version','artifactHash','title','taxonomy','installed']),fixed=fields(item)
  if(!id(item.localId))throw bad()
  const installed=item.installed===null?null:readMarketLibraryEntry(item.installed)
  if(installed&&(installed.resourceKey!==fixed.resourceKey||installed.kind!==fixed.kind||installed.version!==fixed.version||installed.artifactHash!==fixed.artifactHash||JSON.stringify(installed.identity)!==JSON.stringify(fixed.identity)))throw bad()
  return {localId:item.localId,...fixed,installed}
 })
 if(new Set(items.map(item=>item.localId)).size!==items.length)throw bad()
 return {...target,items}
}
export function readMarketLibraryReceipt(input:unknown):MarketLibraryReceipt{
 const {requestId,createdAt,...target}=object(input,['requestId','contentId','contentHash','resources','createdAt'])
 if(!uuid(requestId)||!timestamp(createdAt))throw bad()
 return {requestId:requestId.toLowerCase(),...readMarketLibraryInstalledTarget(target),createdAt}
}
function readMarketLibraryInstalledTarget(input:unknown):MarketLibraryInstalledTarget{
 const {resources:values,...target}=object(input,['contentId','contentHash','resources'])
 if(!Array.isArray(values)||!values.length||values.length>marketLibraryInstallLimits.resources)throw bad()
 const resources=values.map(input=>{const item=object(input,['localId','entry']);if(!id(item.localId))throw bad();return {localId:item.localId,entry:readMarketLibraryEntry(item.entry)}})
 if(new Set(resources.map(item=>item.localId)).size!==resources.length)throw bad()
 return {...readMarketLibraryTarget(target),resources}
}
export function readMarketLibraryInstallReceipt(input:unknown):MarketLibraryInstallReceipt{
 if(!isRecord(input)||!Object.hasOwn(input,'targets'))return readMarketLibraryReceipt(input)
 const {requestId,createdAt,targets}=object(input,['requestId','createdAt','targets'])
 if(!uuid(requestId)||!timestamp(createdAt)||!Array.isArray(targets)||!targets.length||targets.length>marketLibraryInstallLimits.targets)throw bad()
 const installed=targets.map(readMarketLibraryInstalledTarget)
 if(new Set(installed.map(target=>target.contentId)).size!==installed.length||
  installed.reduce((total,target)=>total+target.resources.length,0)>marketLibraryInstallLimits.resources)throw bad()
 return {requestId:requestId.toLowerCase(),targets:installed,createdAt}
}
export function readMarketLibraryPage(input:unknown):MarketLibraryPage{
 const row=object(input,['items','nextCursor','total','configurationAdoptions','moduleAdoptions']);if(!Array.isArray(row.items)||row.items.length>100||row.nextCursor!==null&&!uuid(row.nextCursor)||!Number.isSafeInteger(row.total)||Number(row.total)<row.items.length)throw bad()
 const items=row.items.map(readMarketLibraryEntry)
 if(new Set(items.map(item=>item.resourceKey)).size!==items.length)throw bad()
 return {
  items,nextCursor:row.nextCursor as string|null,total:Number(row.total),
  ...(row.configurationAdoptions===undefined?{}:{configurationAdoptions:readMarketConfigurationAdoptions(row.configurationAdoptions)}),
  ...(row.moduleAdoptions===undefined?{}:{moduleAdoptions:readMarketModuleAdoptions(row.moduleAdoptions)}),
 }
}
export function readMarketModuleAdoptions(input:unknown):MarketModuleAdoption[]{
 if(!Array.isArray(input))throw bad()
 const label=(value:unknown):value is string=>typeof value==='string'&&!!value.trim()&&value.length<=120
 const adoptions=input.map<MarketModuleAdoption>(value=>{
  const row=object(value,['itemInstanceId','scope','teamTitle','title','sourceTitle','source','kind','identity','version','artifactHash','taxonomy','withdrawn','loadId'])
  const source=object(row.source,['contentId','contentHash','resourceId'])
  if(!uuid(row.itemInstanceId)||!isBusinessScopeKey(row.scope)||row.scope==='general'||!label(row.teamTitle)||!label(row.title)||!label(row.sourceTitle)||
   !id(source.resourceId)||!version(row.version)||!hex(row.artifactHash)||!(adoptedModuleKinds as readonly unknown[]).includes(row.kind)||
   row.withdrawn!==undefined&&(row.kind!=='knowledge'||row.withdrawn!==true)||
   (row.kind==='business-action'?row.loadId!==undefined&&!uuid(row.loadId):row.kind==='role'||isMarketTeamResourceKind(row.kind)?!uuid(row.loadId):row.loadId!==undefined))throw bad()
  return {
   itemInstanceId:row.itemInstanceId.toLowerCase(),scope:row.scope,teamTitle:row.teamTitle,title:row.title,sourceTitle:row.sourceTitle,
   source:{...readMarketLibraryTarget({contentId:source.contentId,contentHash:source.contentHash}),resourceId:source.resourceId},
   kind:row.kind as MarketModuleAdoption['kind'],identity:readMarketResourceIdentity(row.identity),version:row.version,artifactHash:row.artifactHash,
   ...(uuid(row.loadId)?{loadId:row.loadId.toLowerCase()}:{}),
   ...(row.taxonomy===undefined?{}:{taxonomy:readMarketTaxonomy(row.taxonomy)}),
   ...(row.withdrawn===true?{withdrawn:true}:{}),
  }
 })
 if(new Set(adoptions.map(item=>item.itemInstanceId)).size!==adoptions.length)throw bad()
 return adoptions
}
export function readMarketConfigurationAdoptions(input:unknown):MarketConfigurationAdoption[]{
 if(!Array.isArray(input))throw bad()
 const adoptions=input.map<MarketConfigurationAdoption>(value=>{
  const row=object(value,['draftId','scope','title','source','version','configuration','modules'])
  const source=object(row.source,['contentId','contentHash','resourceId'])
  if(!uuid(row.draftId)||!isBusinessScopeKey(row.scope)||row.scope==='general'||typeof row.title!=='string'||!row.title.trim()||row.title.length>120||!id(source.resourceId)||!version(row.version)||typeof row.configuration!=='boolean'||!Array.isArray(row.modules)||row.modules.length>businessConfigurationLimits.definitions)throw bad()
  const modules=row.modules.map<MarketConfigurationAdoption['modules'][number]>(value=>{
   const module=object(value,['kind','id','version'])
   if(module.kind!=='object-type'&&module.kind!=='business-view'||!id(module.id)||!version(module.version))throw bad()
   return {kind:module.kind,id:module.id,version:module.version}
  })
  if(!row.configuration&&!modules.length||new Set(modules.map(module=>module.kind+':'+module.id)).size!==modules.length)throw bad()
  return {draftId:row.draftId.toLowerCase(),scope:row.scope,title:row.title,source:{...readMarketLibraryTarget({contentId:source.contentId,contentHash:source.contentHash}),resourceId:source.resourceId},version:row.version,configuration:row.configuration,modules}
 })
 if(new Set(adoptions.map(({draftId,source})=>JSON.stringify([draftId,source.contentId,source.contentHash,source.resourceId]))).size!==adoptions.length)throw bad()
 return adoptions
}
