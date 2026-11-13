import {readApplicationSelection,type ApplicationSelection} from './application-selections.ts'
import {WorkError} from './work-error.ts'
import {readApplicationDefinition,type ApplicationDefinition,type ApplicationValueParameter} from './application-definition.ts'
import {isRecord} from './resources.ts'
import type {TaskToolArgumentRule} from './task-tool-arguments.ts'
import {applicationJson,readApplicationMcpCatalog,type ApplicationMcpCatalog} from './application-mcp.ts'
import {applicationRestrictedHttpOperation,applicationHttpMaxArgumentLength,readApplicationHttpScopeText,readApplicationHttpInput,assertApplicationHttpRequest} from './application-restricted-http.ts'
import {readApplicationTls,type ApplicationTls} from './application-tls.ts'
import {readApplicationProxy,readApplicationProxyCredential,type ApplicationProxy,type ApplicationProxyCredential} from './application-proxy.ts'
import {applicationOAuthLoginEndpoints,readApplicationOAuth,type ApplicationOAuth} from './application-oauth.ts'
import {readApplicationProgramPermission,type ApplicationProgramPermission} from './application-program-permission.ts'

export const applicationCallToolName='teloa_application_call'
export const applicationManagementToolNames=['teloa_employee_application_connections','teloa_employee_application_get','teloa_employee_application_binding','teloa_employee_application_permissions','teloa_employee_application_default','teloa_employee_application_selection','teloa_employee_application_discover'] as const
export const applicationAccessEndpoints=[...applicationOAuthLoginEndpoints,'applications/executor','applications/list','applications/connection','applications/credential','applications/proxy-credential','applications/program-permission','applications/binding','applications/default','applications/permissions','applications/discover','applications/selections','applications/presets/list','applications/presets/adopt','applications/project-targets/get','applications/project-targets/save','applications/task-targets/get','applications/task-targets/save','applications/conversation-targets/list','applications/conversation-targets/select'] as const
export type ApplicationSubject={kind:'owner'}|{kind:'employee';id:string}|{kind:'service';id:string}
export type ApplicationConnection={id:string;version:number;authorizationVersion?:number;libraryEntryId:string;name:string;environment:string;baseUrl:string;network:'public'|'private';tls?:ApplicationTls;proxy?:ApplicationProxy;oauth?:ApplicationOAuth;state:'active'|'disabled';definition:ApplicationDefinition}
/** 旧连接无独立授权代次时以当时版本为边界，不能推测更早的启停历史。 */
export const applicationConnectionAuthorizationVersion=(connection:ApplicationConnection):number=>connection.authorizationVersion??connection.version
export function applicationConnectionExecutionIdentity(connection:ApplicationConnection){
 const {version:_version,name:_name,...identity}=connection
 return {...identity,authorizationVersion:applicationConnectionAuthorizationVersion(connection)}
}
export type ApplicationCredential={id:string;version:number;connectionId:string;name:string;upstreamSubject:string;state:'confirmed'|'pending'|'revoked';materialRevision:number;authorizationVersion:number}
export type ApplicationBinding={id:string;version:number;subject:ApplicationSubject;connectionId:string;credentialId:string|null;state:'active'|'revoked'}
export type ApplicationDefault={subject:ApplicationSubject;application:string;connectionId:string;version:number}
export type ApplicationParameterLimits=Record<string,(string|number|boolean)[]>
/** 与既有员工工具授权共用记录。这里只描述操作许可，绑定密钥不会生成此记录。 */
export type ApplicationOperationGrant={application:string;connectionId:string;operation:string;parameterLimits:string;confirmation:'always'|'never';toolHash?:string;toolRevision?:number;httpScope?:string}
export type ApplicationAccessView={programPermissions?:ApplicationProgramPermission[];proxyCredentials?:ApplicationProxyCredential[];selections?:ApplicationSelection[];connections:ApplicationConnection[];credentials:ApplicationCredential[];bindings:ApplicationBinding[];defaults:ApplicationDefault[];ownerPermissions:ApplicationOperationGrant[];ownerPermissionVersion:number;catalogs:ApplicationMcpCatalog[]}
const fail=()=>new WorkError('teloa/invalid-input','应用连接、身份或操作范围格式不正确。')
export const applicationUuid=(value:unknown):value is string=>typeof value==='string'&&/^[0-9a-f]{8}-[0-9a-f]{4}-[1-5][0-9a-f]{3}-[89ab][0-9a-f]{3}-[0-9a-f]{12}$/i.test(value)
export function applicationFields(value:unknown,keys:readonly string[]):Record<string,unknown>{if(!isRecord(value)||Object.keys(value).some(key=>!keys.includes(key)))throw fail();return value}
export function applicationText(value:unknown,max=160):string{if(typeof value!=='string'||!value.trim()||value!==value.trim()||value.length>max||/[\x00-\x1f\x7f]/.test(value))throw fail();return value}
export function applicationVersion(value:unknown,zero=false):number{if(!Number.isSafeInteger(value)||(value as number)<(zero?0:1))throw fail();return value as number}
export function applicationId(value:unknown):string{if(!applicationUuid(value))throw fail();return value.toLowerCase()}
export function readApplicationSubject(value:unknown):ApplicationSubject{const row=applicationFields(value,['kind','id']);if(row.kind==='owner'&&row.id===undefined)return {kind:'owner'};if((row.kind==='employee'||row.kind==='service')&&applicationUuid(row.id))return {kind:row.kind,id:row.id.toLowerCase()};throw fail()}
export const applicationSubjectKey=(subject:ApplicationSubject)=>subject.kind==='owner'?'owner':subject.kind+':'+subject.id
export const applicationKey=(definition:ApplicationDefinition)=>definition.identity.namespace+'/'+definition.identity.name
export function applicationBaseUrl(value:unknown,network:'public'|'private'):string{
 const raw=applicationText(value,2048);let url:URL;try{url=new URL(raw)}catch{throw fail()}
 if(!['https:',...(network==='private'?['http:']:[])].includes(url.protocol)||url.username||url.password||url.search||url.hash||!url.hostname||/[\\\s]/.test(raw)||/%(?:2e|2f|5c)/i.test(raw)||raw.split('/').some(part=>part==='.'||part==='..'))throw fail()
 return url.href.replace(/\/$/,'')
}
export function readApplicationConnection(value:unknown):ApplicationConnection{
 const row=applicationFields(value,['id','version','authorizationVersion','libraryEntryId','name','environment','baseUrl','network','tls','proxy','oauth','state','definition'])
 if(!['public','private'].includes(String(row.network))||!['active','disabled'].includes(String(row.state)))throw fail()
 const network=row.network as ApplicationConnection['network']
 const version=applicationVersion(row.version),authorizationVersion=row.authorizationVersion===undefined?undefined:applicationVersion(row.authorizationVersion)
 if(authorizationVersion!==undefined&&authorizationVersion>version)throw fail()
 const baseUrl=applicationBaseUrl(row.baseUrl,network),tls=row.tls===undefined?undefined:readApplicationTls(row.tls),proxy=row.proxy===undefined?undefined:readApplicationProxy(row.proxy)
 if(tls&&!baseUrl.startsWith('https:'))throw fail()
 const definition=readApplicationDefinition(row.definition),oauth=row.oauth===undefined?undefined:readApplicationOAuth(row.oauth)
 if(oauth&&definition.authentication.kind!=='oauth2')throw fail()
 if(oauth?.grant==='authorization_code'&&!baseUrl.startsWith('https:'))throw new WorkError('teloa/invalid-input','OAuth 用户登录连接的应用地址必须使用 HTTPS。')
 return {id:applicationId(row.id),version,...authorizationVersion===undefined?{}:{authorizationVersion},libraryEntryId:applicationId(row.libraryEntryId),name:applicationText(row.name),environment:applicationText(row.environment),baseUrl,network,...(tls?{tls}:{}),...(proxy?{proxy}:{}),...(oauth?{oauth}:{}),state:row.state as ApplicationConnection['state'],definition}
}
export function readApplicationCredential(value:unknown):ApplicationCredential{const row=applicationFields(value,['id','version','connectionId','name','upstreamSubject','state','materialRevision','authorizationVersion']);if(!['confirmed','pending','revoked'].includes(String(row.state)))throw fail();return {id:applicationId(row.id),version:applicationVersion(row.version),connectionId:applicationId(row.connectionId),name:applicationText(row.name),upstreamSubject:applicationText(row.upstreamSubject),state:row.state as ApplicationCredential['state'],materialRevision:applicationVersion(row.materialRevision),authorizationVersion:applicationVersion(row.authorizationVersion)}}
export function readApplicationBinding(value:unknown):ApplicationBinding{const row=applicationFields(value,['id','version','subject','connectionId','credentialId','state']);if(!['active','revoked'].includes(String(row.state)))throw fail();return {id:applicationId(row.id),version:applicationVersion(row.version),subject:readApplicationSubject(row.subject),connectionId:applicationId(row.connectionId),credentialId:row.credentialId===null?null:applicationId(row.credentialId),state:row.state as ApplicationBinding['state']}}
export function readApplicationDefault(value:unknown):ApplicationDefault{const row=applicationFields(value,['subject','application','connectionId','version']);return {subject:readApplicationSubject(row.subject),application:applicationText(row.application,260),connectionId:applicationId(row.connectionId),version:applicationVersion(row.version)}}
export function readApplicationAccessView(value:unknown):ApplicationAccessView{
 const row=applicationFields(value,['connections','credentials','bindings','defaults','ownerPermissions','ownerPermissionVersion','catalogs','selections','proxyCredentials','programPermissions'])
 for(const key of ['connections','credentials','bindings','defaults','ownerPermissions'])if(!Array.isArray(row[key]))throw fail()
 const connections=(row.connections as unknown[]).map(readApplicationConnection),credentials=(row.credentials as unknown[]).map(readApplicationCredential),bindings=(row.bindings as unknown[]).map(readApplicationBinding)
 for(const list of [connections,credentials,bindings])if(new Set(list.map(value=>value.id)).size!==list.length)throw fail()
 const defaults=(row.defaults as unknown[]).map(readApplicationDefault)
 const ownerPermissions=(row.ownerPermissions as unknown[]).map(readApplicationOperationGrant);if(ownerPermissions.length)applicationOperationGrants([applicationGrantRule(ownerPermissions)])
 if(row.catalogs!==undefined&&!Array.isArray(row.catalogs))throw fail()
 const catalogs=(row.catalogs as unknown[]|undefined)?.map(readApplicationMcpCatalog)??[]
 if(new Set(catalogs.map(row=>row.bindingId)).size!==catalogs.length)throw fail()
 const selections=row.selections===undefined?undefined:Array.isArray(row.selections)?row.selections.map(readApplicationSelection):(()=>{throw fail()})()
 if(selections&&new Set(selections.map(s=>s.roleId)).size!==selections.length)throw fail()
 const proxyCredentials=row.proxyCredentials===undefined?undefined:Array.isArray(row.proxyCredentials)?row.proxyCredentials.map(readApplicationProxyCredential):(()=>{throw fail()})()
 if(proxyCredentials&&new Set(proxyCredentials.map(c=>c.connectionId)).size!==proxyCredentials.length)throw fail()
 const programPermissions=row.programPermissions===undefined?undefined:Array.isArray(row.programPermissions)?row.programPermissions.map(readApplicationProgramPermission):(()=>{throw fail()})()
 if(programPermissions&&new Set(programPermissions.map(p=>p.connectionId)).size!==programPermissions.length)throw fail()
 return {...programPermissions?{programPermissions}:{},...proxyCredentials?{proxyCredentials}:{},...selections?{selections}:{},connections,credentials,bindings,defaults,ownerPermissions,ownerPermissionVersion:applicationVersion(row.ownerPermissionVersion,true),catalogs}
}
export function readApplicationParameterLimits(value:unknown):ApplicationParameterLimits{
 if(!isRecord(value)||Object.keys(value).length>100)throw fail()
 return Object.fromEntries(Object.keys(value).sort().map(key=>{const values=value[key];if(!/^[a-zA-Z][a-zA-Z0-9_]{0,63}$/.test(key)||!Array.isArray(values)||!values.length||values.length>100||values.some(item=>!['string','number','boolean'].includes(typeof item)||typeof item==='number'&&!Number.isFinite(item)||typeof item==='string'&&item.length>8192))throw fail();return [key,[...values]]}))
}
export function readApplicationOperationGrant(value:unknown):ApplicationOperationGrant{
 const row=applicationFields(value,['application','connectionId','operation','parameterLimits','confirmation','toolHash','toolRevision','httpScope'])
 if(typeof row.application!=='string'||!row.application.includes('/')||typeof row.parameterLimits!=='string'||row.parameterLimits.length>32000||!['always','never'].includes(String(row.confirmation)))throw fail()
 let limits:ApplicationParameterLimits;try{limits=readApplicationParameterLimits(JSON.parse(row.parameterLimits))}catch{throw fail()}
 if(row.toolHash!==undefined&&(typeof row.toolHash!=='string'||!/^[a-f0-9]{64}$/.test(row.toolHash))||row.toolHash===undefined&&row.toolRevision!==undefined)throw fail()
 const httpScope=row.httpScope===undefined?undefined:JSON.stringify(readApplicationHttpScopeText(row.httpScope))
 if(httpScope!==undefined&&(row.operation!==applicationRestrictedHttpOperation||row.toolHash!==undefined||Object.keys(limits).length))throw fail()
 return {application:applicationText(row.application,260),connectionId:applicationId(row.connectionId),operation:applicationText(row.operation,128),parameterLimits:JSON.stringify(limits),confirmation:row.confirmation as ApplicationOperationGrant['confirmation'],...(httpScope===undefined?{}:{httpScope}),...(row.toolHash===undefined?{}:{toolHash:row.toolHash as string,toolRevision:applicationVersion(row.toolRevision)})}
}
export function applicationOperationGrants(rules:readonly TaskToolArgumentRule[]|undefined):ApplicationOperationGrant[]{
 const rule=rules?.find(row=>row.name===applicationCallToolName);if(!rule)return []
 if(rule.anyArguments||!rule.allowed.length||Object.keys(rule).some(key=>!['name','allowed'].includes(key)))throw fail()
 const grants=rule.allowed.map(readApplicationOperationGrant),keys=grants.map(row=>row.connectionId+':'+row.operation)
 if(new Set(keys).size!==keys.length)throw fail();return grants
}
export function applicationGrantRule(grants:ApplicationOperationGrant[]):TaskToolArgumentRule{return {name:applicationCallToolName,allowed:grants.map(row=>({...readApplicationOperationGrant(row)}))}}
export function readApplicationCall(value:unknown):{application:string;operation:string;parameters:Record<string,unknown>}{
 const row=applicationFields(value,['application','operation','parameters']);applicationText(row.application,260);applicationText(row.operation,128)
 const max=row.operation===applicationRestrictedHttpOperation?applicationHttpMaxArgumentLength:64000
 let params:unknown;try{if(typeof row.parameters!=='string'||row.parameters.length>max)throw fail();params=JSON.parse(row.parameters)}catch{throw fail()}
 if(!isRecord(params)||Object.keys(params).length>100)throw fail();applicationJson(params,max)
 return {application:row.application as string,operation:row.operation as string,parameters:params}
}
/** 这里只判本次工具许可；连接选择、有效绑定和当前撤权由运行端再核验。 */
export function applicationCallAllowed(rules:readonly TaskToolArgumentRule[]|undefined,args:unknown):boolean{
 try{const call=readApplicationCall(args);return applicationOperationGrants(rules).some(grant=>{if(grant.application!==call.application||grant.operation!==call.operation)return false;if(grant.httpScope!==undefined){try{assertApplicationHttpRequest(readApplicationHttpScopeText(grant.httpScope),readApplicationHttpInput(call.parameters));return true}catch{return false}}return Object.entries(readApplicationParameterLimits(JSON.parse(grant.parameterLimits))).every(([key,values])=>Object.hasOwn(call.parameters,key)&&values.some(value=>value===call.parameters[key]))})}catch{return false}
}
export function assertApplicationParameters(operation:{parameters:readonly ApplicationValueParameter[]},parameters:Record<string,unknown>,limits:ApplicationParameterLimits):asserts parameters is Record<string,string|number|boolean>{
 for(const key of Object.keys(parameters))if(!operation.parameters.some(row=>row.name===key))throw fail()
 for(const parameter of operation.parameters){const value=parameters[parameter.name];if(value===undefined){if(parameter.required||Object.hasOwn(limits,parameter.name))throw fail();continue}
  if(parameter.type==='integer'?!Number.isSafeInteger(value):typeof value!==parameter.type||typeof value==='number'&&!Number.isFinite(value))throw fail()
  if(typeof value==='string'&&(value.length>32000||/[\x00]/.test(value))||parameter.enum&&!parameter.enum.some(item=>item===value)||limits[parameter.name]&&!limits[parameter.name]!.some(item=>item===value))throw fail()
 }
 if(Object.keys(limits).some(key=>!operation.parameters.some(parameter=>parameter.name===key)))throw fail()
}
