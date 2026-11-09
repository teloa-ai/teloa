import {artifactInput} from './artifacts.ts'
import {WorkError,isBusinessScopeKey} from './index.ts'
import {readArtifactMessageImageSnapshots,type ArtifactMessageImageSnapshot} from './artifact-message-images.ts'
import {businessObjectReference,type BusinessObjectReference} from './business-data.ts'

export type ArtifactPublicationTarget={kind:'team';scope:string}|{kind:'project';scope:string;projectId:string}
export type ArtifactPublicationRecordSource={kind:'business-record';record:BusinessObjectReference}
export type ArtifactPublicationSource={artifactId:string;version:number}|ArtifactPublicationRecordSource
export type ArtifactPublicationInput={requestId:string;source:ArtifactPublicationSource;contentHash:string;target:ArtifactPublicationTarget;messageImages?:ArtifactMessageImageSnapshot[]}
export type ArtifactPublication=ArtifactPublicationInput&{artifactId:string;ownerId:string;publishedAt:string}
export type ArtifactPublishedSource={artifactId:string;target:ArtifactPublicationTarget}
const invalid=()=>new WorkError('teloa/invalid-input','发布成果的固定版本、目标或请求身份不正确。')
const uuid=(value:unknown):value is string=>typeof value==='string'&&/^[a-f0-9]{8}-[a-f0-9]{4}-[1-8][a-f0-9]{3}-[89ab][a-f0-9]{3}-[a-f0-9]{12}$/i.test(value)
export const isArtifactPublicationRecordSource=(source:ArtifactPublicationSource):source is ArtifactPublicationRecordSource=>'kind'in source&&source.kind==='business-record'
export const artifactPublicationSourceVersion=(source:ArtifactPublicationSource)=>isArtifactPublicationRecordSource(source)?source.record.version:source.version
export const artifactPublicationSourceKey=(source:ArtifactPublicationSource)=>isArtifactPublicationRecordSource(source)?'record:'+JSON.stringify([source.record.scope,source.record.type,source.record.id]):source.artifactId
export function readArtifactPublicationSourceReference(value:unknown):ArtifactPublicationSource{
 const r=artifactInput(value,['kind','record','artifactId','version'])
 if(r.kind==='business-record'){if(r.artifactId!==undefined||r.version!==undefined)throw invalid();return {kind:'business-record',record:businessObjectReference(r.record)}}
 if(r.kind!==undefined||r.record!==undefined||!uuid(r.artifactId)||!Number.isSafeInteger(r.version)||Number(r.version)<1)throw invalid()
 return {artifactId:r.artifactId.toLowerCase(),version:Number(r.version)}
}
export function readArtifactPublicationTarget(value:unknown):ArtifactPublicationTarget{
 const r=artifactInput(value,['kind','scope','projectId'])
 if(!isBusinessScopeKey(r.scope)||r.kind!=='team'&&r.kind!=='project'||r.kind==='team'&&r.projectId!==undefined||r.kind==='project'&&!uuid(r.projectId))throw invalid()
 return r.kind==='team'?{kind:'team',scope:r.scope}:{kind:'project',scope:r.scope,projectId:(r.projectId as string).toLowerCase()}
}
export function readArtifactPublicationInput(value:unknown):ArtifactPublicationInput{
 const r=artifactInput(value,['requestId','source','contentHash','target','messageImages']),source=readArtifactPublicationSourceReference(r.source)
 if(!uuid(r.requestId)||typeof r.contentHash!=='string'||!/^[a-f0-9]{64}$/.test(r.contentHash))throw invalid()
 const images=r.messageImages===undefined?[]:readArtifactMessageImageSnapshots(r.messageImages)
 if(isArtifactPublicationRecordSource(source)&&r.messageImages!==undefined)throw invalid()
 return {requestId:r.requestId.toLowerCase(),source,contentHash:r.contentHash,target:readArtifactPublicationTarget(r.target),...(images.length?{messageImages:images}:{})}
}
export function readArtifactPublication(value:unknown):ArtifactPublication{
 const r=artifactInput(value,['requestId','source','contentHash','target','artifactId','ownerId','publishedAt','messageImages'])
 if(!uuid(r.artifactId)||typeof r.ownerId!=='string'||!r.ownerId.trim()||r.ownerId!==r.ownerId.trim()||r.ownerId.length>128||typeof r.publishedAt!=='string'||!Number.isFinite(Date.parse(r.publishedAt)))throw invalid()
 const {artifactId,ownerId,publishedAt,...input}=r
 return {...readArtifactPublicationInput(input),artifactId:(artifactId as string).toLowerCase(),ownerId:ownerId as string,publishedAt:publishedAt as string}
}
