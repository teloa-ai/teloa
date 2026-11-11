import {isRecord} from './resources.ts'
import {WorkError} from './work-error.ts'
import {readMarketResourceIdentity,marketResourceIdentityKey,type MarketResourceIdentity} from './market-resource-identity.ts'
import {isForbiddenConnectorHeader,isForbiddenModelHeader,normalizedHeaderName,readConnectorEnvironmentVariable} from './market-catalog.ts'

/** 应用发行只声明接入和操作，不携带连接地址、账号、密钥、员工授权或运行状态。 */
export type ApplicationResourceReference={identity:MarketResourceIdentity;version:string}
export type ApplicationAuthentication=
 |{kind:'none'}
 |{kind:'bearer'}
 |{kind:'basic'}
 |{kind:'api-key';in:'header'|'query';name:string;scheme?:string}
 |{kind:'oauth2';scopes:string[]}
 |{kind:'adapter';adapter:ApplicationResourceReference}
export type ApplicationParameter={name:string;title:string;type:'string'|'number'|'integer'|'boolean';required:boolean;in:'path'|'query'|'header'|'json'|'form';target:string;enum?:(string|number|boolean)[]}
export type ApplicationOperation={id:string;title:string;description:string;effect:'read'|'write';method:'GET'|'POST'|'PUT'|'PATCH'|'DELETE';path:string;parameters:ApplicationParameter[]}
/** 固定程序及随附依赖锁；变量只映射平台凭据字段，不含值、宿主路径或运行许可。 */
export type ApplicationMcpProgram={
 runtime:'node';package:string;version:string;integrity:string;bin:string;args:string[]
 dependencyLock:{path:string;sha256:string}
 credentials:{field:'token'|'key'|'username'|'password';variable:string}[]
 baseUrlVariable?:string
}
export type ApplicationCapabilities=
 |{kind:'http';operations:ApplicationOperation[];restrictedHttp:boolean}
 |{kind:'mcp';transport:'http';discovery:'per-identity';requiredTools:string[]}
 |{kind:'mcp';transport:'stdio';discovery:'per-identity';requiredTools:string[];program:ApplicationMcpProgram}
export type ApplicationDefinition={format:'teloa.application/v1';identity:MarketResourceIdentity;version:string;title:string;description:string;authentication:ApplicationAuthentication;capabilities:ApplicationCapabilities;companionSkills:ApplicationResourceReference[]}

/** 该引用只选择宿主自带的实现。应用工件不提供适配器代码。 */
export const applicationHttpSignatureAdapter={identity:{namespace:'teloa',name:'http-message-signatures'},version:'1.0.0'} as const satisfies ApplicationResourceReference
export function usesApplicationHttpSignatures(auth:ApplicationAuthentication):boolean{
 return auth.kind==='adapter'&&auth.adapter.identity.namespace===applicationHttpSignatureAdapter.identity.namespace&&auth.adapter.identity.name===applicationHttpSignatureAdapter.identity.name&&auth.adapter.version===applicationHttpSignatureAdapter.version
}
export function applicationAuthenticationSupported(definition:ApplicationDefinition):boolean{
 const auth=definition.authentication
 return ['none','bearer','basic','api-key','oauth2'].includes(auth.kind)||definition.capabilities.kind==='http'&&usesApplicationHttpSignatures(auth)
}
export function applicationSignatureHeader(name:string):boolean{
 return ['content-digest','signature','signature-input'].includes(normalizedHeaderName(name))
}
export function assertApplicationSignatureKeyId(value:string):void{
 if(!/^[\x20-\x7e]{1,120}$/.test(value))throw new WorkError('teloa/invalid-input','签名密钥标识必须为 1 至 120 个可打印 ASCII 字符。')
}

const bad=(message='应用定义格式不正确或包含运行配置。')=>new WorkError('teloa/invalid-input',message)
const object=(value:unknown,keys:readonly string[])=>{if(!isRecord(value)||Object.keys(value).some(key=>!keys.includes(key)))throw bad();return value}
const text=(value:unknown,max=120)=>{if(typeof value!=='string'||!value.trim()||value!==value.trim()||value.length>max||/[\u0000-\u001f\u007f]/.test(value))throw bad();return value}
const id=(value:unknown)=>{const valueText=text(value,64);if(!/^[a-z][a-z0-9-]*$/.test(valueText))throw bad();return valueText}
const fixedVersion=(value:unknown)=>{const version=text(value,80);if(!/^\d+\.\d+\.\d+(?:-[0-9A-Za-z.-]+)?(?:\+[0-9A-Za-z.-]+)?$/.test(version))throw bad('应用和配套资源必须使用固定版本。');return version}
const array=(value:unknown,max=100):unknown[]=>{if(!Array.isArray(value)||value.length>max)throw bad();return value}
function reference(value:unknown):ApplicationResourceReference{
 const row=object(value,['identity','version']);return {identity:readMarketResourceIdentity(row.identity),version:fixedVersion(row.version)}
}
function authentication(value:unknown):ApplicationAuthentication{
 const row=object(value,['kind','in','name','scheme','scopes','adapter'])
 if(row.kind==='none'||row.kind==='bearer'||row.kind==='basic'){object(row,['kind']);return {kind:row.kind}}
 if(row.kind==='api-key'){
  object(row,['kind','in','name','scheme']);if(row.in!=='header'&&row.in!=='query')throw bad()
  const name=text(row.name,64)
  if(!/^[A-Za-z][A-Za-z0-9_-]*$/.test(name)||row.in==='header'&&isForbiddenConnectorHeader(name))throw bad('鉴权位置不能改写目标、方法或传输控制。')
  if(row.scheme!==undefined&&(row.in!=='header'||typeof row.scheme!=='string'||!/^[A-Za-z][A-Za-z0-9_-]{0,31}$/.test(row.scheme)))throw bad()
  return {kind:'api-key',in:row.in,name,...(typeof row.scheme==='string'?{scheme:row.scheme}:{})}
 }
 if(row.kind==='oauth2'){
  object(row,['kind','scopes']);const scopes=array(row.scopes).map(value=>text(value,200))
  if(scopes.some(scope=>!/^[-!#$%&'()*+,./0-9:;<=>?@A-Z\[\]^_`a-z{|}~]+$/.test(scope))||new Set(scopes).size!==scopes.length)throw bad()
  return {kind:'oauth2',scopes}
 }
 if(row.kind==='adapter'){object(row,['kind','adapter']);return {kind:'adapter',adapter:reference(row.adapter)}}
 throw bad('应用需要明确声明认证方式；自定义认证只引用固定适配器，不接受脚本。')
}
function mcpProgram(value:unknown,auth:ApplicationAuthentication):ApplicationMcpProgram{
 const row=object(value,['runtime','package','version','integrity','bin','args','dependencyLock','credentials','baseUrlVariable'])
 const pkg=text(row.package,214),integrity=text(row.integrity,100),lock=object(row.dependencyLock,['path','sha256'])
 if(row.runtime!=='node'||!/^(?:@[a-z0-9-~][a-z0-9-._~]*\/)?[a-z0-9-~][a-z0-9-._~]*$/.test(pkg)||!/^sha512-[A-Za-z0-9+/]{86}==$/.test(integrity))throw bad('本地 MCP 必须声明固定的 Node 程序包及完整性摘要。')
 const relativePath=(value:unknown)=>{const path=text(value,240);if(!/^[A-Za-z0-9@._/-]+$/.test(path)||path.split('/').some(part=>!part||part==='.'||part==='..'))throw bad('程序入口与依赖锁必须使用安全的相对路径。');return path}
 const args=array(row.args,50).map(value=>text(value,1000))
 if(args.some(value=>value.includes('${')))throw bad('程序参数只能是固定文本；凭据与连接地址通过声明的环境变量提供。')
 const fields=auth.kind==='none'?[]:auth.kind==='bearer'?['token']:auth.kind==='api-key'?['key']:auth.kind==='basic'?['username','password']:null
 if(!fields)throw bad('本地 MCP 程序目前只接受无认证、Token 或用户名与密码的字段映射。')
 const credentials=array(row.credentials,3).map(value=>{
  const mapping=object(value,['field','variable']);if(typeof mapping.field!=='string'||!fields.includes(mapping.field))throw bad('程序凭据映射必须匹配应用认证方式。')
  return {field:mapping.field as ApplicationMcpProgram['credentials'][number]['field'],variable:readConnectorEnvironmentVariable(mapping.variable)}
 })
 if(credentials.length!==fields.length||new Set(credentials.map(row=>row.field)).size!==fields.length)throw bad('程序必须明确映射全部所需凭据字段。')
 const baseUrlVariable=row.baseUrlVariable===undefined?undefined:readConnectorEnvironmentVariable(row.baseUrlVariable)
 const variables=[...credentials.map(row=>row.variable),...(baseUrlVariable?[baseUrlVariable]:[])].map(name=>name.toUpperCase())
 if(new Set(variables).size!==variables.length||typeof lock.sha256!=='string'||!/^[a-f0-9]{64}$/.test(lock.sha256))throw bad('程序变量不能重复，依赖锁必须固定 SHA-256 摘要。')
 return {runtime:'node',package:pkg,version:fixedVersion(row.version),integrity,bin:relativePath(row.bin),args,dependencyLock:{path:relativePath(lock.path),sha256:lock.sha256},credentials,...(baseUrlVariable?{baseUrlVariable}:{})}
}
function parameter(value:unknown):ApplicationParameter{
 const row=object(value,['name','title','type','required','in','target','enum'])
 const name=id(row.name),title=text(row.title),target=text(row.target,64)
 if(!['string','number','integer','boolean'].includes(String(row.type))||typeof row.required!=='boolean'||!['path','query','header','json','form'].includes(String(row.in))||!/^[A-Za-z][A-Za-z0-9_-]*$/.test(target))throw bad()
 if(row.in==='header'&&isForbiddenModelHeader(target))throw bad('业务参数不能设置认证、路由或传输控制头。')
 const values=row.enum===undefined?undefined:array(row.enum,50)
 if(values&&(!values.length||new Set(values).size!==values.length||values.some(value=>row.type==='string'?typeof value!=='string'||value.length>2048:row.type==='boolean'?typeof value!=='boolean':typeof value!=='number'||!Number.isFinite(value)||row.type==='integer'&&!Number.isSafeInteger(value))))throw bad('参数枚举必须匹配声明类型。')
 return {name,title,type:row.type as ApplicationParameter['type'],required:row.required,in:row.in as ApplicationParameter['in'],target,...(values?{enum:values as NonNullable<ApplicationParameter['enum']>}:{})}
}
function operation(value:unknown,auth:ApplicationAuthentication):ApplicationOperation{
 const row=object(value,['id','title','description','effect','method','path','parameters']),path=text(row.path,512),parameters=array(row.parameters,50).map(parameter)
 if(!['read','write'].includes(String(row.effect))||!['GET','POST','PUT','PATCH','DELETE'].includes(String(row.method)))throw bad()
 if(!path.startsWith('/')||path.startsWith('//')||/[\\?#%\s]/.test(path)||path.split('/').some(segment=>segment==='.'||segment==='..'))throw bad('命名操作只能声明连接内的相对路径。')
 const placeholders=[...path.matchAll(/\{([A-Za-z][A-Za-z0-9_-]*)\}/g)].map(match=>match[1]!)
 if(/[{}]/.test(path.replace(/\{[A-Za-z][A-Za-z0-9_-]*\}/g,''))||new Set(parameters.map(row=>row.name)).size!==parameters.length||new Set(parameters.map(row=>row.in+':'+(row.in==='header'?normalizedHeaderName(row.target):row.target))).size!==parameters.length)throw bad()
 if(placeholders.some(name=>!parameters.some(parameter=>parameter.in==='path'&&parameter.target===name))||parameters.some(parameter=>parameter.in==='path'&&(!parameter.required||!placeholders.includes(parameter.target))))throw bad('路径变量必须由必填业务参数明确提供。')
 if(row.method==='GET'&&parameters.some(parameter=>parameter.in==='json'||parameter.in==='form')||parameters.some(parameter=>parameter.in==='json')&&parameters.some(parameter=>parameter.in==='form'))throw bad('操作请求体编码不一致。')
 if(auth.kind==='api-key'&&parameters.some(parameter=>parameter.in===auth.in&&(parameter.in==='header'?normalizedHeaderName(parameter.target)===normalizedHeaderName(auth.name):parameter.target.toLowerCase()===auth.name.toLowerCase())))throw bad('调用参数不能覆盖平台注入的认证字段。')
 if(usesApplicationHttpSignatures(auth)&&parameters.some(parameter=>parameter.in==='header'&&applicationSignatureHeader(parameter.target)))throw bad('签名及正文摘要由平台生成。')
 return {id:id(row.id),title:text(row.title),description:text(row.description,2000),effect:row.effect as ApplicationOperation['effect'],method:row.method as ApplicationOperation['method'],path,parameters}
}
/** POST 可声明只读操作；是否获准和是否需要确认由调用授权与操作策略另行决定。 */
export function readApplicationDefinition(value:unknown):ApplicationDefinition{
 const row=object(value,['format','identity','version','title','description','authentication','capabilities','companionSkills'])
 if(row.format!=='teloa.application/v1')throw bad()
 const auth=authentication(row.authentication),raw=object(row.capabilities,['kind','operations','restrictedHttp','transport','discovery','requiredTools','program'])
 let capabilities:ApplicationCapabilities
 if(raw.kind==='http'){
  object(raw,['kind','operations','restrictedHttp']);const operations=array(raw.operations).map(value=>operation(value,auth))
  if(typeof raw.restrictedHttp!=='boolean'||!operations.length&&!raw.restrictedHttp||new Set(operations.map(operation=>operation.id)).size!==operations.length)throw bad()
  capabilities={kind:'http',operations,restrictedHttp:raw.restrictedHttp}
 }else if(raw.kind==='mcp'){
  if(usesApplicationHttpSignatures(auth))throw bad('HTTP 消息签名适配器适用于 HTTP 应用操作。')
  object(raw,['kind','transport','discovery','requiredTools',...(raw.transport==='stdio'?['program']:[])]);if(!['http','stdio'].includes(String(raw.transport))||raw.discovery!=='per-identity')throw bad('MCP 工具须按连接与调用身份发现。')
  const requiredTools=array(raw.requiredTools).map(value=>text(value,64))
  if(requiredTools.some(name=>!/^[A-Za-z0-9_-](?:[A-Za-z0-9_.-]*[A-Za-z0-9_-])?$/.test(name)||name.includes('..'))||new Set(requiredTools).size!==requiredTools.length)throw bad()
  capabilities=raw.transport==='stdio'
   ?{kind:'mcp',transport:'stdio',discovery:'per-identity',requiredTools,program:mcpProgram(raw.program,auth)}
   :{kind:'mcp',transport:'http',discovery:'per-identity',requiredTools}
 }else throw bad()
 const companionSkills=array(row.companionSkills).map(reference),identity=readMarketResourceIdentity(row.identity)
 if(new Set(companionSkills.map(reference=>marketResourceIdentityKey(reference.identity))).size!==companionSkills.length||companionSkills.some(reference=>marketResourceIdentityKey(reference.identity)===marketResourceIdentityKey(identity)))throw bad('配套技能必须引用独立的稳定资源，不能重复或引用应用自身。')
 return {format:'teloa.application/v1',identity,version:fixedVersion(row.version),title:text(row.title),description:text(row.description,2000),authentication:auth,capabilities,companionSkills}
}

/** 安装资源类型不等于运行适配器已就绪；正文必须与外层不可变发行身份一致。 */
export function assertApplicationResource(definition:ApplicationDefinition,resource:{identity?:MarketResourceIdentity;version:string}):void{
 if(!resource.identity||marketResourceIdentityKey(definition.identity)!==marketResourceIdentityKey(resource.identity)||definition.version!==resource.version)throw bad('应用正文身份和版本与资源清单不一致。')
}
