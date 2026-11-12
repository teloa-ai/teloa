import type {PoolClient} from 'pg'
import {WorkError,isIndustryPackageDefinitionKind,isIndustryPackageWorkflowKind,readBusinessActionDefinition,resolveIndustryWorkflowReferences,type IndustryDefinitionSource,
 type IndustrySkillUpgradePreview,type IndustryWorkflowDefinition,type IndustryWorkTemplateDefinition} from '@teloa/contract'
import {validateManifest,type MarketContentStore} from '../market/content-store.ts'
import {readIndustryConnectorDefinitionSources,readIndustryDefinitionArtifact,readIndustryDefinitionContent} from './industry-definition-artifact.ts'
import {readIndustryExecutionToolDefinition} from './industry-execution-tool-source.ts'
import type {IndustryLoadSourceSnapshot} from './industry-load-source.ts'
import {readIndustryWorkflowArtifact} from './industry-workflow-artifact.ts'

type Resource=IndustryLoadSourceSnapshot['resources'][number]
const conflict=(item:Resource,dependency:string,why:string)=>new WorkError('teloa/conflict',item.title+'：'+why,{
 reason:'industry-upgrade-definition-dependency',resourceId:item.localId,dependencyId:dependency,
})

/** 核对最终选定的固定工件。准备、凭据和运行授权继续走各自的入口。 */
export async function assertIndustryUpgradeDefinitionDependencies(db:PoolClient,owner:string,market:MarketContentStore,candidate:IndustryDefinitionSource,
 snapshot:IndustryLoadSourceSnapshot&{scope:string},carriedFrom:ReadonlyMap<string,string>,skills:IndustrySkillUpgradePreview,
 workflowOverrides?:ReadonlyMap<string,IndustryWorkflowDefinition>){
 const available=new Map(snapshot.resources.filter(item=>item.available).map(item=>[item.localId,item]))
 const definitions=[...available.values()].filter(item=>isIndustryPackageDefinitionKind(item.kind))
 if(!definitions.length)return
 const contents=new Map<string,ReturnType<typeof readIndustryDefinitionContent>>()
 const manifests=new Map<string,ReturnType<typeof validateManifest>>()
 const fixedContent=async(target:IndustryDefinitionSource)=>{
  let pending=contents.get(target.contentId)
  if(!pending){pending=readIndustryDefinitionContent(market,owner,target,db);contents.set(target.contentId,pending)}
  const content=await pending
  let manifest=manifests.get(content.id)
  if(!manifest){manifest=validateManifest(content.metadata);manifests.set(content.id,manifest)}
  return {content,manifest}
 }
 const artifact=async(target:Parameters<typeof readIndustryDefinitionArtifact>[1])=>{
  const {content,manifest}=await fixedContent(target)
  return {...readIndustryDefinitionArtifact(content,target,manifest),manifest}
 }
 const methods=new Map(skills.items.filter(item=>item.action==='keep').map(item=>[item.localId,item.resourceVersion]))
 const work=new Map<string,IndustryWorkTemplateDefinition>()
 const plans=new Map<string,string>()
 const actions:{item:Resource;definition:ReturnType<typeof readBusinessActionDefinition>}[]=[]
 for(const item of definitions){
  const edited=workflowOverrides?.get(item.localId),pin=item.definitionSource
  const fixed=edited?undefined:await artifact({...item,...(pin??candidate),templateId:snapshot.templateId,scope:snapshot.scope})
  if(isIndustryPackageWorkflowKind(item.kind)){
   const raw=edited??readIndustryWorkflowArtifact(fixed!,snapshot.scope)
   const definition=pin?.resourceId
    ?resolveIndustryWorkflowReferences(raw,fixed!.manifest.resources,(await fixedContent(candidate)).manifest.resources)
    :raw
   if(definition.format==='teloa.work-template/v1'){
    for(const method of definition.skills){
     const selected=available.get(method.id)
     const declared=selected?.title===method.title&&selected.version===method.version
     const retained=methods.get(method.id)
     const compatible=retained===undefined?declared:retained===method.version&&(declared||!!pin||!!edited)
     if(selected?.kind!=='skill'||!compatible)throw conflict(item,method.id,'所选技能版本与工作模板不兼容，请调整两项的采用方式。')
    }
    work.set(item.localId,definition)
   }else{
    plans.set(item.localId,definition.workTemplate)
   }
  }else if(item.kind==='business-action'){
   actions.push({item,definition:readBusinessActionDefinition(fixed!.body)})
  }
 }
 const roleWork=snapshot.relations.filter(link=>link.kind==='role-work'&&available.get(link.from)?.kind==='role'&&available.has(link.to))
 for(const [id,template] of plans){
  const item=available.get(id)!
  if(!work.has(template))throw conflict(item,template,'所选计划依赖的工作模板不可用。')
  if(roleWork.filter(link=>link.to===id).length!==1)throw new WorkError('teloa/conflict',item.title+'：请选择一位负责员工。',
   {reason:'industry-upgrade-plan-employee',resourceId:id})
 }
 const roleSkills=new Set(snapshot.relations.filter(link=>link.kind==='role-skill').map(link=>link.from+':'+link.to))
 for(const link of roleWork){
  const definition=work.get(plans.get(link.to)??link.to)
  for(const skill of definition?.skills??[])if(!roleSkills.has(link.from+':'+skill.id))
   throw conflict(available.get(link.to)!,skill.id,'关联员工缺少此工作所需的技能关系，请调整关联。')
 }
 const holders=await readIndustryConnectorDefinitionSources(db,owner,snapshot.scope,actions.flatMap(({definition:{target}})=>
  target.kind==='execution-tool'&&carriedFrom.has(target.localId)?[carriedFrom.get(target.localId)!]:[]))
 for(const {item,definition} of actions){
  const target=definition.target,template=target.kind==='work-template'?target.localId:target.workTemplate
  if(work.get(template)?.requirements.length!==definition.inputs.length)throw conflict(item,template,'所选动作的输入与工作模板不兼容。')
  if(target.kind!=='execution-tool')continue
  const tool=available.get(target.localId)
  if(tool?.kind!=='execution-tool')throw conflict(item,target.localId,'所选动作依赖的执行工具不可用。')
  const holder=carriedFrom.get(tool.localId),fixed=holder?holders.get(holder)!:{...tool,...(tool.definitionSource??candidate)}
  if(!readIndustryExecutionToolDefinition((await artifact(fixed)).body).tools.some(name=>name===target.tool))
   throw conflict(item,target.localId,'所选执行工具版本缺少动作要求的操作。')
 }
}
