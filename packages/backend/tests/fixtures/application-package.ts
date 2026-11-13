import {createHash} from 'node:crypto'
import {applicationHttpSignatureAdapter,marketCatalogTreeHash,type ApplicationCliOperation,type ApplicationDefinition} from '@teloa/contract'
import type {OfficialCatalogSnapshot} from '../../src/market/official-catalog.ts'

export const applicationDefinition=(kind:'http'|'mcp'='http'):ApplicationDefinition=>({
 format:'teloa.application/v1',identity:{namespace:'example.apps',name:kind==='http'?'logs':'remote'},version:'1.0.0',title:kind==='http'?'日志搜索':'远程工具',description:'应用仅声明能力，调用身份由平台配置。',authentication:{kind:'bearer'},
 capabilities:kind==='mcp'?{kind:'mcp',transport:'http',discovery:'per-identity',requiredTools:[]}:{kind:'http',restrictedHttp:true,operations:[{id:'search',title:'搜索日志',description:'在授权范围内搜索已有记录',effect:'read',method:'POST',path:'/search',parameters:[{name:'query',title:'搜索条件',type:'string',required:true,in:'json',target:'query'}]}]},
 companionSkills:kind==='http'?[{identity:{namespace:'example.skills',name:'investigate'},version:'2.0.0'}]:[],
})
export function applicationPackage(options:{mcp?:boolean;stdio?:boolean;cli?:ApplicationCliOperation[];oauth?:boolean;signed?:boolean;namespace?:string;packageId?:string;packageVersion?:string;skill?:boolean}={}){
 const definition=applicationDefinition(options.mcp||options.stdio||options.cli?'mcp':'http');if(options.namespace)definition.identity.namespace=options.namespace
 if(options.oauth)definition.authentication={kind:'oauth2',scopes:['logs.read']}
 if(options.signed)definition.authentication={kind:'adapter',adapter:applicationHttpSignatureAdapter}
 let packageLock:string|undefined
 if(options.stdio||options.cli){
  const integrity='sha512-'+Buffer.alloc(64).toString('base64'),pkg='@example/logs-mcp',version='1.2.3'
  packageLock=JSON.stringify({name:'teloa-application',version:'1.0.0',lockfileVersion:3,packages:{'':{name:'teloa-application',version:'1.0.0',dependencies:{[pkg]:version}},['node_modules/'+pkg]:{version,integrity,resolved:'https://registry.npmjs.org/@example/logs-mcp/-/logs-mcp-1.2.3.tgz'}}})
  definition.identity.name='local';definition.title='本地日志工具'
  const program={runtime:'node' as const,package:pkg,version,integrity,bin:'dist/server.js',args:options.cli?[]:['--stdio'],dependencyLock:{path:'package-lock.json',sha256:createHash('sha256').update(packageLock).digest('hex')},credentials:[{field:'token' as const,variable:'LOGS_TOKEN'}],baseUrlVariable:'LOGS_URL'}
  definition.capabilities=options.cli?{kind:'cli',operations:options.cli,program}:{kind:'mcp',transport:'stdio',discovery:'per-identity',requiredTools:[],program}
 }
 const packageId=options.packageId??'app-kit',manifest={format:'teloa.business-package/v5',id:packageId,identity:{namespace:'example.kits',name:packageId},purpose:'application',title:definition.title+'配套包',version:options.packageVersion??'2.0.0',domain:'general',scope:'general',description:'独立应用定义与选装技能',resources:[
  {id:'app',identity:definition.identity,kind:'application',title:definition.title,version:definition.version,required:true,source:{kind:'local',path:'app.json'}},
  ...(options.skill===false?[]:[{id:'method',identity:{namespace:'example.skills',name:'investigate'},kind:'skill',title:'调查方法',version:'2.0.0',required:false,source:{kind:'local',path:'method/SKILL.md'}}]),
 ],relations:[] as {kind:string;from:string;to:string}[],entrypoints:[] as string[]}
 const texts:Record<string,string>={'teloa.json':JSON.stringify(manifest),'app.json':JSON.stringify(definition),LICENSE:'MIT License',...(packageLock?{'package-lock.json':packageLock}:{}),...(options.skill===false?{}:{'method/SKILL.md':'# 调查方法\n使用已授权的应用搜索日志。'})}
 return {definition,manifest,files:Object.entries(texts).map(([path,text])=>({path,bytes:new TextEncoder().encode(text)}))}
}
/** 同名局部资源与不同包版本用于验证按稳定身份、资源版本解析。 */
export function applicationCatalogSnapshot(options:{duplicate?:'same'|'conflict';stdio?:boolean}={}):OfficialCatalogSnapshot{
 const source=applicationPackage({stdio:options.stdio===true}),other=applicationPackage({namespace:'another.apps',packageId:'other-kit',skill:false}),parent=applicationPackage({packageId:'team',packageVersion:'3.0.0',skill:false})
 const parentManifest={...parent.manifest,purpose:'team',scope:'soc',resources:[{...source.manifest.resources[0]!,id:'logs',source:{kind:'public',id:'app',version:'1.0.0'}}]}
 const packages=[source,other,{manifest:parentManifest,files:[{path:'teloa.json',bytes:new TextEncoder().encode(JSON.stringify(parentManifest))},{path:'LICENSE',bytes:new TextEncoder().encode('MIT License')}]}]
 if(options.duplicate){
  const duplicate=applicationPackage({packageId:'duplicate-kit',skill:false,stdio:options.stdio===true})
  if(options.duplicate==='conflict')duplicate.files.find(file=>file.path==='app.json')!.bytes=new TextEncoder().encode(JSON.stringify({...duplicate.definition,title:'同版本被修改'}))
  packages.push(duplicate)
 }
 const hash=(value:string|Uint8Array)=>createHash('sha256').update(value).digest('hex'),files:Record<string,string>={},entries:unknown[]=[]
 for(const pack of packages){
  const manifest=pack.manifest,entryId='example.'+manifest.id
  const artifactFiles=pack.files.map(file=>({path:file.path,sha256:hash(file.bytes),size:file.bytes.length})).sort((a,b)=>a.path.localeCompare(b.path))
  entries.push({format:'teloa.market-catalog-entry/v1',id:entryId,kind:'solution',delivery:'install',version:manifest.version,upstream:null,taxonomy:{functions:['office-docs'],industries:['general']},solution:{packageId:manifest.id,title:{'zh-CN':manifest.title,en:manifest.id},summary:{'zh-CN':'应用定义',en:'Application definitions'},scope:manifest.scope,capabilities:{now:[{'zh-CN':'提供应用定义',en:'Provide definitions'}],needs:[{'zh-CN':'配置身份',en:'Configure identities'}],permissions:[{'zh-CN':'单独授权',en:'Separate permissions'}]}},modifications:[],license:{spdx:'MIT',files:['LICENSE']},compatibility:{status:'content-only',teloa:'>=0.2.0-alpha.6',dsh:'0.1.7-rc.1',conditions:[]},requires:{tools:[],network:false,runtimes:[]},review:{status:'approved',reviewedAt:'2026-11-08',reviewer:'Teloa'},artifact:{files:artifactFiles,treeHash:marketCatalogTreeHash(artifactFiles,hash)}})
  for(const file of pack.files)files[entryId+'/'+manifest.version+'/'+file.path]=Buffer.from(file.bytes).toString('base64')
 }
 const index={format:'teloa.market-catalog/v1',catalogVersion:'applications-2026.11.8',entries}
 return {indexSha256:hash(JSON.stringify(index)),index,files}
}
