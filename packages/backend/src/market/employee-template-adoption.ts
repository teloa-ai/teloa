import {createHash} from 'node:crypto'
import {
 WorkError,isRecord,marketResourceIdentityKey,readRoleTemplateDefinition,type MarketLibraryEntry,
} from '@teloa/contract'
import {validateManifest,type MarketContent} from './content-store.ts'
import {marketResourceArtifactHash} from './resource-releases.ts'

const unavailable=()=>new WorkError('teloa/source-unavailable','员工模板或所需资源的固定来源不完整。')

/** 组合当前员工所需的原始工件。新清单只改变采用范围，资源文件、版本与公共引用沿用固定发行。 */
export function employeeTemplateAdoptionContent(content:MarketContent,entry:MarketLibraryEntry,scope:string,requestId:string){
 if(content.kind!=='industry-template'||content.id!==entry.source.contentId||content.hash!==entry.source.contentHash||
  entry.kind!=='role'||!entry.identity)throw unavailable()
 const manifest=validateManifest(content.metadata)
 const byId=new Map(manifest.resources.map(resource=>[resource.id,resource]))
 const employee=byId.get(entry.source.resourceId)
 const root=content.manifestPath.slice(0,content.manifestPath.lastIndexOf('/')+1)
 if(manifest.format!=='teloa.business-package/v5'||employee?.kind!=='role'||employee.version!==entry.version||
  !employee.identity||marketResourceIdentityKey(employee.identity)!==marketResourceIdentityKey(entry.identity)||
  employee.source.kind!=='local'||!content.provides.some(resource=>resource.resourceId===employee.id)||
  marketResourceArtifactHash('role',content.files,root+employee.source.path,employee.modelDependencies)!==entry.artifactHash)throw unavailable()
 const files=new Map(content.files.map(file=>[file.path,file]))
 function body(path:string){
  const file=files.get(root+path)
  if(!file||file.bytes.byteLength>128*1024)throw unavailable()
  try{return JSON.parse(new TextDecoder('utf-8',{fatal:true}).decode(file.bytes)) as unknown}catch{throw unavailable()}
 }
 if(readRoleTemplateDefinition(body(employee.source.path)).definition.kind!=='employee')throw unavailable()
 const relations=manifest.relations.filter(link=>link.from===employee.id&&link.kind!=='role-coordination')
 const selected=new Set([employee.id,...relations.map(link=>link.to)])
 for(const localId of selected){
  const resource=byId.get(localId)!
  if(resource.source.kind!=='local'||!content.provides.some(item=>item.resourceId===localId))continue
  if(resource.kind==='plan'){
   const plan=body(resource.source.path)
   if(!isRecord(plan)||typeof plan.workTemplate!=='string'||byId.get(plan.workTemplate)?.kind!=='work-template')throw unavailable()
   selected.add(plan.workTemplate)
  }
  if(resource.kind==='work-template'){
   const work=body(resource.source.path)
   if(!isRecord(work)||!Array.isArray(work.skills))throw unavailable()
   if(work.domain!=='general'&&work.domain!==scope)throw new WorkError('teloa/conflict','所选团队与员工任务模板的业务范围不一致。')
   for(const skill of work.skills){
    if(!isRecord(skill)||typeof skill.id!=='string')throw unavailable()
    const dependency=byId.get(skill.id)
    if(dependency?.kind!=='skill'||dependency.version!==skill.version)throw unavailable()
    selected.add(skill.id)
   }
  }
 }
 const resources=manifest.resources.filter(resource=>selected.has(resource.id))
 const exact=new Set<string>(),directories:string[]=[]
 for(const resource of resources){
  if(resource.source.kind!=='local')continue
  const path=root+resource.source.path
  if(resource.kind==='skill')directories.push(path.slice(0,path.lastIndexOf('/')+1))
  else exact.add(path)
 }
 const templateId='employee-'+createHash('sha256').update(JSON.stringify([scope,entry.identity])).digest('hex')
 const derived={
  format:manifest.format,purpose:'employee',id:templateId,identity:{namespace:'teloa.employee-adoption',name:templateId},
  title:entry.title,version:entry.version,domain:manifest.domain,scope,description:manifest.description,
  resources:resources.map(resource=>resource.id===employee.id?{...resource,required:true}:resource),
  relations,entrypoints:manifest.entrypoints.filter(id=>selected.has(id)),
  ...(manifest.applicationPresets?{applicationPresets:manifest.applicationPresets.filter(preset=>preset.role===employee.id)}:{}),
 }
 const trust={
  ...content.trust,
  publisher:content.trust.publisher==='Teloa 官方目录'?'Teloa 官方目录（员工采用）':content.trust.publisher,
  signature:content.trust.signature.status==='verified'?{status:'unverified',signer:null}:content.trust.signature,
 }
 return {
  kind:'industry-template',requestId,source:{kind:'upload',name:entry.title},trust,manifestPath:content.manifestPath,
  references:content.references.filter(reference=>selected.has(reference.resourceId)),
  files:[
   {path:content.manifestPath,bytes:new TextEncoder().encode(JSON.stringify(derived))},
   ...content.files.filter(file=>file.path!==content.manifestPath&&(exact.has(file.path)||directories.some(path=>file.path.startsWith(path)))).map(({path,bytes})=>({path,bytes})),
  ],
 }
}
