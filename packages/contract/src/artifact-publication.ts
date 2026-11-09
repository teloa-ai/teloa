import {artifactInput} from './artifacts.ts'
import {WorkError,isBusinessScopeKey} from './index.ts'
import {readArtifactMessageImageSnapshots,type ArtifactMessageImageSnapshot} from './artifact-message-images.ts'

export type ArtifactPublicationTarget={kind:'team';scope:string}|{kind:'project';scope:string;projectId:string}
export type ArtifactPublicationInput={requestId:string;source:{artifactId:string;version:number};contentHash:string;target:ArtifactPublicationTarget;messageImages?:ArtifactMessageImageSnapshot[]}
export type ArtifactPublication=ArtifactPublicationInput&{artifactId:string;ownerId:string;publishedAt:string}
export type ArtifactPublishedSource={artifactId:string;target:ArtifactPublicationTarget}
const invalid=()=>new WorkError('teloa/invalid-input','发布成果的固定版本、目标或请求身份不正确。')
const uuid=(value:unknown):value is string=>typeof value==='string'&&/^[a-f0-9]{8}-[a-f0-9]{4}-[1-8][a-f0-9]{3}-[89ab][a-f0-9]{3}-[a-f0-9]{12}$/i.test(value)
export function readArtifactPublicationTarget(value:unknown):ArtifactPublicationTarget{
 const r=artifactInput(value,['kind','scope','projectId'])
 if(!isBusinessScopeKey(r.scope)||r.kind!=='team'&&r.kind!=='project'||r.kind==='team'&&r.projectId!==undefined||r.kind==='project'&&!uuid(r.projectId))throw invalid()
 return r.kind==='team'?{kind:'team',scope:r.scope}:{kind:'project',scope:r.scope,projectId:(r.projectId as string).toLowerCase()}
}
export function readArtifactPublicationInput(value:unknown):ArtifactPublicationInput{
 const r=artifactInput(value,['requestId','source','contentHash','target','messageImages']),source=artifactInput(r.source,['artifactId','version'])
 if(!uuid(r.requestId)||!uuid(source.artifactId)||!Number.isSafeInteger(source.version)||(source.version as number)<1||typeof r.contentHash!=='string'||!/^[a-f0-9]{64}$/.test(r.contentHash))throw invalid()
 const images=r.messageImages===undefined?[]:readArtifactMessageImageSnapshots(r.messageImages)
 return {requestId:r.requestId.toLowerCase(),source:{artifactId:source.artifactId.toLowerCase(),version:source.version as number},contentHash:r.contentHash,target:readArtifactPublicationTarget(r.target),...(images.length?{messageImages:images}:{})}
}
export function readArtifactPublication(value:unknown):ArtifactPublication{
 const r=artifactInput(value,['requestId','source','contentHash','target','artifactId','ownerId','publishedAt','messageImages'])
 if(!uuid(r.artifactId)||typeof r.ownerId!=='string'||!r.ownerId.trim()||r.ownerId!==r.ownerId.trim()||r.ownerId.length>128||typeof r.publishedAt!=='string'||!Number.isFinite(Date.parse(r.publishedAt)))throw invalid()
 const {artifactId,ownerId,publishedAt,...input}=r
 return {...readArtifactPublicationInput(input),artifactId:(artifactId as string).toLowerCase(),ownerId:ownerId as string,publishedAt:publishedAt as string}
}
