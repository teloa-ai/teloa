import {readIndustryUnloadProgress,readIndustryUnloadRequest,readIndustryUnloadCancellation,type IndustryUnloadCancellation,type IndustryUnloadRequest} from '@teloa/contract'
import {readIndustryUpgradePreview,readIndustryUpgradePreviewRequest,type IndustryUpgradePreview} from '@teloa/contract'
import {readIndustryLoadRestoration,restorableInstanceKinds,type IndustryLoadRestoration} from '@teloa/contract'
import {isIndustryPackageVersionSelectionKind,isIndustryPackageDefinitionKind,readIndustryDefinitionSource} from '@teloa/contract'
import {
 readIndustryConnectorAdoption,readIndustryConnectorCandidates,readIndustryConnectorPreview,readIndustryConnectorPreviewRequest,
 type IndustryConnectorCandidates,type IndustryConnectorPreview,
} from '@teloa/contract'
import {WorkError,isRecord,isMarketTeamResourceKind,industryResourceModelDependencies,readIndustryUpdateChoices,readIndustrySkillUpgradeSnapshot,readIndustryApplicationUpgradePreview,readIndustryConfigurationReviewRequest,taskInput} from '@teloa/contract'
import type {IndustryLoadRecord,IndustryLoadPage} from '@teloa/backend'
import type {ResourceManagementAuthorization} from './conversation-resource-management.ts'

type Ports={cancelUnload?:(owner:string,input:unknown)=>Promise<unknown>;previewKnowledgeReset?:(owner:string,input:unknown)=>Promise<unknown>;connectorCandidates?:(owner:string,input:unknown)=>Promise<unknown>;previewConnectorAdoption?:(owner:string,input:unknown)=>Promise<unknown>;create:(owner:string,input:unknown,management?:ResourceManagementAuthorization)=>Promise<unknown>;get:(owner:string,input:unknown)=>Promise<unknown>;list:(owner:string,input:unknown,scope?:string)=>Promise<unknown>;unload:(owner:string,input:unknown)=>Promise<unknown>;previewUpgrade?:(owner:string,input:unknown)=>Promise<unknown>;upgrade:(owner:string,input:unknown,automatic?:undefined,requireComparison?:boolean)=>Promise<unknown>}
export const industryConnectorAdoptionEndpoints=['industry-loads/connector-candidates','industry-loads/connector-adoption-preview'] as const
export const industryUpgradeEndpoints=['industry-loads/upgrade','industry-loads/upgrade-preview'] as const
export const industryLoadEndpoints=['industry-loads/create','industry-loads/get','industry-loads/list','industry-loads/unload','industry-loads/cancel-unload',...industryUpgradeEndpoints,'industry-loads/knowledge-reset-preview',...industryConnectorAdoptionEndpoints] as const
const uuid=(value:unknown):value is string=>typeof value==='string'&&/^[0-9a-f]{8}-[0-9a-f]{4}-[1-8][0-9a-f]{3}-[89ab][0-9a-f]{3}-[0-9a-f]{12}$/i.test(value)
const text=(value:unknown,max:number):value is string=>typeof value==='string'&&!!value.trim()&&value.length<=max
const positive=(value:unknown):value is number=>Number.isSafeInteger(value)&&Number(value)>0&&Number(value)<=2147483647
const stable=(value:unknown):value is string=>typeof value==='string'&&/^[a-zA-Z0-9][a-zA-Z0-9-]{0,119}$/.test(value)
const version=(value:unknown):value is string=>typeof value==='string'&&value.length<=80&&/^\d+\.\d+\.\d+(?:-[0-9A-Za-z.-]+)?(?:\+[0-9A-Za-z.-]+)?$/.test(value)
const hash=(value:unknown):value is string=>typeof value==='string'&&/^[a-f0-9]{64}$/.test(value)
const invalid=()=>new WorkError('teloa/invalid-host-response','行业模板加载回包包含无效身份或资源映射。')
const exact=(value:unknown,keys:string[])=>{if(!isRecord(value)||Object.keys(value).some(key=>!keys.includes(key)))throw invalid();return value}
const stamp=(value:unknown):value is string=>typeof value==='string'&&Number.isFinite(Date.parse(value))&&new Date(value).toISOString()===value
const kinds=['role','knowledge','skill','application','mcp','plugin','data-source','execution-tool','work-template','plan','object-type','business-view','business-action','business-configuration']
const statuses=['active','unloaded','superseded']
const relationTargets:Record<string,string[]>={'role-knowledge':['knowledge'],'role-skill':['skill'],'role-connection':['application','mcp','data-source','execution-tool','plugin'],'role-work':['work-template','plan'],'role-coordination':['role']}

function read(value:unknown,owner:string):IndustryLoadRecord{
 try{
  const row=exact(value,['id','ownerId','contentId','contentHash','templateId','templateVersion','templateTitle','domain','scope','description','targetVersion','space','items','relations','entrypoints','createdAt','mappingHash','status','unloadedAt','upgrade','restoration','pendingUnload','standaloneResourceId'])
  if(!uuid(row.id)||row.ownerId!==owner||!uuid(row.contentId)||!hash(row.contentHash)||!stable(row.templateId)||!version(row.templateVersion)||!text(row.templateTitle,120)||!text(row.domain,80)||!text(row.scope,80)||!text(row.description,2000)||typeof row.createdAt!=='string'||!Number.isFinite(Date.parse(row.createdAt))||new Date(row.createdAt).toISOString()!==row.createdAt)throw invalid()
  // 卸载时刻只在已卸载的加载上出现，且不能早于加载时刻。
  if(!hash(row.mappingHash)||!statuses.some(status=>status===row.status))throw invalid()
  if(row.pendingUnload!==undefined){const progress=readIndustryUnloadProgress(row.pendingUnload);if(row.status!=='active'||progress.startedAt<row.createdAt)throw invalid()}
  if(row.status==='unloaded'){if(!stamp(row.unloadedAt)||(row.unloadedAt as string)<row.createdAt)throw invalid()}else if(row.unloadedAt!==undefined)throw invalid()
  // 升级血缘只出现在继任加载上：被替代的加载身份、它的模板版本、当时固定的选择与差异摘要缺一不可。
  const upgrade=row.upgrade===undefined?undefined:exact(row.upgrade,['loadId','templateVersion','choices','diffDigest','createdAt','skillAdoptions','applicationAdoptions'])
  const restoration=row.restoration===undefined?undefined:readIndustryLoadRestoration(row.restoration)
  if(restoration&&(upgrade||restoration.loadId===row.id))throw Error('Invalid restoration lineage')
  if(upgrade){
   if(!uuid(upgrade.loadId)||upgrade.loadId.toLowerCase()===String(row.id).toLowerCase()||!version(upgrade.templateVersion)||!hash(upgrade.diffDigest)||!stamp(upgrade.createdAt)||(upgrade.createdAt as string)<row.createdAt)throw invalid()
   readIndustryUpdateChoices(upgrade.choices)
  }
  // `space.scope` 与加载的 scope 都是业务范围标签，不再由空间身份拼出。
  const space=exact(row.space,['id','name','version','scope']);if(!uuid(space.id)||!text(space.scope,80)||!text(space.name,80)||!positive(space.version)||!positive(row.targetVersion)||space.version<row.targetVersion)throw invalid()
  if(space.scope!==row.scope)throw invalid()
  if(!Array.isArray(row.items)||!row.items.length||row.items.length>500||!Array.isArray(row.relations)||row.relations.length>2000||!Array.isArray(row.entrypoints)||row.entrypoints.length>500)throw invalid()
  const localIds=new Set<string>(),instances=new Map<string,string>(),carried=new Set<string>()
  for(const value of row.items){
   const item=exact(value,['localId','instanceId','kind','title','version','required','status','carriedFrom','modelDependencies','definitionSource'])
   if(!stable(item.localId)||localIds.has(item.localId)||!uuid(item.instanceId)||instances.has(item.instanceId.toLowerCase())||typeof item.kind!=='string'||!kinds.includes(item.kind)||!text(item.title,120)||!version(item.version)||typeof item.required!=='boolean'||!['pending-adapter','skipped','instantiated','active','detached'].some(status=>status===item.status)||item.required&&item.status==='skipped')throw invalid()
   // 沿用来源只在继任加载上出现，且必须指向本加载之外的实例身份。
   if(item.carriedFrom!==undefined&&(!upgrade&&!restoration||restoration&&!(restorableInstanceKinds as readonly unknown[]).includes(item.kind)||!uuid(item.carriedFrom)||carried.has(item.carriedFrom.toLowerCase())))throw invalid()
   if(item.carriedFrom!==undefined)carried.add(item.carriedFrom.toLowerCase())
   if(item.definitionSource!==undefined){
    const versionSelection=isIndustryPackageVersionSelectionKind(item.kind),source=readIndustryDefinitionSource(item.definitionSource)
    if(!(versionSelection||isIndustryPackageDefinitionKind(item.kind))||item.status==='skipped'||
     !versionSelection&&(item.status!=='pending-adapter'||item.carriedFrom!==undefined||source.resourceId!==undefined)||source.contentId===row.contentId)throw invalid()
   }
   industryResourceModelDependencies(item.kind,item.modelDependencies)
   localIds.add(item.localId);instances.set(item.instanceId.toLowerCase(),item.kind)
  }
  if(row.standaloneResourceId!==undefined&&!row.items.some(value=>isRecord(value)&&value.localId===row.standaloneResourceId&&isMarketTeamResourceKind(value.kind)&&value.status!=='skipped'))throw invalid()
  for(const value of carried)if(instances.has(value))throw invalid()
  if(upgrade?.skillAdoptions!==undefined)readIndustrySkillUpgradeSnapshot(upgrade.skillAdoptions,{previousLoadId:upgrade.loadId as string,contentId:row.contentId as string,items:row.items as IndustryLoadRecord['items']})
  if(upgrade?.applicationAdoptions!==undefined){const preview=readIndustryApplicationUpgradePreview(upgrade.applicationAdoptions);if(preview.loadId!==upgrade.loadId||preview.candidateContentId!==row.contentId)throw invalid()}
  const links=new Set<string>()
  for(const value of row.relations){
   const link=exact(value,['kind','from','to'])
   if(typeof link.kind!=='string'||!uuid(link.from)||!uuid(link.to)||instances.get(link.from.toLowerCase())!=='role'||!relationTargets[link.kind]?.includes(instances.get(link.to.toLowerCase())??''))throw invalid()
   const key=JSON.stringify([link.kind,link.from.toLowerCase(),link.to.toLowerCase()]);if(links.has(key))throw invalid();links.add(key)
  }
  const entries=new Set<string>()
  for(const entry of row.entrypoints){if(!uuid(entry)||entries.has(entry.toLowerCase())||!['skill','work-template'].includes(instances.get(entry.toLowerCase())??''))throw invalid();entries.add(entry.toLowerCase())}
  return row as unknown as IndustryLoadRecord
 }catch{throw invalid()}
}

export type IndustryLoadUpgradeResult={superseded:IndustryLoadRecord;successor:IndustryLoadRecord;historical?:true}
export function createIndustryLoadsHandler(owner:string,get:()=>Promise<Ports>,reconcileNativeWork?:(request:IndustryUnloadRequest,signal:AbortSignal)=>Promise<number>,requireComparison=false){
 return async(method:string,payload:unknown,signal?:AbortSignal,management?:ResourceManagementAuthorization):Promise<IndustryLoadRecord|IndustryLoadPage|IndustryLoadUpgradeResult|IndustryUpgradePreview|IndustryUnloadCancellation|IndustryConnectorCandidates|IndustryConnectorPreview|{digest:string;documents:unknown[]}>=>{
  if(!text(owner,128))throw new WorkError('teloa/forbidden','需要有效的本人身份。')
  const assertScope=(load:IndustryLoadRecord)=>{
   if(management&&load.scope!==management.scope)throw new WorkError('teloa/forbidden','只能维护当前所选业务的方案。')
  }
  if(management&&!['industry-loads/list','industry-loads/get','industry-loads/create'].includes(method))throw new WorkError('teloa/forbidden','业务对话不能调用此方案入口。')
  await management?.assertCurrent()
  if(method==='industry-loads/connector-candidates'){
   const input=taskInput(payload,['loadId']),service=await get()
   if(!uuid(input.loadId))throw new WorkError('teloa/invalid-input','请选择有效的业务包。')
   if(!service.connectorCandidates)throw new WorkError('teloa/dependency-unavailable','连接版本查询尚未接入。')
   const response=await service.connectorCandidates(owner,input)
   try{const result=readIndustryConnectorCandidates(response);if(result.loadId!==input.loadId.toLowerCase())throw invalid();return result}catch{throw invalid()}
  }
  if(method==='industry-loads/connector-adoption-preview'){
   const input=readIndustryConnectorPreviewRequest(payload),service=await get()
   if(!service.previewConnectorAdoption)throw new WorkError('teloa/dependency-unavailable','连接版本预览尚未接入。')
   const response=await service.previewConnectorAdoption(owner,input)
   try{
    const result=readIndustryConnectorPreview(response)
    if(result.loadId!==input.loadId||result.mappingHash!==input.expectedMappingHash||
     result.items.length!==input.changes.length||result.items.some((item,index)=>item.localId!==input.changes[index]?.localId))throw invalid()
    return result
   }catch{throw invalid()}
  }
  if(method==='industry-loads/cancel-unload'){
   const input=readIndustryUnloadRequest(payload),service=await get()
   if(!service.cancelUnload)throw new WorkError('teloa/dependency-unavailable','取消归档服务尚未接入。')
   const response=await service.cancelUnload(owner,input)
   try{const result=readIndustryUnloadCancellation(response);if(result.requestId!==input.requestId||result.loadId!==input.loadId||result.expectedMappingHash!==input.expectedMappingHash)throw invalid();return result}catch{throw invalid()}
  }
  if(method==='industry-loads/knowledge-reset-preview'){
   const input=taskInput(payload,['loadId','expectedMappingHash','candidateContentId','candidateContentHash','choices'])
   if(!uuid(input.loadId)||!hash(input.expectedMappingHash)||(input.candidateContentId===undefined)!==(input.candidateContentHash===undefined)||input.candidateContentId!==undefined&&(!uuid(input.candidateContentId)||!hash(input.candidateContentHash)))throw new WorkError('teloa/invalid-input','知识覆盖预览的包身份或摘要不正确。')
   if(input.choices!==undefined){try{readIndustryUpdateChoices(input.choices)}catch{throw new WorkError('teloa/invalid-input','知识覆盖预览的升级选择不正确。')}}
   const service=await get();if(!service.previewKnowledgeReset)throw new WorkError('teloa/dependency-unavailable','知识覆盖预览服务未接入。')
   const result=exact(await service.previewKnowledgeReset(owner,payload),['digest','documents'])
   if(!hash(result.digest)||!Array.isArray(result.documents)||result.documents.some(item=>!isRecord(item)||!uuid(item.roleId)||!uuid(item.resourceId)||!uuid(item.knowledgeId)||!positive(item.bodyVersion)||!hash(item.contentHash)||!text(item.title,200)))throw invalid()
   return {digest:result.digest,documents:result.documents}
  }
  if(method==='industry-loads/list'){
   const input=taskInput(payload,['includeUnloaded'])
   if(input.includeUnloaded!==undefined&&typeof input.includeUnloaded!=='boolean')throw new WorkError('teloa/invalid-input','是否包含已卸载加载必须是布尔值。')
   const service=await get(),response=management?await service.list(owner,payload,management.scope):await service.list(owner,payload)
   const result=exact(response,['items']);if(!Array.isArray(result.items))throw invalid()
   const items=result.items.map(item=>read(item,owner));if(new Set(items.map(item=>item.id.toLowerCase())).size!==items.length)throw invalid()
   if(input.includeUnloaded!==true&&items.some(item=>item.status!=='active'))throw invalid()
   items.forEach(assertScope);await management?.assertCurrent()
   return {items}
  }
  if(method==='industry-loads/get'){
   const input=taskInput(payload,['loadId']);if(!uuid(input.loadId))throw new WorkError('teloa/invalid-input','加载身份必须是 UUID。')
   const result=read(await (await get()).get(owner,payload),owner);if(result.id.toLowerCase()!==input.loadId.toLowerCase())throw invalid()
   assertScope(result);await management?.assertCurrent();return result
  }
  if(method==='industry-loads/create'){
   const input=taskInput(payload,['requestId','contentId','contentHash','target','knowledgeResetDigest','teamIntent']),target=taskInput(input.target,['kind','spaceId','name','expectedVersion'])
   if(input.knowledgeResetDigest!==undefined&&!hash(input.knowledgeResetDigest))throw new WorkError('teloa/invalid-input','知识覆盖确认摘要不正确。')
   if(input.teamIntent!==undefined&&(management||target.kind!=='existing'||input.teamIntent!=='create'&&input.teamIntent!=='prepare-archived'))throw new WorkError('teloa/invalid-input','团队加载操作不正确。')
   if(!uuid(input.requestId)||!uuid(input.contentId)||!hash(input.contentHash)||!uuid(target.spaceId))throw new WorkError('teloa/invalid-input','加载请求身份或来源摘要无效。')
   if(target.kind==='new'){taskInput(target,['kind','spaceId','name']);if(!text(target.name,80))throw new WorkError('teloa/invalid-input','请填写空间名称。')}
   else if(target.kind==='existing'){taskInput(target,['kind','spaceId','expectedVersion']);if(!positive(target.expectedVersion))throw new WorkError('teloa/invalid-input','目标空间版本无效。')}
   else throw new WorkError('teloa/invalid-input','目标空间类型无效。')
   const service=await get(),response=management?await service.create(owner,payload,management):await service.create(owner,payload)
   const result=read(response,owner)
   if(result.contentId.toLowerCase()!==input.contentId.toLowerCase()||result.contentHash!==input.contentHash||result.space.id.toLowerCase()!==target.spaceId.toLowerCase())throw invalid()
   assertScope(result);await management?.assertCurrent()
   return result
  }
  if(method==='industry-loads/unload'){
   const input=readIndustryUnloadRequest(payload),service=await get()
   const unload=async()=>{
    const result=read(await service.unload(owner,input),owner)
    if(result.id.toLowerCase()!==input.loadId||result.status!=='unloaded'&&result.pendingUnload?.requestId!==input.requestId)throw invalid()
    return result
   }
   const result=await unload()
   if(reconcileNativeWork&&result.pendingUnload?.blockers.some(item=>item.kind==='native-input')&&
    await reconcileNativeWork(input,signal??new AbortController().signal)){
    signal?.throwIfAborted()
    return unload()
   }
   return result
  }
  if(method==='industry-loads/upgrade-preview'){
   const input=readIndustryUpgradePreviewRequest(payload),service=await get()
   if(!service.previewUpgrade)throw new WorkError('teloa/dependency-unavailable','整包升级预览尚未接入。')
   return readIndustryUpgradePreview(await service.previewUpgrade(owner,input),input)
  }
  if(method==='industry-loads/upgrade'){
   const input=taskInput(payload,['requestId','loadId','candidateContentId','expectedMappingHash','choices','comparisonDigest','knowledgeResetDigest','skillAdoptionDigest','applicationAdoptionDigest','employeeTemplateDigest','configurationReview','connectorAdoption'])
   if(input.comparisonDigest!==undefined&&!hash(input.comparisonDigest))throw new WorkError('teloa/invalid-input','整包升级预览摘要不正确。')
   if(input.knowledgeResetDigest!==undefined&&!hash(input.knowledgeResetDigest))throw new WorkError('teloa/invalid-input','知识覆盖确认摘要不正确。')
   if(input.skillAdoptionDigest!==undefined&&!hash(input.skillAdoptionDigest))throw new WorkError('teloa/invalid-input','技能采用确认摘要不正确。')
   if(input.applicationAdoptionDigest!==undefined&&!hash(input.applicationAdoptionDigest))throw new WorkError('teloa/invalid-input','应用采用确认摘要不正确。')
   if(input.employeeTemplateDigest!==undefined&&!hash(input.employeeTemplateDigest))throw new WorkError('teloa/invalid-input','员工模板确认摘要不正确。')
   if(!uuid(input.requestId)||!uuid(input.loadId)||!uuid(input.candidateContentId)||!hash(input.expectedMappingHash))throw new WorkError('teloa/invalid-input','升级请求身份、候选内容或映射指纹无效。')
   try{readIndustryUpdateChoices(input.choices)}catch{throw new WorkError('teloa/invalid-input','升级处理方式格式不正确。')}
   if(input.configurationReview!==undefined)readIndustryConfigurationReviewRequest(input.configurationReview)
   const connector=input.connectorAdoption===undefined?undefined:readIndustryConnectorAdoption(input.connectorAdoption)
   const service=await get()
   const result=exact(requireComparison?await service.upgrade(owner,payload,undefined,true):await service.upgrade(owner,payload),['superseded','successor','historical'])
   const superseded=read(result.superseded,owner),successor=read(result.successor,owner)
   // 原请求回执仍指向当次建立的加载，即使它已经再次升级或归档。
   if(superseded.id.toLowerCase()!==input.loadId.toLowerCase()||superseded.status!=='superseded')throw invalid()
   if(Object.hasOwn(result,'historical')&&(result.historical!==true||successor.status==='active'))throw invalid()
   if(!connector&&successor.status!=='active'&&result.historical!==true||successor.contentId.toLowerCase()!==input.candidateContentId.toLowerCase())throw invalid()
   if(connector&&(successor.contentId!==superseded.contentId||successor.contentHash!==superseded.contentHash||
    successor.templateVersion!==superseded.templateVersion||successor.upgrade?.diffDigest!==connector.previewHash))throw invalid()
   if(successor.upgrade?.loadId.toLowerCase()!==superseded.id.toLowerCase()||successor.upgrade.templateVersion!==superseded.templateVersion||successor.space.id.toLowerCase()!==superseded.space.id.toLowerCase())throw invalid()
   return {superseded,successor,...result.historical===true?{historical:true}:{}}
  }
  throw new WorkError('teloa/invalid-input','不支持的行业加载操作。')
 }
}
