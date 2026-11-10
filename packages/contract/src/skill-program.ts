import {WorkError} from './work-error.ts'
import {applicationFields,readApplicationCall} from './application-access.ts'
import {applicationSkillName} from './application-skill-http.ts'
import {readMarketResourceIdentity} from './market-resource-identity.ts'
import {hash} from 'fast-sha256'
import {readApplicationSkillHttpSource,type ApplicationSkillHttpSource} from './application-skill-http.ts'

export const skillProgramManifestPath='teloa.skill-program.json'
export const skillProgramToolName='teloa_skill_run'
export const skillProgramInputBytes=64*1024
export const skillProgramResultBytes=256*1024
export type SkillProgramOperation={application:string;operation:string}
export type SkillProgramScript={id:string;entry:string;applications:SkillProgramOperation[]}
/** 声明需求，不授予执行许可或应用操作权限；首期只支持平台固定的 Node 运行时。 */
export type SkillProgramManifest={format:'teloa.skill-program/v1';runtime:'node';scripts:SkillProgramScript[]}
const sha=(value:Uint8Array|string)=>Array.from(hash(typeof value==='string'?new TextEncoder().encode(value):value),byte=>byte.toString(16).padStart(2,'0')).join('')
/** 许可固定整个安装，而非某个入口；同一入口可能 import 任意随附文件。 */
export function skillProgramDigest(source:ApplicationSkillHttpSource):string{return sha(JSON.stringify({format:'teloa.skill-execution/v1',source:readApplicationSkillHttpSource(source),runtime:'node'}))}
const invalid=()=>new WorkError('teloa/invalid-input','技能脚本声明或参数不符合受管执行要求。')
export function skillProgramPath(value:unknown):string{
 if(typeof value!=='string'||value.length>200||value.lastIndexOf('/')>149||!/^[-A-Za-z0-9_@./]+$/.test(value)||value.split('/').some(part=>!part||part.length>100||part==='.'||part==='..'||part.startsWith('.teloa-')))throw invalid()
 return value
}
/** 不截断输入或结果；深度与字节数超限时整次拒绝，不改变业务参数。 */
export function skillProgramJson(value:unknown,maxBytes:number):string{
 let nodes=0
 const visit=(item:unknown,depth:number):void=>{
  if(++nodes>32768||depth>32)throw invalid()
  if(item===null||typeof item==='boolean'||typeof item==='string')return
  if(typeof item==='number'){if(!Number.isFinite(item))throw invalid();return}
  if(Array.isArray(item)){for(const part of item)visit(part,depth+1);return}
  if(!item||typeof item!=='object'||![Object.prototype,null].includes(Object.getPrototypeOf(item)))throw invalid()
  for(const part of Object.values(item))visit(part,depth+1)
 }
 visit(value,0)
 const json=JSON.stringify(value);if(new TextEncoder().encode(json).length>maxBytes)throw invalid();return json
}
export function readSkillProgramManifest(input:unknown):SkillProgramManifest{
 const row=applicationFields(input,['format','runtime','scripts'])
 if(row.format!=='teloa.skill-program/v1'||row.runtime!=='node'||!Array.isArray(row.scripts)||!row.scripts.length||row.scripts.length>32)throw invalid()
 const ids=new Set<string>(),scripts=row.scripts.map(value=>{
  const script=applicationFields(value,['id','entry','applications']),id=applicationSkillName(script.id),entry=skillProgramPath(script.entry)
  if(ids.has(id)||!entry.endsWith('.mjs')||!Array.isArray(script.applications)||script.applications.length>32)throw invalid();ids.add(id)
  const seen=new Set<string>(),applications=script.applications.map(value=>{
   const operation=applicationFields(value,['application','operation']),call=readApplicationCall({...operation,parameters:'{}'}),key=call.application+'\0'+call.operation
   const identity=call.application.split('/');if(identity.length!==2)throw invalid();readMarketResourceIdentity({namespace:identity[0],name:identity[1]})
   if(seen.has(key))throw invalid();seen.add(key);return {application:call.application,operation:call.operation}
  })
  return {id,entry,applications}
 })
 return {format:'teloa.skill-program/v1',runtime:'node',scripts}
}
export function readSkillProgramCall(input:unknown){
 const row=applicationFields(input,['skill','script','parameters']);if(typeof row.parameters!=='string'||new TextEncoder().encode(row.parameters).length>skillProgramInputBytes)throw invalid()
 let parameters:unknown;try{parameters=JSON.parse(row.parameters)}catch{throw invalid()}
 if(!parameters||typeof parameters!=='object'||Array.isArray(parameters))throw invalid()
 skillProgramJson(parameters,skillProgramInputBytes)
 return {skill:applicationSkillName(row.skill),script:applicationSkillName(row.script),parameters:parameters as Record<string,unknown>}
}

export type SkillProgramFile={path:string;hash:string;bytes:Uint8Array}
/** 内容校验供安装登记和宿主执行共用；只复制数据，不解释或执行随附代码。 */
export function readSkillProgramBundle(bundleHash:string,input:readonly SkillProgramFile[]):{manifest:SkillProgramManifest;files:SkillProgramFile[]}{
 if(!/^[a-f0-9]{64}$/.test(bundleHash)||!Array.isArray(input)||!input.length||input.length>500)throw invalid()
 const paths=new Set<string>();let total=0
 const files=input.map(file=>{
  if(!file||typeof file!=='object'||Object.keys(file).some(key=>!['path','hash','bytes'].includes(key)))throw invalid()
  const path=skillProgramPath(file.path),portable=path.toLowerCase()
  if(paths.has(portable)||!(file.bytes instanceof Uint8Array)||file.bytes.byteLength>2*1024*1024||(total+=file.bytes.byteLength)>20*1024*1024)throw invalid()
  paths.add(portable);const bytes=Uint8Array.from(file.bytes),hash=sha(bytes);if(hash!==file.hash)throw invalid();return {path,bytes,hash}
 }).sort((a,b)=>a.path<b.path?-1:a.path>b.path?1:0)
 for(const path of paths){const parts=path.split('/');parts.pop();while(parts.length){if(paths.has(parts.join('/')))throw invalid();parts.pop()}}
 if(sha(JSON.stringify(files.map(file=>[file.path,file.hash])))!==bundleHash||!files.some(file=>file.path==='SKILL.md')||files.filter(file=>file.path.split('/').at(-1)==='SKILL.md').length!==1)throw invalid()
 const bytes=files.find(file=>file.path===skillProgramManifestPath)?.bytes
 if(!bytes||bytes.byteLength>64*1024)throw invalid()
 let value:unknown;try{value=JSON.parse(new TextDecoder('utf-8',{fatal:true}).decode(bytes))}catch{throw invalid()}
 const manifest=readSkillProgramManifest(value)
 for(const script of manifest.scripts)if(!files.some(file=>file.path===script.entry))throw invalid()
 return {manifest,files}
}
