import {WorkError,readSkillProgramBundle,readApplicationSkillHttpSource,skillProgramManifestPath,skillProgramDigest,type ApplicationSkillHttpSource} from '@teloa/contract'
import type {SkillInstallSourceBundle} from '@teloa/backend'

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
