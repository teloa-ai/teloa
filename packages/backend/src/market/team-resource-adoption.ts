import {createHash} from 'node:crypto'
import {
 WorkError,isRecord,isMarketTeamResourceKind,marketResourceIdentityKey,readBusinessActionDefinition,readIndustryDataSourceDefinition,readRoleTemplateDefinition,type MarketLibraryEntry,
} from '@teloa/contract'
import {readIndustryPlanDefinition} from '../work/industry-plan-source.ts'
import {readIndustryWorkDefinition} from '../work/industry-work-source.ts'
import {readIndustryExecutionToolDefinition} from '../work/industry-execution-tool-source.ts'
import {validateManifest,type MarketContent} from './content-store.ts'
import {marketResourceArtifactHash} from './resource-releases.ts'

const unavailable=()=>new WorkError('teloa/source-unavailable','所选资源或依赖的固定来源不完整。')

/** 采用只选取固定发行中的原始文件和声明依赖。采用方写入加载范围。 */
export function teamResourceAdoptionContent(content:MarketContent,entry:MarketLibraryEntry,scope:string,requestId:string){
 const employee=entry.kind==='role'
 if(content.kind!=='industry-template'||content.id!==entry.source.contentId||content.hash!==entry.source.contentHash||
  !employee&&!isMarketTeamResourceKind(entry.kind)||!entry.identity)throw unavailable()
 const manifest=validateManifest(content.metadata)
 const byId=new Map(manifest.resources.map(resource=>[resource.id,resource]))
 const selectedResource=byId.get(entry.source.resourceId)
 const root=content.manifestPath.slice(0,content.manifestPath.lastIndexOf('/')+1)
 if(manifest.format!=='teloa.business-package/v5'||!selectedResource||selectedResource.kind!==entry.kind||selectedResource.version!==entry.version||
  !selectedResource.identity||marketResourceIdentityKey(selectedResource.identity)!==marketResourceIdentityKey(entry.identity)||
  selectedResource.source.kind!=='local'||!content.provides.some(resource=>resource.resourceId===selectedResource.id)||
  marketResourceArtifactHash(entry.kind,content.files,root+selectedResource.source.path,selectedResource.modelDependencies)!==entry.artifactHash)throw unavailable()
 const files=new Map(content.files.map(file=>[file.path,file]))
 function body(path:string){
  const file=files.get(root+path)
  if(!file||file.bytes.byteLength>128*1024)throw unavailable()
  try{return JSON.parse(new TextDecoder('utf-8',{fatal:true,ignoreBOM:true}).decode(file.bytes)) as unknown}catch{throw unavailable()}
 }
 if(employee&&readRoleTemplateDefinition(body(selectedResource.source.path)).definition.kind!=='employee')throw unavailable()
 if(entry.kind==='data-source'&&!readIndustryDataSourceDefinition(body(selectedResource.source.path)).scopes.includes(scope))
  throw new WorkError('teloa/conflict','数据源声明的范围不包含所选业务。')
 const relations=employee?manifest.relations.filter(link=>link.from===selectedResource.id&&link.kind!=='role-coordination'):[]
 const selected=new Set([selectedResource.id,...relations.map(link=>link.to)])
 const action=entry.kind==='business-action'?readBusinessActionDefinition(body(selectedResource.source.path)):undefined
 if(action){
  if(action.id!==selectedResource.id||action.version!==selectedResource.version||action.domain!==manifest.scope)throw unavailable()
  const target=action.target,work=target.kind==='work-template'?target.localId:target.workTemplate
  if(byId.get(work)?.kind!=='work-template')throw unavailable()
  selected.add(work)
  if(target.kind==='execution-tool'){
   const tool=byId.get(target.localId)
   if(tool?.kind!=='execution-tool'||tool.source.kind!=='local'||!content.provides.some(item=>item.resourceId===tool.id))throw unavailable()
   if(!readIndustryExecutionToolDefinition(body(tool.source.path)).tools.some(name=>name===target.tool))
    throw new WorkError('teloa/source-unavailable','业务动作要求的操作未在固定执行工具中声明。')
   selected.add(tool.id)
  }
 }
 for(const localId of selected){
  const resource=byId.get(localId)!
  if(resource.kind!=='plan'&&resource.kind!=='work-template')continue
  if(resource.source.kind!=='local'||!content.provides.some(item=>item.resourceId===localId)){
   if(!employee)throw unavailable()
   continue
  }
  if(resource.kind==='plan'){
   const {workTemplate}=readIndustryPlanDefinition(body(resource.source.path),resource.version)
   if(byId.get(workTemplate)?.kind!=='work-template')throw unavailable()
   selected.add(workTemplate)
  }else{
   const value=body(resource.source.path)
   if(isRecord(value)&&value.domain!=='general'&&value.domain!==scope)throw new WorkError('teloa/conflict','任务模板声明的范围与所选业务不一致。')
   const work=readIndustryWorkDefinition(value,resource,scope)
   if(action&&work.requirements.length!==action.inputs.length)throw new WorkError('teloa/conflict','业务动作的输入数量与所需任务模板不一致。')
   for(const skill of work.skills){
    const dependency=byId.get(skill.id)
    if(dependency?.kind!=='skill'||dependency.version!==skill.version||dependency.title!==skill.title)throw unavailable()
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
 const templateId=(employee?'employee-':'resource-')+createHash('sha256').update(JSON.stringify([scope,entry.identity])).digest('hex')
 const derived={
  format:manifest.format,...employee?{purpose:'employee'}:{},id:templateId,identity:{namespace:employee?'teloa.employee-adoption':'teloa.resource-adoption',name:templateId},
  title:entry.title,version:entry.version,domain:manifest.domain,scope,description:manifest.description,
  resources:resources.map(resource=>!employee||resource.id===selectedResource.id?{...resource,required:true}:resource),
  relations,entrypoints:employee?manifest.entrypoints.filter(id=>selected.has(id)):entry.kind==='work-template'?[selectedResource.id]:[],
  ...(employee&&manifest.applicationPresets?{applicationPresets:manifest.applicationPresets.filter(preset=>preset.role===selectedResource.id)}:{}),
 }
 const trust={
  ...content.trust,
  publisher:content.trust.publisher==='Teloa 官方目录'?(employee?'Teloa 官方目录（员工采用）':'Teloa 官方目录（资源采用）'):content.trust.publisher,
  signature:content.trust.signature.status==='verified'?{status:'unverified',signer:null}:content.trust.signature,
 }
 return {action,resources,content:{
  kind:'industry-template',requestId,source:{kind:'upload',name:entry.title},trust,manifestPath:content.manifestPath,
  references:content.references.filter(reference=>selected.has(reference.resourceId)),
  files:[
   {path:content.manifestPath,bytes:new TextEncoder().encode(JSON.stringify(derived))},
   ...content.files.filter(file=>file.path!==content.manifestPath&&(exact.has(file.path)||directories.some(path=>file.path.startsWith(path)))).map(({path,bytes})=>({path,bytes})),
  ],
 }}
}
