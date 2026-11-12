import {localizedMetadata,type LocalizedMetadata} from './localized-metadata.ts'
import {marketResourceIdentityKey,type MarketResourceIdentity} from './market-resource-identity.ts'
import {readScheduleTrigger,type ScheduleTrigger} from './plan-schedule.ts'
import {isRecord} from './resources.ts'
import {WorkError} from './work-error.ts'

export type IndustryWorkSkill={id:string;title:string;version:string}
type WorkTranslations={title?:LocalizedMetadata;description?:LocalizedMetadata;requirements?:LocalizedMetadata[];output?:LocalizedMetadata}
export type IndustryWorkTemplateDefinition={
 format:'teloa.work-template/v1';id:string;version:string;domain:string;title:string;description:string
 requirements:string[];output:string;skills:IndustryWorkSkill[];localized?:WorkTranslations
}
export type IndustryPlanTemplateDefinition={
 format:'teloa.plan/v1';version:string;title:string;workTemplate:string;dataScope:string;trigger:ScheduleTrigger
}
export type IndustryWorkflowDefinition=IndustryWorkTemplateDefinition|IndustryPlanTemplateDefinition

const unavailable=(message:string)=>new WorkError('teloa/source-unavailable',message)
const localId=(value:unknown):value is string=>typeof value==='string'&&/^[a-zA-Z0-9][a-zA-Z0-9-]{0,119}$/.test(value)
const semver=(value:unknown):value is string=>typeof value==='string'&&value.length<=80&&/^\d+\.\d+\.\d+(?:-[0-9A-Za-z.-]+)?(?:\+[0-9A-Za-z.-]+)?$/.test(value)
function text(value:unknown,max:number,message:string){
 if(typeof value!=='string'||!value.trim()||value.length>max)throw unavailable(message)
 return value.trim()
}
function translations(value:unknown,originals:Pick<IndustryWorkTemplateDefinition,'title'|'description'|'requirements'|'output'>):WorkTranslations{
 const invalid=()=>unavailable('工作模板本地化元数据不合法。')
 if(!isRecord(value)||Object.keys(value).some(key=>!['title','description','requirements','output'].includes(key)))throw invalid()
 const result:WorkTranslations={}
 try{
  for(const field of ['title','description','output'] as const)if(value[field]!==undefined){
   const translated=localizedMetadata(value[field])
   if(translated.original!==originals[field])throw invalid()
   result[field]=translated
  }
  if(value.requirements!==undefined){
   if(!Array.isArray(value.requirements)||value.requirements.length!==originals.requirements.length)throw invalid()
   result.requirements=value.requirements.map((item,index)=>{
    const translated=localizedMetadata(item)
    if(translated.original!==originals.requirements[index])throw invalid()
    return translated
   })
  }
 }catch{throw invalid()}
 return result
}

export function readIndustryWorkTemplateDefinition(value:unknown,resource:{id:string;version:string},scope:string):IndustryWorkTemplateDefinition{
 const keys=['format','id','title','version','domain','description','localized','requirements','output','skills']
 if(!isRecord(value)||Object.keys(value).some(key=>!keys.includes(key))||value.format!=='teloa.work-template/v1'||!localId(value.id)||
  value.id!==resource.id||!semver(value.version)||value.version!==resource.version||value.domain!=='general'&&value.domain!==scope||
  !Array.isArray(value.requirements)||value.requirements.length<1||value.requirements.length>100||!Array.isArray(value.skills)||value.skills.length>100)
  throw unavailable('工作模板格式、版本或业务范围不正确。')
 const field=(value:unknown,max:number)=>text(value,max,'工作模板字段不合法。')
 const fields={
  title:field(value.title,120),description:field(value.description,2000),
  requirements:value.requirements.map(item=>field(item,500)),output:field(value.output,2000),
 }
 const skills=value.skills.map(skill=>{
  if(!isRecord(skill)||Object.keys(skill).some(key=>!['id','title','version'].includes(key))||!localId(skill.id)||!semver(skill.version))
   throw unavailable('工作模板技能声明不合法。')
  return {id:skill.id,title:field(skill.title,120),version:skill.version}
 })
 return {format:value.format,id:value.id,version:value.version,domain:value.domain,...fields,skills,
  ...(value.localized===undefined?{}:{localized:translations(value.localized,fields)})}
}

export function readIndustryPlanTemplateDefinition(value:unknown,version:string):IndustryPlanTemplateDefinition{
 const keys=['format','version','title','workTemplate','dataScope','trigger']
 if(!isRecord(value)||Object.keys(value).length!==keys.length||Object.keys(value).some(key=>!keys.includes(key))||
  value.format!=='teloa.plan/v1'||value.version!==version||!localId(value.workTemplate))throw unavailable('持续计划格式或版本不正确。')
 let trigger:ScheduleTrigger
 try{trigger=readScheduleTrigger(value.trigger)}catch{throw unavailable('持续计划日程不合法。')}
 const field=(input:unknown,max:number)=>text(input,max,'持续计划文本字段不合法。')
 return {format:value.format,version,title:field(value.title,120),workTemplate:value.workTemplate,dataScope:field(value.dataScope,8000),trigger}
}

/** 目录和编辑请求共用格式检查。实际编号、版本及范围由采用服务与当前来源复核。 */
export function readIndustryWorkflowDefinition(value:unknown):IndustryWorkflowDefinition{
 if(isRecord(value)&&semver(value.version)){
  if(value.format==='teloa.plan/v1')return readIndustryPlanTemplateDefinition(value,value.version)
  if(value.format==='teloa.work-template/v1'&&localId(value.id)&&typeof value.domain==='string'&&/^[a-zA-Z0-9_-]{1,128}$/.test(value.domain))
   return readIndustryWorkTemplateDefinition(value,{id:value.id,version:value.version},value.domain)
 }
 throw unavailable('请选择有效的任务模板或自动化定义。')
}

type WorkflowResource={id:string;kind:string;identity?:MarketResourceIdentity}

/** 发布包内的编号只在该包内有意义。跨包采用时按稳定资源身份找到业务内编号。 */
export function resolveIndustryWorkflowReferences(
 definition:IndustryWorkflowDefinition,release:readonly WorkflowResource[],target:readonly WorkflowResource[],
):IndustryWorkflowDefinition{
 const resolve=(id:string,kind:'skill'|'work-template')=>{
  const declared=release.find(item=>item.id===id&&item.kind===kind)
  const identity=declared?.identity&&marketResourceIdentityKey(declared.identity)
  const matches=identity?target.filter(item=>item.kind===kind&&item.identity&&marketResourceIdentityKey(item.identity)===identity):[]
  if(matches.length!==1)throw new WorkError('teloa/conflict','所选发行引用的依赖在当前包中没有唯一对应项。',{dependencyId:id})
  return matches[0]!.id
 }
 return definition.format==='teloa.plan/v1'
  ?{...definition,workTemplate:resolve(definition.workTemplate,'work-template')}
  :{...definition,skills:definition.skills.map(skill=>({...skill,id:resolve(skill.id,'skill')}))}
}
