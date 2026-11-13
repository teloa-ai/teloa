import {createHash} from 'node:crypto'
import {readIndustrySkillUsage,readSkillAvailability,type SkillAdoptionService,type SkillInstallation,type SkillInstallSource,type SkillInstallationFilesPort,type SkillRestorationVerification,type TaskRunSkillDatabase} from '@teloa/backend'
import {WorkError,isRecord,readSkillAdoptionSource,readSkillAdoptionCommand,readSkillAdoptionState,readSkillAdoptionPreview,readSkillAdoptionReceipt,skillAdoptionCanonical as stable,type SkillAdoptionPreview,type SkillAdoptionReceipt} from '@teloa/contract'

export const skillAdoptionEndpoints=['skill-adoptions/directory','skill-adoptions/preview','skill-adoptions/change','skill-adoptions/history'] as const
type Ports=Pick<SkillAdoptionService,'directory'|'preview'|'change'|'history'>
type FixedSkillReader=Pick<SkillInstallSource,'read'|'assertModelsReady'>&Partial<Pick<SkillInstallSource,'readInstalled'>>
const bad=()=>new WorkError('teloa/invalid-host-response','团队技能采用返回身份或摘要不一致。')
const digest=(v:unknown)=>createHash('sha256').update(stable(v)).digest('hex')
/** 新采用核对当前固定来源及信任说明；读取历史回执不执行此检查。 */
export function verifySkillAdoptionTarget(owner:string,installation:SkillInstallation,reader:FixedSkillReader,files:Pick<SkillInstallationFilesPort,'verify'>):Promise<void>
export function verifySkillAdoptionTarget(owner:string,installation:SkillInstallation,reader:FixedSkillReader,files:Pick<SkillInstallationFilesPort,'verify'>,options:SkillRestorationVerification|undefined):Promise<void|{modelsReady:boolean}>
export async function verifySkillAdoptionTarget(owner:string,installation:SkillInstallation,reader:FixedSkillReader,files:Pick<SkillInstallationFilesPort,'verify'>,options?:SkillRestorationVerification):Promise<void|{modelsReady:boolean}>{
 const source=installation.source,bundle=await (reader.readInstalled?.(owner,source)??reader.read(owner,source.kind==='atomic'?{kind:'atomic',contentId:source.contentId}:{kind:'industry',loadId:source.loadId,itemInstanceId:source.itemInstanceId}))
 if(installation.ownerId!==owner||installation.state!=='installed'||bundle.ownerId!==owner||bundle.entryPath!=='SKILL.md'||stable(bundle.source)!==stable(source)||bundle.bundleHash!==installation.bundleHash)throw new WorkError('teloa/storage-corrupt','采用来源与固定安装不一致。')
 if(bundle.trustHash!==installation.trustHash||stable(bundle.trust??null)!==stable(installation.trust??null)||bundle.trust?.signature.status==='invalid'||bundle.trust?.review.conclusion==='rejected')throw new WorkError('teloa/source-unavailable','目标安装的来源信任说明已变化或不可用，请重新核对来源。')
 let modelsReady=true
 try{await reader.assertModelsReady(owner,source)}catch(error){if(!options?.allowUnavailableModels||!(error instanceof WorkError)||error.code!=='teloa/dependency-unavailable')throw error;modelsReady=false}
 await files.verify(installation.id,bundle,installation.native)
 if(options)return {modelsReady}
}

/** 核对团队准备页的实际采用。默认工作区的同名选择不决定这份安装是否就绪。 */
export async function observeTeamSkillAdoption(db:TaskRunSkillDatabase,owner:string,loadId:string,itemInstanceId:string,installationId:string,reader:SkillInstallSource,files:Pick<SkillInstallationFilesPort,'verify'>){
 const found=await db.query(`select 1 from teloa_industry_loads l
  join teloa_industry_load_items i on i.load_id=l.id and i.local_id=l.standalone_resource_id
  where l.owner_id=$1 and l.id=$2 and l.status='active' and i.instance_id=$3 and i.kind='skill' and i.status='pending-adapter'
  for share of l,i`,[owner,loadId,itemInstanceId])
 if(!found.rowCount)throw new WorkError('teloa/version-conflict','团队技能采用已变化，请重新读取。')
 const installation=await readIndustrySkillUsage(db,owner,loadId,itemInstanceId)
 if(installation?.id!==installationId)throw new WorkError('teloa/version-conflict','团队技能采用已变化，请重新读取。')
 if((await readSkillAvailability(db,owner,installationId)).availability==='disabled')return {state:'disabled',current:null}
 await verifySkillAdoptionTarget(owner,installation,reader,files)
 return {state:'available',current:installation.native}
}
function targetInput(value:unknown):{targetInstallationId:string}{if(!isRecord(value)||Object.keys(value).length!==1||typeof value.targetInstallationId!=='string'||!/^[a-f0-9]{8}-[a-f0-9]{4}-[1-8][a-f0-9]{3}-[89ab][a-f0-9]{3}-[a-f0-9]{12}$/.test(value.targetInstallationId))throw new WorkError('teloa/invalid-input','需要有效的目标技能安装身份。');return {targetInstallationId:value.targetInstallationId}}
function preview(value:unknown,owner:string):SkillAdoptionPreview{try{const p=readSkillAdoptionPreview(value),{impactDigest,...body}=p;if(p.ownerId!==owner||digest(body)!==impactDigest)throw bad();return p}catch{throw bad()}}
function receipt(value:unknown,owner:string):SkillAdoptionReceipt{try{const r=readSkillAdoptionReceipt(value);preview(r.preview,owner);if(r.ownerId!==owner)throw bad();return r}catch{throw bad()}}
export function createSkillAdoptionHandler(owner:string,get:()=>Promise<Ports>){return async(endpoint:string,payload:unknown)=>{
 if(!(skillAdoptionEndpoints as readonly string[]).includes(endpoint))throw new WorkError('teloa/not-found','未提供此团队技能采用接口。')
 if(endpoint==='skill-adoptions/directory'||endpoint==='skill-adoptions/history'){
  const input=targetInput(payload),service=await get(),response=endpoint==='skill-adoptions/directory'?await service.directory(owner,input):await service.history(owner,input)
  if(!isRecord(response)||Object.keys(response).length!==1||!Array.isArray(response.items)||response.items.length>(endpoint.endsWith('/history')?20:100))throw bad()
  try{return {items:response.items.map(value=>endpoint.endsWith('/directory')?readSkillAdoptionState(value):receipt(value,owner))}}catch{throw bad()}
 }
 if(endpoint==='skill-adoptions/preview'){
  if(!isRecord(payload)||Object.keys(payload).length!==1||!Object.hasOwn(payload,'source'))throw new WorkError('teloa/invalid-input','需要明确的团队技能采用范围。')
  const source=readSkillAdoptionSource(payload.source),result=preview(await(await get()).preview(owner,{source}),owner);if(stable(result.source)!==stable(source))throw bad();return result
 }
 const command=readSkillAdoptionCommand(payload),result=receipt(await(await get()).change(owner,command),owner)
 if(result.requestId!==command.requestId||stable(result.preview.source)!==stable(command.source)||result.preview.impactDigest!==command.expectedImpactDigest)throw bad()
 return result
}}
