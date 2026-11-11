import {sha256Digest} from '@teloa/contract'
import {industryResourceModelDependencies} from '@teloa/contract'
import type {IndustryLoadApi} from './industry-load-api.ts'
import {readIndustryFiles} from './industry-directory.ts'
import {isIndustryManifest} from './industry-manifest.ts'
import type {MarketContentApi} from './market-content-api.ts'
import type {MarketItem} from './market-preview.ts'
import type {ShareSkillSource} from './share-package-plan.ts'
import type {SkillInstallApi,SkillInstallationRecord,SkillInstallPreview} from './skill-install-api.ts'

type Ports={skills:Pick<SkillInstallApi,'list'|'preview'>&Partial<Pick<SkillInstallApi,'observe'>>;contents:Pick<MarketContentApi,'hydrate'>;loads:Pick<IndustryLoadApi,'get'>}
export type ShareSkillSelection={installationId:string}
export type CompleteBusinessSkillTarget={names:readonly string[];items:readonly {loadId:string;itemInstanceId:string;localId:string;name?:string}[]}
const unavailable=()=>Object.assign(Error('The installed skill’s fixed sharing source is unavailable.'),{code:'teloa/source-unavailable'})
const stable=(value:unknown):string=>JSON.stringify(value&&typeof value==='object'?Array.isArray(value)?value.map(item=>JSON.parse(stable(item))):Object.fromEntries(Object.entries(value).sort(([a],[b])=>a<b?-1:a>b?1:0).map(([key,item])=>[key,JSON.parse(stable(item))])):value)
const digest=async(value:string)=>Array.from(new Uint8Array(await sha256Digest(new TextEncoder().encode(value))),byte=>byte.toString(16).padStart(2,'0')).join('')
/** SKILL.md 可自行声明单行许可；仅读取首个 frontmatter，不从正文、重复键或复杂 YAML 猜测许可。 */
function frontmatterLicense(text:string):string|undefined{
 const header=/^\uFEFF?---\r?\n([\s\S]*?)\r?\n---(?:\r?\n|$)/.exec(text)?.[1]
 const lines=header?.split(/\r?\n/).filter(line=>/^license:/.test(line))??[]
 if(lines.length!==1)return
 const match=/^license:[ \t]*(?:"([^"\r\n]+)"|'([^'\r\n]+)'|([A-Za-z0-9][A-Za-z0-9 .+()-]*))[ \t]*$/.exec(lines[0]!)
 const value=(match?.[1]??match?.[2]??match?.[3])?.trim()
 return value&&value.length<=200?value:undefined
}
async function staticSource(record:SkillInstallationRecord,item:MarketItem,entry:string,original:NonNullable<MarketItem['packageContent']>['files'],preview:SkillInstallPreview):Promise<Pick<ShareSkillSource,'text'|'files'|'license'|'publisher'>>{
 const folder=entry.includes('/')?entry.slice(0,entry.lastIndexOf('/')+1):''
 if(entry.slice(folder.length)!=='SKILL.md'||!original.length||original.filter(file=>file.path.split('/').at(-1)==='SKILL.md').length!==1||original.some(file=>!file.path.startsWith(folder)))throw unavailable()
 const files=await readIndustryFiles(original.map(file=>({path:file.path.slice(folder.length),size:file.bytes.length,read:async()=>file.bytes})))
 if(files.some(file=>file.hash!==original.find(old=>old.path===folder+file.path)?.hash))throw unavailable()
 const bundleHash=await digest(JSON.stringify(files.map(file=>[file.path,file.hash])))
 if(stable(preview.source)!==stable(record.source)||bundleHash!==record.bundleHash||preview.bundleHash!==record.bundleHash||stable(preview.native)!==stable(record.native)||preview.trustHash!==record.trustHash||stable(preview.files)!==stable(files.map(file=>({path:file.path,hash:file.hash,size:file.bytes.length}))))throw unavailable()
 // ignoreBOM 保留原文件里的 BOM；致命 UTF-8 校验防止替换字符改变原始字节。
 let texts:{path:string;text:string}[]
 try{texts=files.map(file=>({path:file.path,text:new TextDecoder('utf-8',{fatal:true,ignoreBOM:true}).decode(file.bytes)}))}catch{throw unavailable()}
 const text=texts.find(file=>file.path==='SKILL.md')!.text
 const trust=item.trust
 const license=trust?.license.status==='declared'?trust.license.value.trim():frontmatterLicense(text)
 if(!license)return {}
 return {text,files:texts,license,...(trust?.publisher?{publisher:trust.publisher}:{})}
}
async function industrySource(record:SkillInstallationRecord,ports:Ports,includePublicFiles:boolean):Promise<Partial<ShareSkillSource>>{
 const source=record.source
 if(source.kind==='atomic')throw unavailable()
 const load=await ports.loads.get(source.loadId),mapped=load.items.find(item=>item.instanceId===source.itemInstanceId)
 if(load.id!==source.loadId||load.ownerId!==record.ownerId||load.contentId!==source.contentId||load.contentHash!==source.contentHash||mapped?.kind!=='skill'||mapped.localId!==source.resourceId||mapped.version!==source.resourceVersion)throw unavailable()
 if(source.kind==='industry-public'){
  if(!includePublicFiles)return {publicId:source.sourceResourceId,version:source.sourceResourceVersion,...industryResourceModelDependencies('skill',mapped.modelDependencies)}
  return atomicSource(record,ports,{contentId:source.sourceContentId,contentHash:source.sourceContentHash,resourceId:source.sourceResourceId,resourceVersion:source.sourceResourceVersion},{kind:'industry',loadId:source.loadId,itemInstanceId:source.itemInstanceId})
 }
 const item=await ports.contents.hydrate({kind:'bundle',contentStorage:{contentId:source.contentId,createdAt:record.createdAt,loaded:true}} as MarketItem)
 const content=item.packageContent,manifest=item.manifest
 if(item.contentStorage?.contentId!==source.contentId||!content||content.hash!==source.contentHash||!isIndustryManifest(manifest)||manifest.id!==load.templateId||manifest.version!==load.templateVersion)throw unavailable()
 const resource=manifest.resources.find(row=>row.id===source.resourceId)
 if(resource?.kind!=='skill'||resource.version!==source.resourceVersion||resource.source.kind!=='local')throw unavailable()
 const metadata={...(resource.identity?{identity:resource.identity}:{}),...industryResourceModelDependencies('skill',resource.modelDependencies)}
 const preview=await ports.skills.preview({kind:'industry',loadId:source.loadId,itemInstanceId:source.itemInstanceId})
 const root=content.manifestPath.includes('/')?content.manifestPath.slice(0,content.manifestPath.lastIndexOf('/')+1):'',entry=root+resource.source.path,folder=entry.includes('/')?entry.slice(0,entry.lastIndexOf('/')+1):''
 const original=content.files.filter(file=>file.path.startsWith(folder))
 return {...metadata,...await staticSource(record,item,entry,original,preview)}
}
async function selectedSkill(name:string,records:readonly SkillInstallationRecord[],ports:Ports){
 const candidates=records.filter(row=>row.native.name===name&&row.state==='installed')
 if(!ports.skills.observe){if(candidates.length>1)throw unavailable();return candidates[0]}
 const observed=await Promise.all(candidates.map(async row=>({row,value:await ports.skills.observe!(row.id)})))
 const available=observed.filter(({row,value})=>value.installationId===row.id&&value.state==='available'&&value.current?.name===name&&value.current.bodyHash===row.native.bodyHash)
 if(available.length>1||candidates.length&&!available.length)throw unavailable()
 return available[0]?.row
}
async function shareInstallation(record:SkillInstallationRecord,ports:Ports,includePublicFiles=false):Promise<ShareSkillSource>{
 const base={name:record.native.name,title:record.native.name,resourceId:record.source.resourceId,version:record.source.resourceVersion}
 if(record.source.kind!=='atomic')return {...base,...await industrySource(record,ports,includePublicFiles)}
 return {...base,...await atomicSource(record,ports,record.source,{kind:'atomic',contentId:record.source.contentId})}
}
async function atomicSource(record:SkillInstallationRecord,ports:Ports,source:Pick<SkillInstallationRecord['source'],'contentId'|'contentHash'|'resourceId'|'resourceVersion'>,input:Parameters<SkillInstallApi['preview']>[0]){
 const item=await ports.contents.hydrate({kind:'skill',contentStorage:{contentId:source.contentId,createdAt:record.createdAt,loaded:true}} as MarketItem),content=item.atomicSkill
 if(item.contentStorage?.contentId!==source.contentId||!content||content.hash!==source.contentHash||content.id!==source.resourceId||content.version!==source.resourceVersion)throw unavailable()
 const preview=await ports.skills.preview(input)
 return {version:content.version,...(content.identity?{identity:content.identity}:{}),...await staticSource(record,item,content.entryPath,content.files,preview),...industryResourceModelDependencies('skill',content.modelDependencies)}
}
/** 分享按员工绑定的原生名读取本人安装来源；只返回许可允许的静态内容。 */
export async function resolveTemplateShareSkills(names:readonly string[],ports:Ports,selection?:ShareSkillSelection):Promise<ShareSkillSource[]>{
 if(selection&&names.length!==1)throw unavailable()
 const listed=await ports.skills.list()
 return Promise.all(names.map(async name=>{
  const record=selection?listed.items.find(row=>row.id===selection.installationId):await selectedSkill(name,listed.items,ports)
  if(selection&&(!record||record.native.name!==name||record.state!=='installed'))throw unavailable()
  return record?shareInstallation(record,ports):{name}
 }))
}

/** 同一团队内复用安装目录和固定正文读取。包内使用方按采用项选版，手动绑定沿本人全局选版。 */
export async function resolveCompleteBusinessShareSkills(targets:readonly CompleteBusinessSkillTarget[],ports:Ports):Promise<ShareSkillSource[][]>{
 if(targets.every(target=>!target.names.length))return targets.map(()=>[])
 const listed=await ports.skills.list(),records=new Map(listed.items.map(row=>[row.id,row]))
 const usages=new Map(listed.usages.map(row=>[row.loadId+'\0'+row.itemInstanceId,row.installationId]))
 const global=new Map<string,ReturnType<typeof selectedSkill>>(),fixed=new Map<string,ReturnType<typeof shareInstallation>>()
 return Promise.all(targets.map(target=>{
  const items=target.items.map(item=>({...item,record:records.get(usages.get(item.loadId+'\0'+item.itemInstanceId)??'')}))
  return Promise.all(target.names.map(async name=>{
   const matches=items.filter(item=>item.name===name||item.record?.native.name===name)
   const first=matches[0],installation=first?.record
   if(first&&(!installation||installation.state!=='installed'||installation.native.name!==name||matches.some(item=>item.record?.id!==installation.id)))throw unavailable()
   if(!first&&items.some(item=>!item.record&&!item.name))throw unavailable()
   if(!first&&!global.has(name))global.set(name,selectedSkill(name,listed.items,ports))
   const record=installation??await global.get(name)
   if(!record)throw unavailable()
   if(!fixed.has(record.id))fixed.set(record.id,shareInstallation(record,ports,true))
   const {resourceId:_originId,...source}=await fixed.get(record.id)!
   return {...source,...(first?{resourceId:first.localId}:{})}
  }))
 }))
}
