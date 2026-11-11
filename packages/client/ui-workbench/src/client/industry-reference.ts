import {sha256Digest,marketResourceIdentityKey} from '@teloa/contract'
import {isIndustryManifest} from './industry-manifest.ts'
import type { IndustryContent } from './industry-directory.ts'
import { inspectIndustryContent, industrySkillPreviewMessage, type IndustryInspection } from './industry-content.ts'
import type { IndustryResourceKind } from './industry-manifest.ts'
import type { MarketItem } from './market-preview.ts'
import {canonicalMarketItemId,mergeMarketItems,sameMarketItem} from './market-item-identity.ts'
export type IndustryReferenceChoice={resourceId:string;sourceContentId?:string;sourceItemId:string;sourceResourceId:string;sourceHash:string}
export type ResolvedIndustryReference=IndustryReferenceChoice&{sourceKind?:'atomic-skill';kind:IndustryResourceKind;version:string;inspection:IndustryInspection;sourcePath:string;sourceFiles:IndustryContent['files']}

export async function prepareIndustryReferenceCandidates(item:MarketItem,items:readonly MarketItem[],hydrate:(item:MarketItem)=>Promise<MarketItem>):Promise<MarketItem[]>{
 const manifest=item.manifest
 if(!isIndustryManifest(manifest))throw Error('请先读取完整 v2/v3 行业模板。')
 const references=manifest.resources.filter(resource=>resource.source.kind==='public')
 if(references.some(resource=>!['skill','business-configuration','application'].includes(resource.kind)))throw Error('当前支持公共技能、应用和业务看板引用。')
 if(!references.length)return [...items]
 const hydrated=await Promise.all(items.map(candidate=>(candidate.kind==='skill'||references.some(row=>row.kind!=='skill')&&isIndustryManifest(candidate.manifest))&&candidate.contentStorage&&!candidate.contentStorage.loaded?hydrate(candidate):Promise.resolve(candidate)))
 return mergeMarketItems([],hydrated)
}
const referenceSourceId=(source:MarketItem,kind:IndustryResourceKind)=>kind==='business-configuration'||kind==='application'?'directory-'+(source.packageContent?.baseHash??source.packageContent?.hash):canonicalMarketItemId(source)

/** 本地 MCP 依赖锁和 Skill 附件与入口一起固定，组合导出需要这些文件才能重新导入。 */
export function industryReferenceFiles(inspection:IndustryInspection,sourcePath:string,files:IndustryContent['files']){
 const folder=sourcePath.slice(0,sourcePath.lastIndexOf('/')+1)
 const definition=inspection.definition,capabilities=definition?.kind==='application'?definition.definition.capabilities:undefined
 const lock=capabilities?.kind==='mcp'&&capabilities.transport==='stdio'?capabilities.program.dependencyLock:undefined
 const lockPath=lock?folder+lock.path:undefined
 if(lock&&!files.some(file=>file.path===lockPath&&file.hash===lock.sha256))throw Error('引用应用缺少与固定摘要一致的本地程序依赖锁。')
 return files.filter(file=>file.path===sourcePath||file.path===lockPath||definition?.kind==='skill'&&file.path.startsWith(folder))
}

export function referenceCandidates(item:MarketItem,items:readonly MarketItem[],resourceId:string):IndustryReferenceChoice[]{
 const manifest=isIndustryManifest(item.manifest)?item.manifest:undefined
 const target=manifest?.resources.find(row=>row.id===resourceId)
 if(!manifest||target?.source.kind!=='public'||['plan','plugin'].includes(target.kind))return []
 const reference=target.source
 return items.flatMap(source=>{
  if(source.atomicSkill){
   const skill=source.atomicSkill
   return target.kind==='skill'&&source.contentStorage?.contentId&&skill.id===reference.id&&skill.version===reference.version?[{resourceId,sourceContentId:source.contentStorage.contentId,sourceItemId:canonicalMarketItemId(source),sourceResourceId:skill.id,sourceHash:skill.hash}]:[]
  }
  if(sameMarketItem(source,item)||!isIndustryManifest(source.manifest)||!source.packageContent)return []
  const resource=source.manifest.resources.find(row=>row.id===reference.id&&row.kind===target.kind&&row.version===reference.version&&row.source.kind==='local')
  if(!resource||target.identity&&(!resource.identity||marketResourceIdentityKey(resource.identity)!==marketResourceIdentityKey(target.identity)))return []
  const inspection=inspectIndustryContent(source.manifest,source.packageContent).find(row=>row.id===resource.id)
  if(!inspection||!['parsed','pending'].includes(inspection.state))return []
  if(inspection.definition?.kind==='work-template'&&inspection.definition.manifest.domain!=='general'&&inspection.definition.manifest.domain!==manifest.scope)return []
  if(inspection.definition?.kind==='business-configuration'&&inspection.definition.definition.configuration.scope!=='template'&&inspection.definition.definition.configuration.scope!==manifest.scope)return []
  if(['business-configuration','application'].includes(target.kind)&&(!source.contentStorage?.contentId||source.manifest.resources.some(row=>row.source.kind==='public')||source.packageContent.resolved?.length))return []
  return [{resourceId,...(source.contentStorage?.contentId?{sourceContentId:source.contentStorage.contentId}:{}),sourceItemId:referenceSourceId(source,target.kind),sourceResourceId:resource.id,sourceHash:source.packageContent.hash}]
 })
}

/** 用户明确选择已取得的内容；不会扩大来源可见范围或共享原凭据。 */
export async function resolveIndustryReferences(item:MarketItem,items:readonly MarketItem[],choices:readonly IndustryReferenceChoice[]):Promise<MarketItem>{
 const manifest=item.manifest,content=item.packageContent
 if(!isIndustryManifest(manifest)||!content)throw Error('请先读取行业目录。')
 if(new Set(choices.map(row=>row.resourceId)).size!==choices.length)throw Error('公共引用选择重复。')
 const resolved:ResolvedIndustryReference[]=choices.map((choice):ResolvedIndustryReference=>{
  const match=referenceCandidates(item,items,choice.resourceId).find(row=>row.sourceContentId===choice.sourceContentId&&row.sourceItemId===choice.sourceItemId&&row.sourceResourceId===choice.sourceResourceId&&row.sourceHash===choice.sourceHash)
  if(!match)throw Error('引用来源不存在、版本不匹配或内容已变化，请重新选择。')
  const target=manifest.resources.find(row=>row.id===choice.resourceId)!
  const sources=items.filter(row=>match.sourceContentId!==undefined?row.contentStorage?.contentId===match.sourceContentId&&referenceSourceId(row,target.kind)===match.sourceItemId:!row.contentStorage&&referenceSourceId(row,target.kind)===match.sourceItemId)
  if(sources.length!==1)throw Error('引用来源不唯一或固定内容已变化，请重新选择。')
  const source=sources[0]!
  if(source.atomicSkill){
   const skill=source.atomicSkill,root=skill.entryPath.slice(0,skill.entryPath.lastIndexOf('/')+1)
   const inspection:IndustryInspection={id:skill.id,state:'pending',message:industrySkillPreviewMessage,definition:{kind:'skill',text:skill.text,files:skill.files.map(file=>({path:file.path.slice(root.length),hash:file.hash,size:file.bytes.length}))}}
   return {...match,sourceKind:'atomic-skill',kind:'skill',version:skill.version,inspection,sourcePath:skill.entryPath,sourceFiles:structuredClone(skill.files)}
  }
  if(!isIndustryManifest(source.manifest)||!source.packageContent)throw Error('引用来源尚未读取。')
  const inspection=inspectIndustryContent(source.manifest,source.packageContent).find(row=>row.id===match.sourceResourceId)!
  const sourceResource=source.manifest.resources.find(row=>row.id===match.sourceResourceId)!
  if(sourceResource.source.kind!=='local')throw Error('引用必须有实际本地内容。')
  const root=source.packageContent.manifestPath.includes('/')?source.packageContent.manifestPath.slice(0,source.packageContent.manifestPath.lastIndexOf('/')+1):''
  const sourcePath=root+sourceResource.source.path
  const sourceFiles=industryReferenceFiles(inspection,sourcePath,source.packageContent.files)
  return {...match,kind:target.kind,version:target.version,inspection:structuredClone(inspection),sourcePath,sourceFiles:structuredClone(sourceFiles)}
 }).sort((a,b)=>a.resourceId<b.resourceId?-1:a.resourceId>b.resourceId?1:0)
 const baseHash=content.baseHash||content.hash
 const identity=JSON.stringify([baseHash,resolved.map(({resourceId,sourceItemId,sourceResourceId,sourceHash})=>[resourceId,sourceItemId,sourceResourceId,sourceHash])])
 const hash=resolved.length?Array.from(new Uint8Array(await sha256Digest(new TextEncoder().encode(identity))),byte=>byte.toString(16).padStart(2,'0')).join(''):baseHash
 return {...item,id:resolved.length?'resolved-'+hash:'directory-'+baseHash,packageContent:{...content,baseHash,hash,resolved,resources:content.resources.map(row=>{
  const resource=manifest.resources.find(resource=>resource.id===row.id)!
  return resource.source.kind==='public'?{...row,state:resolved.some(ref=>ref.resourceId===row.id)?'available':'unresolved'}:row
 })},compatibility:'引用选择与内容版本已固定；未安装或获得运行权限。'}
}
