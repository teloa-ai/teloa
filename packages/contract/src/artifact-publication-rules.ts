import {artifactInput,projectRuntimeUuid,projectRuntimeVersion,WorkError,isBusinessScopeKey} from './index.ts'
import {readArtifactPublicationTarget,type ArtifactPublicationTarget} from './artifact-publication.ts'

export type ArtifactPublicationRuleDefinition={name:string;enabled:boolean;source:{projectId:string;scope:string};target:ArtifactPublicationTarget}
export type ArtifactPublicationRule=ArtifactPublicationRuleDefinition&{id:string;ownerId:string;version:number;createdAt:string;updatedAt:string}
export type ArtifactPublicationRuleSave={requestId:string;ruleId:string;expectedVersion:number;definition:ArtifactPublicationRuleDefinition}
export type ArtifactPublicationJob={id:string;ruleId:string;ruleVersion:number;ruleName:string;source:{artifactId:string;version:number};state:'pending'|'failed'|'completed'|'cancelled';attempts:number;publicationId:string|null;error:{code:string;message:string}|null;createdAt:string;updatedAt:string}
export type ArtifactPublicationJobRetry={requestId:string;jobId:string;expectedAttempts:number}
export type ArtifactPublicationJobCursor={id:string;createdAt:string}
const invalid=()=>new WorkError('teloa/invalid-input','发布规则或执行记录不正确。')
const timestamp=(value:unknown)=>{if(typeof value!=='string'||!Number.isFinite(Date.parse(value)))throw invalid();return value}
const name=(value:unknown,max=200)=>{if(typeof value!=='string'||!value.trim()||value.length>max)throw invalid();return value.trim()}
export function readArtifactPublicationRuleDefinition(value:unknown):ArtifactPublicationRuleDefinition{
 const r=artifactInput(value,['name','enabled','source','target']),source=artifactInput(r.source,['projectId','scope'])
 if(typeof r.enabled!=='boolean'||!isBusinessScopeKey(source.scope))throw invalid()
 return {name:name(r.name),enabled:r.enabled,source:{projectId:projectRuntimeUuid(source.projectId),scope:source.scope},target:readArtifactPublicationTarget(r.target)}
}
export function readArtifactPublicationRuleSave(value:unknown):ArtifactPublicationRuleSave{
 const r=artifactInput(value,['requestId','ruleId','expectedVersion','definition'])
 return {requestId:projectRuntimeUuid(r.requestId),ruleId:projectRuntimeUuid(r.ruleId),expectedVersion:projectRuntimeVersion(r.expectedVersion,0),definition:readArtifactPublicationRuleDefinition(r.definition)}
}
export function readArtifactPublicationRule(value:unknown):ArtifactPublicationRule{
 const r=artifactInput(value,['id','ownerId','version','createdAt','updatedAt','name','enabled','source','target'])
 return {...readArtifactPublicationRuleDefinition({name:r.name,enabled:r.enabled,source:r.source,target:r.target}),id:projectRuntimeUuid(r.id),ownerId:name(r.ownerId,128),version:projectRuntimeVersion(r.version,1),createdAt:timestamp(r.createdAt),updatedAt:timestamp(r.updatedAt)}
}
export function readArtifactPublicationJobRetry(value:unknown):ArtifactPublicationJobRetry{
 const r=artifactInput(value,['requestId','jobId','expectedAttempts'])
 return {requestId:projectRuntimeUuid(r.requestId),jobId:projectRuntimeUuid(r.jobId),expectedAttempts:projectRuntimeVersion(r.expectedAttempts,0)}
}
export function readArtifactPublicationJobCursor(value:unknown):ArtifactPublicationJobCursor{
 const r=artifactInput(value,['id','createdAt']);return {id:projectRuntimeUuid(r.id),createdAt:timestamp(r.createdAt)}
}
export function readArtifactPublicationJob(value:unknown):ArtifactPublicationJob{
 const r=artifactInput(value,['id','ruleId','ruleVersion','ruleName','source','state','attempts','publicationId','error','createdAt','updatedAt']),source=artifactInput(r.source,['artifactId','version'])
 if(!['pending','failed','completed','cancelled'].includes(r.state as string))throw invalid()
 const error=r.error===null?null:artifactInput(r.error,['code','message'])
 if(error&&(typeof error.code!=='string'||!/^teloa\/[a-z-]+$/.test(error.code)))throw invalid()
 if((r.state==='completed')!==(r.publicationId!==null)||(r.state==='failed'||r.state==='cancelled')!==(error!==null))throw invalid()
 return {id:projectRuntimeUuid(r.id),ruleId:projectRuntimeUuid(r.ruleId),ruleVersion:projectRuntimeVersion(r.ruleVersion,1),ruleName:name(r.ruleName),source:{artifactId:projectRuntimeUuid(source.artifactId),version:projectRuntimeVersion(source.version,1)},state:r.state as ArtifactPublicationJob['state'],attempts:projectRuntimeVersion(r.attempts,0),publicationId:r.publicationId===null?null:projectRuntimeUuid(r.publicationId),error:error?{code:error.code as string,message:name(error.message,1000)}:null,createdAt:timestamp(r.createdAt),updatedAt:timestamp(r.updatedAt)}
}
