import {sha256Digest} from '@teloa/contract'
import {isResourceAdoptionInput,type ResourceAdoptionInput} from '@teloa/contract'
import {isKnowledgeCopyOrigin,isKnowledgeCopyPreview,isKnowledgeCopyResult,type KnowledgeCopyRef,type KnowledgeCopyInput,type KnowledgeCopyOrigin,type KnowledgeCopyPreview,type KnowledgeCopyResult} from '@teloa/contract'
import {isLocalKnowledgeCopyOrigin,isLocalKnowledgeCopyPreview,isLocalKnowledgeCopyResult,type LocalKnowledgeCopyRef,type LocalKnowledgeCopyInput,type LocalKnowledgeCopyOrigin,type LocalKnowledgeCopyPreview,type LocalKnowledgeCopyResult} from '@teloa/contract'
import {isMarketKnowledgeSourceId,isResourceUsagePage,type ResourceUsagePage} from '@teloa/contract'
import { isKnowledgeResourceRevision,isKnowledgeTree,isKnowledgeTreeMutation,isKnowledgeVersion,isKnowledgeVersionSummary,isResourceDirectory,isResourceDraft,isWorkResource,isSourceReference,isResourceHistoryPage,type KnowledgeResourceRestoreInput,type KnowledgeResourceReviseInput,type KnowledgeResourceRevision,type KnowledgeTree,type KnowledgeTreeMutation,type KnowledgeVersion,type KnowledgeVersionSummary,type ResourceHistoryPage,type ResourceSpec,type ResourceDirectory,type ResourceDraft,type WorkResource,type SourceReference } from '@teloa/contract'
import { isResourceRecoveryPage,type ResourceRecoveryPage } from '@teloa/contract'
import {createLocalMaterialRegistration,readLocalMaterialInput,isLocalMaterialReference,isIndustryMaterialSourceId,isLocalMaterialSourceId,isAdoptedMaterialSourceId,type LocalMaterialRegistrationInput,type LocalMaterialRegistration} from './local-material-registration.ts'
import {isPasteKnowledge,verifyKnowledgeVersionContent,type KnowledgeReviseInput,type KnowledgeRestoreInput,type PasteKnowledge} from '@teloa/contract'
import {createResourceAdoptionRecovery,type ResourceAdoptionRecovery} from './resource-adoption-recovery.ts'
import type {WorkbenchNavigationStorage} from './workbench-navigation-state.js'
import {createEmployeeKnowledgeApi,type EmployeeKnowledgeApi} from './employee-knowledge-api.ts'
export type ResourceApi={
  employeeKnowledge?:EmployeeKnowledgeApi;
  knowledgeEditStorage?:WorkbenchNavigationStorage|undefined;
  previewKnowledgeCopy?:(input:KnowledgeCopyRef)=>Promise<KnowledgeCopyPreview>;
  createKnowledgeCopy?:(input:KnowledgeCopyInput)=>Promise<KnowledgeCopyResult>;
  knowledgeCopyOrigin?:(knowledgeId:string)=>Promise<KnowledgeCopyOrigin|null>;
  previewLocalKnowledgeCopy?:(input:LocalKnowledgeCopyRef)=>Promise<LocalKnowledgeCopyPreview>;
  createLocalKnowledgeCopy?:(input:LocalKnowledgeCopyInput)=>Promise<LocalKnowledgeCopyResult>;
  localKnowledgeCopyOrigin?:(knowledgeId:string)=>Promise<LocalKnowledgeCopyOrigin|null>;
  registerLocalMaterial?:(input:LocalMaterialRegistrationInput)=>Promise<SourceReference>;
  localMaterialRequests?:LocalMaterialRegistration;
  readContent?:(resource:WorkResource,signal:AbortSignal)=>Promise<{resource:WorkResource;text:string}>;
  directory():Promise<ResourceDirectory>;sources():Promise<SourceReference[]>;
  create(input:ResourceSpec & {requestId:string}):Promise<ResourceDraft>;
  prepareAdoption?:(input:ResourceAdoptionInput)=>Promise<ResourceDraft[]>;
  adoptionRecovery?:(identity:{ownerId:string;spaceId:string})=>ResourceAdoptionRecovery;
  update(input:ResourceSpec & {draftId:string;expectedVersion:number}):Promise<ResourceDraft>;
  apply(draft:ResourceDraft):Promise<WorkResource>;withdraw(resource:WorkResource):Promise<WorkResource>;
  candidates(sessionId:string,signal:AbortSignal):Promise<WorkResource[]>;
  history(sessionId:string,beforeSeq:number|undefined,signal:AbortSignal):Promise<ResourceHistoryPage>;
  usage?:(resource:WorkResource,cursor:string|undefined,signal:AbortSignal)=>Promise<ResourceUsagePage>;
  recovery(sessionId:string,beforeSeq:number|undefined,signal:AbortSignal):Promise<ResourceRecoveryPage>;
  listKnowledgeVersions(knowledgeId:string):Promise<KnowledgeVersionSummary[]>;
  readKnowledgeVersion(knowledgeId:string,version:number):Promise<KnowledgeVersion>;
  reviseKnowledgeResource(input:KnowledgeResourceReviseInput):Promise<KnowledgeResourceRevision>;
  restoreKnowledgeResource(input:KnowledgeResourceRestoreInput):Promise<KnowledgeResourceRevision>;
  reviseStandaloneKnowledge(input:KnowledgeReviseInput):Promise<PasteKnowledge>;
  restoreStandaloneKnowledge(input:KnowledgeRestoreInput):Promise<PasteKnowledge>;
  knowledgeTree():Promise<KnowledgeTree>;
  createKnowledgeFolder(input:{requestId:string;parentId:string;title:string;expectedDirectoryRevision:number;position?:number}):Promise<KnowledgeTreeMutation>;
  renameKnowledgeNode(input:{requestId:string;nodeId:string;title:string;expectedDirectoryRevision:number}):Promise<KnowledgeTreeMutation>;
  moveKnowledgeNode(input:{requestId:string;nodeId:string;parentId:string;expectedDirectoryRevision:number;position?:number}):Promise<KnowledgeTreeMutation>;
}
type Call=(endpoint:string,payload:unknown,signal?:AbortSignal)=>Promise<unknown>
type RpcReply={ok:true;value:unknown}|{ok:false;error:{code:string;message:string;details?:unknown}}
/** 正式工作台资源入口：领域拒绝保留回执语义，供登记恢复器和本地化提示共用。 */
export function createResourceApiFromRpc(call:(endpoint:string,payload:unknown,signal?:AbortSignal)=>Promise<RpcReply>,journal?:Parameters<typeof createResourceApi>[1],adoptionStorage?:WorkbenchNavigationStorage):ResourceApi{
  return createResourceApi(async(endpoint,payload,signal)=>{const result=await call(endpoint,payload,signal);if(!result.ok)throw Object.assign(Error(result.error.message),{rejected:true,code:result.error.code,details:result.error.details});return result.value},journal,adoptionStorage)
}
export function createResourceApi(call:Call,journal?:{read:()=>string|null;write:(value:string)=>void;clear:()=>void},adoptionStorage?:WorkbenchNavigationStorage):ResourceApi {
  const invalid=()=>Error('工作资料服务返回的内容格式不正确。')
  const api:ResourceApi={
    employeeKnowledge:createEmployeeKnowledgeApi(call,adoptionStorage),
    knowledgeEditStorage:adoptionStorage,
    async previewKnowledgeCopy(input){const value=await call('knowledge/copy-preview',input);if(!isKnowledgeCopyPreview(value)||value.origin.resourceId!==input.resourceId||value.origin.resourceVersion!==input.expectedResourceVersion||value.origin.sourceVersion!==input.sourceVersion)throw invalid();const digest=await crypto.subtle.digest('SHA-256',new TextEncoder().encode(value.markdown));if(Array.from(new Uint8Array(digest),byte=>byte.toString(16).padStart(2,'0')).join('')!==input.sourceVersion)throw invalid();return value},
    async createKnowledgeCopy(input){const value=await call('knowledge/copy',input);if(!isKnowledgeCopyResult(value)||value.origin.resourceId!==input.resourceId||value.origin.resourceVersion!==input.expectedResourceVersion||value.origin.sourceVersion!==input.sourceVersion||value.knowledge.item.title!==input.title.trim()||value.knowledge.version.markdown!==input.markdown.replace(/^\uFEFF/,'').replace(/\r\n?/g,'\n')||!await verifyKnowledgeVersionContent(value.knowledge.version))throw invalid();return value},
    async knowledgeCopyOrigin(knowledgeId){const value=await call('knowledge/copy-origin',{knowledgeId});if(value!==null&&!isKnowledgeCopyOrigin(value))throw invalid();return value},
    async previewLocalKnowledgeCopy(input){const value=await call('knowledge/local-copy-preview',input);if(!isLocalKnowledgeCopyPreview(value)||value.origin.resourceId!==input.resourceId||value.origin.resourceVersion!==input.expectedResourceVersion||value.origin.sourceVersion!==input.sourceVersion)throw invalid();const digest=await crypto.subtle.digest('SHA-256',new TextEncoder().encode(value.markdown));if(Array.from(new Uint8Array(digest),byte=>byte.toString(16).padStart(2,'0')).join('')!==input.sourceVersion)throw invalid();return value},
    async createLocalKnowledgeCopy(input){const value=await call('knowledge/local-copy',input);if(!isLocalKnowledgeCopyResult(value)||value.origin.resourceId!==input.resourceId||value.origin.resourceVersion!==input.expectedResourceVersion||value.origin.sourceVersion!==input.sourceVersion||value.knowledge.item.title!==input.title.trim()||value.knowledge.version.markdown!==input.markdown.replace(/^\uFEFF/,'').replace(/\r\n?/g,'\n')||!await verifyKnowledgeVersionContent(value.knowledge.version))throw invalid();return value},
    async localKnowledgeCopyOrigin(knowledgeId){const value=await call('knowledge/local-copy-origin',{knowledgeId});if(value!==null&&!isLocalKnowledgeCopyOrigin(value))throw invalid();return value},
    async registerLocalMaterial(input){const request=readLocalMaterialInput(input),value=await call('resources/register-local-material',request);if(!isLocalMaterialReference(value,request))throw invalid();return value},
    async readContent(resource,signal){
      signal.throwIfAborted()
      if(!isWorkResource(resource)||resource.status!=='active'||!(isLocalMaterialSourceId(resource.sourceId)||isIndustryMaterialSourceId(resource.sourceId)||isAdoptedMaterialSourceId(resource.sourceId)||isMarketKnowledgeSourceId(resource.sourceId)))throw invalid()
      const value=await call('resources/read-content',{resourceId:resource.id,expectedVersion:resource.version,sourceVersion:resource.sourceVersion},signal)
      signal.throwIfAborted()
      if(!value||typeof value!=='object'||Array.isArray(value)||Object.keys(value).length!==2||!('resource' in value)||!('text' in value)||!isWorkResource(value.resource)||typeof value.text!=='string')throw invalid()
      const current=value.resource,keys=['id','ownerId','title','sourceId','sourceVersion','scopeIds','version','status','createdAt','updatedAt'] as const
      if(Object.keys(current).length!==keys.length||keys.some(key=>key==='scopeIds'?JSON.stringify(current.scopeIds)!==JSON.stringify(resource.scopeIds):current[key]!==resource[key]))throw invalid()
      const bytes=new TextEncoder().encode(value.text)
      if(bytes.byteLength>(isAdoptedMaterialSourceId(resource.sourceId)?2*1024*1024:128*1024))throw invalid()
      const hash=Array.from(new Uint8Array(await sha256Digest(bytes)),byte=>byte.toString(16).padStart(2,'0')).join('')
      signal.throwIfAborted()
      if(hash!==resource.sourceVersion)throw invalid()
      return {resource:current,text:value.text}
    },
    async directory(){const value=await call('resources/list',{});if(!isResourceDirectory(value))throw invalid();return value},
    async sources(){const value=await call('resources/sources',{});if(!Array.isArray(value)||!value.every(isSourceReference))throw invalid();return value},
    async create(input){const value=await call('resources/create',input);if(!isResourceDraft(value))throw invalid();return value},
    async prepareAdoption(input){if(!isResourceAdoptionInput(input))throw invalid();const value=await call('resources/prepare-adoption',input);if(!Array.isArray(value)||value.length!==input.resources.length||!value.every(row=>isResourceDraft(row)&&isAdoptedMaterialSourceId(row.sourceId)&&row.scopeIds.length===1&&row.scopeIds[0]===input.targetScope)||new Set(value.map(row=>row.id)).size!==value.length||value.some(row=>row.ownerId!==value[0].ownerId))throw invalid();return value},
    async update(input){const value=await call('resources/update',input);if(!isResourceDraft(value))throw invalid();return value},
    async apply(draft){const value=await call('resources/apply',{draftId:draft.id,expectedVersion:draft.version});if(!isWorkResource(value))throw invalid();return value},
    async withdraw(resource){const value=await call('resources/withdraw',{resourceId:resource.id,expectedVersion:resource.version});if(!isWorkResource(value))throw invalid();return value},
    async candidates(sessionId,signal){const value=await call('resources/candidates',{sessionId},signal);if(!Array.isArray(value)||!value.every(isWorkResource))throw invalid();return value},
    async usage(resource,cursor,signal){const value=await call('resources/usage',{resourceId:resource.id,version:resource.version,...(cursor?{cursor}:{})},signal);if(!isResourceUsagePage(value)||value.resourceId!==resource.id||value.version!==resource.version)throw invalid();return value},
    async history(sessionId,beforeSeq,signal){const value=await call('resources/history',{sessionId,...(beforeSeq===undefined?{}:{beforeSeq})},signal);if(!isResourceHistoryPage(value)||value.sessionId!==sessionId)throw invalid();return value},
    async recovery(sessionId,beforeSeq,signal){const value=await call('resources/recovery',{sessionId,...(beforeSeq===undefined?{}:{beforeSeq})},signal);if(!isResourceRecoveryPage(value)||value.sessionId!==sessionId)throw invalid();return value},
    async listKnowledgeVersions(knowledgeId){const value=await call('knowledge/list-versions',{knowledgeId});if(!Array.isArray(value)||!value.every(isKnowledgeVersionSummary))throw invalid();return value},
    async readKnowledgeVersion(knowledgeId,version){const value=await call('knowledge/read-version',{knowledgeId,version});if(!isKnowledgeVersion(value)||value.knowledgeId!==knowledgeId||value.version!==version)throw invalid();return value},
    async reviseKnowledgeResource(input){const value=await call('knowledge/revise-resource',input);if(!isKnowledgeResourceRevision(value)||value.knowledge.item.id!==input.knowledgeId)throw invalid();return value},
    async restoreKnowledgeResource(input){const value=await call('knowledge/restore-resource',input);if(!isKnowledgeResourceRevision(value)||value.knowledge.item.id!==input.knowledgeId)throw invalid();return value},
    async reviseStandaloneKnowledge(input){const value=await call('knowledge/revise-standalone',input);if(!isPasteKnowledge(value)||value.item.id!==input.knowledgeId||value.item.currentVersion!==input.expectedVersion+1||!await verifyKnowledgeVersionContent(value.version))throw invalid();return value},
    async restoreStandaloneKnowledge(input){const value=await call('knowledge/restore-standalone',input);if(!isPasteKnowledge(value)||value.item.id!==input.knowledgeId||value.item.currentVersion!==input.expectedVersion+1||!await verifyKnowledgeVersionContent(value.version))throw invalid();return value},
    async knowledgeTree(){const value=await call('knowledge/tree',{});if(!isKnowledgeTree(value))throw invalid();return value},
    async createKnowledgeFolder(input){const value=await call('knowledge/create-folder',input);if(!isKnowledgeTreeMutation(value)||value.node.type!=='folder')throw invalid();return value},
    async renameKnowledgeNode(input){const value=await call('knowledge/rename-node',input);if(!isKnowledgeTreeMutation(value)||value.node.id!==input.nodeId)throw invalid();return value},
    async moveKnowledgeNode(input){const value=await call('knowledge/move-node',input);if(!isKnowledgeTreeMutation(value)||value.node.id!==input.nodeId||value.node.parentId!==input.parentId)throw invalid();return value},
  }
  api.localMaterialRequests=createLocalMaterialRegistration(api,journal)
  const adoptions=new Map<string,ResourceAdoptionRecovery>()
  api.adoptionRecovery=identity=>{const key=JSON.stringify(identity);let controller=adoptions.get(key);if(!controller){controller=createResourceAdoptionRecovery({prepareAdoption:input=>api.prepareAdoption!(input),apply:api.apply,directory:api.directory},identity,adoptionStorage);adoptions.set(key,controller)}return controller}
  return api
}
