import {artifactInput} from './artifacts.ts'
import {readArtifactPublication,isArtifactPublicationRecordSource,type ArtifactPublication} from './artifact-publication.ts'
import {readArtifactAvailability,type ArtifactAvailability} from './artifact-availability.ts'
import {isBusinessScopeKey} from './business-scopes.ts'
import {WorkError} from './work-error.ts'

export type ArtifactPublicationDirectoryInput={query:string;state:'all'|'available'|'withdrawn';source:'all'|'artifact'|'business-record';target:'all'|'team'|'project';scope?:string;limit:number;cursor?:string}
export type ArtifactPublicationDirectoryItem={publication:ArtifactPublication;title:string;availability:ArtifactAvailability;targetTitle?:string}
export type ArtifactPublicationDirectoryPage={ownerId:string;request:ArtifactPublicationDirectoryInput;items:ArtifactPublicationDirectoryItem[];nextCursor?:string}
const invalid=()=>new WorkError('teloa/invalid-input','发布目录的筛选或分页信息不正确。')
const cursor=(value:unknown):value is string=>typeof value==='string'&&value.length>0&&value.length<=4096&&/^[A-Za-z0-9_-]+$/.test(value)
export function readArtifactPublicationDirectoryInput(value:unknown):ArtifactPublicationDirectoryInput{
 const row=artifactInput(value,['query','state','source','target','scope','limit','cursor']),query=row.query??'',state=row.state??'all',source=row.source??'all',target=row.target??'all',limit=row.limit??20
 if(typeof query!=='string'||query.length>200||/[\x00-\x1f\x7f]/.test(query)||typeof state!=='string'||!['all','available','withdrawn'].includes(state)||typeof source!=='string'||!['all','artifact','business-record'].includes(source)||typeof target!=='string'||!['all','team','project'].includes(target)||row.scope!==undefined&&!isBusinessScopeKey(row.scope)||!Number.isSafeInteger(limit)||Number(limit)<1||Number(limit)>50||row.cursor!==undefined&&!cursor(row.cursor))throw invalid()
 return {query:query.trim(),state:state as ArtifactPublicationDirectoryInput['state'],source:source as ArtifactPublicationDirectoryInput['source'],target:target as ArtifactPublicationDirectoryInput['target'],...(row.scope!==undefined?{scope:row.scope as string}:{}),limit:Number(limit),...(row.cursor!==undefined?{cursor:row.cursor as string}:{})}
}
export function readArtifactPublicationDirectoryItem(value:unknown):ArtifactPublicationDirectoryItem{
 const row=artifactInput(value,['publication','title','availability','targetTitle']),publication=readArtifactPublication(row.publication),availability=readArtifactAvailability(row.availability)
 if(typeof row.title!=='string'||!row.title.trim()||row.title!==row.title.trim()||row.title.length>200||availability.artifactId!==publication.artifactId)throw invalid()
 if(availability.state==='withdrawn'){
  const withdrawal=availability.withdrawal,source=withdrawal.source
  if(withdrawal.expectedVersion!==1||source.kind!=='publication'||source.id!==publication.artifactId||source.scope!==publication.target.scope||source.version!==publication.contentHash||source.title!==row.title)throw invalid()
 }
 if(row.targetTitle!==undefined&&(publication.target.kind!=='project'||typeof row.targetTitle!=='string'||!row.targetTitle.trim()||row.targetTitle!==row.targetTitle.trim()||row.targetTitle.length>200))throw invalid()
 return {publication,title:row.title,availability,...(row.targetTitle!==undefined?{targetTitle:row.targetTitle as string}:{})}
}
export function readArtifactPublicationDirectoryPage(value:unknown,input:ArtifactPublicationDirectoryInput):ArtifactPublicationDirectoryPage{
 const row=artifactInput(value,['ownerId','request','items','nextCursor']),request=readArtifactPublicationDirectoryInput(row.request)
 if(JSON.stringify(request)!==JSON.stringify(readArtifactPublicationDirectoryInput(input))||typeof row.ownerId!=='string'||!row.ownerId.trim()||row.ownerId!==row.ownerId.trim()||row.ownerId.length>128||!Array.isArray(row.items)||row.items.length>request.limit||row.nextCursor!==undefined&&(!cursor(row.nextCursor)||row.items.length!==request.limit||row.nextCursor===request.cursor))throw invalid()
 const items=row.items.map(readArtifactPublicationDirectoryItem)
 if(new Set(items.map(item=>item.publication.artifactId)).size!==items.length||new Set(items.map(item=>item.publication.requestId)).size!==items.length||items.some((item,index)=>{
  const {publication,availability}=item,previous=items[index-1]?.publication
  return publication.ownerId!==row.ownerId||request.scope!==undefined&&publication.target.scope!==request.scope||request.target!=='all'&&publication.target.kind!==request.target||request.state!=='all'&&availability.state!==request.state||request.source!=='all'&&(isArtifactPublicationRecordSource(publication.source)?'business-record':'artifact')!==request.source||!!previous&&(publication.publishedAt>previous.publishedAt||publication.publishedAt===previous.publishedAt&&publication.artifactId>=previous.artifactId)
 }))throw invalid()
 return {ownerId:row.ownerId,request,items,...(row.nextCursor!==undefined?{nextCursor:row.nextCursor as string}:{})}
}
