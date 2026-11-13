import {WorkError,readSkillProgramBundle,readApplicationSkillHttpSource,skillProgramManifestPath,skillProgramDigest,type ApplicationSkillHttpSource} from '@teloa/contract'
import {isDeepStrictEqual} from 'node:util'
import type {SkillInstallSourceBundle,SkillInstallation,SkillInstallSourceInput} from '@teloa/backend'

const corrupt=()=>new WorkError('teloa/source-unavailable','技能脚本的固定安装内容不完整或已变化。')
/** 从内容存储的完整固定附件取代码，不读取模型提供的目录，不执行安装脚本。 */
export function prepareSkillProgram(source:ApplicationSkillHttpSource,bundle:SkillInstallSourceBundle,scriptId:string){
 const fixed=readApplicationSkillHttpSource(source)
 if(bundle.entryPath!=='SKILL.md'||!Array.isArray(bundle.files)||bundle.bundleHash!==fixed.bundleHash)throw corrupt()
 if(!bundle.files.some(file=>file.path===skillProgramManifestPath))throw new WorkError('teloa/dependency-unavailable','此技能尚未声明受管脚本入口。')
 let checked:ReturnType<typeof readSkillProgramBundle>;try{checked=readSkillProgramBundle(fixed.bundleHash,bundle.files)}catch{throw corrupt()}
 const script=checked.manifest.scripts.find(item=>item.id===scriptId)
 if(!script)throw new WorkError('teloa/forbidden','此技能未声明所选脚本。')
 return {ownerId:bundle.ownerId,source:fixed,digest:skillProgramDigest(fixed),script,files:checked.files.map(file=>({path:'skill/'+file.path,content:file.bytes})),runtime:checked.manifest.runtime}
}
export type PreparedSkillProgram=ReturnType<typeof prepareSkillProgram>
export async function loadSkillProgram(owner:string,source:ApplicationSkillHttpSource,script:string,ports:{getInstallation:(id:string)=>Promise<SkillInstallation>;readSource:(source:SkillInstallSourceInput)=>Promise<SkillInstallSourceBundle>;readInstalledSource?:(source:SkillInstallation['source'])=>Promise<SkillInstallSourceBundle>},signal:AbortSignal):Promise<PreparedSkillProgram>{
 signal.throwIfAborted();const installed=await ports.getInstallation(source.installationId)
 if(installed.ownerId!==owner||installed.native.name!==source.skill||installed.bundleHash!==source.bundleHash||installed.state!=='installed'||!installed.native.modelInvocable)throw corrupt()
 const origin=installed.source,input:SkillInstallSourceInput=origin.kind==='atomic'?{kind:'atomic',contentId:origin.contentId}:{kind:'industry',loadId:origin.loadId,itemInstanceId:origin.itemInstanceId}
 const bundle=await (ports.readInstalledSource?.(origin)??ports.readSource(input));signal.throwIfAborted()
 if(bundle.ownerId!==owner||!isDeepStrictEqual(bundle.source,origin)||bundle.trustHash!==installed.trustHash||!isDeepStrictEqual(bundle.trust??null,installed.trust??null)||bundle.trust?.signature.status==='invalid'||bundle.trust?.review.conclusion==='rejected')throw corrupt()
 // 脚本从固定内容存储取完整附件，不执行受管目录里的宿主文件。
 return prepareSkillProgram(source,bundle,script)
}
