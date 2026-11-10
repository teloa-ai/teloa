import {createHash} from 'node:crypto'
import {WorkError,readSkillProgramManifest,readApplicationSkillHttpSource,skillProgramManifestPath,skillProgramPath,type ApplicationSkillHttpSource} from '@teloa/contract'
import type {SkillInstallSourceBundle} from '@teloa/backend'
import type {ProgramFile} from '@teloa/executor'

const digest=(value:Uint8Array|string)=>createHash('sha256').update(value).digest('hex')
const corrupt=()=>new WorkError('teloa/source-unavailable','技能脚本的固定安装内容不完整或已变化。')
/** 从内容存储的完整固定附件取代码，不读取模型提供的目录，不执行安装脚本。 */
export function prepareSkillProgram(source:ApplicationSkillHttpSource,bundle:SkillInstallSourceBundle,scriptId:string){
 const fixed=readApplicationSkillHttpSource(source)
 if(bundle.entryPath!=='SKILL.md'||!Array.isArray(bundle.files)||!bundle.files.length||bundle.files.length>500||bundle.bundleHash!==fixed.bundleHash)throw corrupt()
 const files:ProgramFile[]=[],hashes:{path:string;hash:string}[]=[],paths=new Set<string>();let total=0
 for(const file of bundle.files){
  const path=skillProgramPath(file.path),portable=path.toLowerCase()
  if(paths.has(portable)||!(file.bytes instanceof Uint8Array)||file.bytes.byteLength>2*1024*1024||(total+=file.bytes.byteLength)>20*1024*1024)throw corrupt()
  paths.add(portable);const bytes=Uint8Array.from(file.bytes),hash=digest(bytes);if(hash!==file.hash)throw corrupt()
  hashes.push({path,hash});files.push({path:'skill/'+path,content:bytes})
 }
 for(const path of paths){const parts=path.split('/');parts.pop();while(parts.length){if(paths.has(parts.join('/')))throw corrupt();parts.pop()}}
 hashes.sort((a,b)=>a.path<b.path?-1:a.path>b.path?1:0)
 if(digest(JSON.stringify(hashes.map(file=>[file.path,file.hash])))!==fixed.bundleHash||!files.some(file=>file.path==='skill/SKILL.md')||files.filter(file=>file.path.split('/').at(-1)==='SKILL.md').length!==1)throw corrupt()
 const bytes=files.find(file=>file.path==='skill/'+skillProgramManifestPath)?.content
 if(!bytes)throw new WorkError('teloa/dependency-unavailable','此技能尚未声明受管脚本入口。')
 let manifest:ReturnType<typeof readSkillProgramManifest>
 try{if(bytes.byteLength>64*1024)throw Error();manifest=readSkillProgramManifest(JSON.parse(new TextDecoder('utf-8',{fatal:true}).decode(bytes)))}catch{throw corrupt()}
 for(const item of manifest.scripts)if(!files.some(file=>file.path==='skill/'+item.entry))throw corrupt()
 const script=manifest.scripts.find(item=>item.id===scriptId)
 if(!script)throw new WorkError('teloa/forbidden','此技能未声明所选脚本。')
 // 授权必须覆盖整份附件：脚本可 import 其他随附文件，不能只按入口摘要授权。
 const programDigest=digest(JSON.stringify({format:'teloa.skill-execution/v1',source:fixed,runtime:manifest.runtime}))
 return {ownerId:bundle.ownerId,source:fixed,digest:programDigest,script,files,runtime:manifest.runtime}
}
export type PreparedSkillProgram=ReturnType<typeof prepareSkillProgram>
