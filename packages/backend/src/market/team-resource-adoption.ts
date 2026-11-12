import {createHash} from 'node:crypto'
import {
 WorkError,isRecord,isMarketTeamResourceKind,industryResourceModelDependencies,marketResourceIdentityKey,readMarketResourceIdentity,readBusinessActionDefinition,readIndustryDataSourceDefinition,readIndustryMcpConnectionDefinition,readRoleTemplateDefinition,type MarketLibraryEntry,type MarketResourceIdentity,
} from '@teloa/contract'
import {readIndustryPlanDefinition} from '../work/industry-plan-source.ts'
import {readIndustryWorkDefinition} from '../work/industry-work-source.ts'
import {readIndustryExecutionToolDefinition} from '../work/industry-execution-tool-source.ts'
import {readIndustryPluginFile} from '../work/industry-plugin-source.ts'
import {validateManifest,type MarketContent} from './content-store.ts'
import {marketResourceArtifactHash} from './resource-releases.ts'

const unavailable=()=>new WorkError('teloa/source-unavailable','所选资源或依赖的固定来源不完整。')
const adoptionId=(scope:string,identity:MarketResourceIdentity,employee=false)=>(employee?'employee-':'resource-')+createHash('sha256').update(JSON.stringify([scope,identity])).digest('hex')

function atomicSkillAdoption(content:MarketContent,entry:MarketLibraryEntry,identity:MarketResourceIdentity,scope:string,requestId:string){
 const {logicalId,version,metadata}=content
 if(entry.kind!=='skill'||entry.version!==version||entry.source.resourceId!==logicalId||metadata.identity===undefined||
  marketResourceIdentityKey(readMarketResourceIdentity(metadata.identity))!==marketResourceIdentityKey(identity)||
  marketResourceArtifactHash('skill',content.files,content.manifestPath,metadata.modelDependencies)!==entry.artifactHash)throw unavailable()
 const resource:ReturnType<typeof validateManifest>['resources'][number]={
  id:logicalId,kind:'skill',title:entry.title,version,required:true,identity,
  source:{kind:'public',id:logicalId,version},...industryResourceModelDependencies('skill',metadata.modelDependencies),
 }
 const id=adoptionId(scope,identity),manifestPath='teloa.json',resources=[resource]
 const manifest={format:'teloa.business-package/v5',id,identity:{namespace:'teloa.resource-adoption',name:id},title:entry.title,version,scope,domain:scope,
  description:entry.title,resources,relations:[],entrypoints:[]}
 return {action:undefined,employee:undefined,plugin:undefined,resources,content:{kind:'industry-template',requestId,source:{kind:'upload',name:entry.title},manifestPath,
  references:[{resourceId:logicalId,sourceContentId:content.id,sourceItemId:'atomic-'+content.hash,sourceResourceId:logicalId,sourceHash:content.hash}],
  files:[{path:manifestPath,bytes:new TextEncoder().encode(JSON.stringify(manifest))}],
 }}
}

export function readInstalledPackageResource(content:MarketContent,entry:MarketLibraryEntry){
 if(content.kind!=='industry-template'||content.id!==entry.source.contentId||content.hash!==entry.source.contentHash||!entry.identity)throw unavailable()
 const manifest=validateManifest(content.metadata)
 const selectedResource=manifest.resources.find(resource=>resource.id===entry.source.resourceId)
 const root=content.manifestPath.slice(0,content.manifestPath.lastIndexOf('/')+1)
 if(manifest.format!=='teloa.business-package/v5'||!selectedResource||selectedResource.kind!==entry.kind||selectedResource.version!==entry.version||
  !selectedResource.identity||marketResourceIdentityKey(selectedResource.identity)!==marketResourceIdentityKey(entry.identity)||
  selectedResource.source.kind!=='local'||!content.provides.some(resource=>resource.resourceId===selectedResource.id)||
  marketResourceArtifactHash(entry.kind,content.files,root+selectedResource.source.path,selectedResource.modelDependencies)!==entry.artifactHash)throw unavailable()
 return {manifest,selectedResource,root,selectedPath:selectedResource.source.path}
}

/** 采用只选取固定发行中的原始文件和声明依赖。采用方写入加载范围。 */
export function teamResourceAdoptionContent(content:MarketContent,entry:MarketLibraryEntry,scope:string,requestId:string){
 const employee=entry.kind==='role'
 if(content.id!==entry.source.contentId||content.hash!==entry.source.contentHash||
  !employee&&!isMarketTeamResourceKind(entry.kind)||!entry.identity)throw unavailable()
 if(content.kind==='atomic-skill')return atomicSkillAdoption(content,entry,entry.identity,scope,requestId)
 const {manifest,selectedResource,root,selectedPath}=readInstalledPackageResource(content,entry)
 const byId=new Map(manifest.resources.map(resource=>[resource.id,resource]))
 const files=new Map(content.files.map(file=>[file.path,file]))
 function body(path:string){
  const file=files.get(root+path)
  if(!file||file.bytes.byteLength>128*1024)throw unavailable()
  try{return JSON.parse(new TextDecoder('utf-8',{fatal:true,ignoreBOM:true}).decode(file.bytes)) as unknown}catch{throw unavailable()}
 }
 const employeeTemplate=employee?readRoleTemplateDefinition(body(selectedPath)).definition:undefined
 if(employeeTemplate&&employeeTemplate.kind!=='employee')throw unavailable()
 if(entry.kind==='data-source'&&!readIndustryDataSourceDefinition(body(selectedPath)).scopes.includes(scope))
  throw new WorkError('teloa/conflict','数据源声明的范围不包含所选业务。')
 if(entry.kind==='mcp')readIndustryMcpConnectionDefinition(body(selectedPath))
 if(entry.kind==='execution-tool')readIndustryExecutionToolDefinition(body(selectedPath))
 const plugin=entry.kind==='plugin'?readIndustryPluginFile(content,manifest,selectedResource.id,selectedResource.version).definition:undefined
 const relations=employee?manifest.relations.filter(link=>link.from===selectedResource.id&&link.kind!=='role-coordination'):[]
 const selected=new Set([selectedResource.id,...relations.map(link=>link.to)])
 const action=entry.kind==='business-action'?readBusinessActionDefinition(body(selectedPath)):undefined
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
 const templateId=adoptionId(scope,entry.identity,employee)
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
 return {action,resources,plugin,employee:employeeTemplate?{templateId,definition:employeeTemplate,relations,entrypoints:derived.entrypoints}:undefined,content:{
  kind:'industry-template',requestId,source:{kind:'upload',name:entry.title},trust,manifestPath:content.manifestPath,
  references:content.references.filter(reference=>selected.has(reference.resourceId)),
  files:[
   {path:content.manifestPath,bytes:new TextEncoder().encode(JSON.stringify(derived))},
   ...content.files.filter(file=>file.path!==content.manifestPath&&(exact.has(file.path)||directories.some(path=>file.path.startsWith(path)))).map(({path,bytes})=>({path,bytes})),
  ],
 }}
}
