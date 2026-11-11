import {WorkError} from './work-error.ts'
import {isRecord} from './resources.ts'
import {isForbiddenModelHeader,normalizedHeaderName} from './market-catalog.ts'
import {applicationSignatureHeader,usesApplicationHttpSignatures} from './application-definition.ts'
import {applicationJson} from './application-mcp.ts'
import type {ApplicationConnection} from './application-access.ts'

/** 平台保留的显式操作；只有携带 httpScope 的许可才走此路径。 */
export const applicationRestrictedHttpOperation='@http'
// 一百万字符文本在 JSON 中最多逐字符转义；命名操作/MCP 保留原来的较小参数上限。
export const applicationHttpMaxArgumentLength=6_100_000
export const applicationHttpMethods=['GET','POST','PUT','PATCH','DELETE'] as const
export type ApplicationHttpMethod=typeof applicationHttpMethods[number]
type Primitive=string|number|boolean
export type ApplicationHttpFields={allowed:string[]|null;required:Record<string,Primitive[]>}
export type ApplicationHttpRule={paths:{path:string;match:'exact'|'prefix'}[];methods:ApplicationHttpMethod[];headers:ApplicationHttpFields;query:ApplicationHttpFields;body:{kind:'none'}|{kind:'json'|'form';fields:ApplicationHttpFields}|{kind:'text';contentType:string}}
export type ApplicationHttpScope={rules:ApplicationHttpRule[]}
export type ApplicationHttpInput={method:ApplicationHttpMethod;path:string;headers:Record<string,string>;query:Record<string,string>;body?:Record<string,unknown>|string}
const invalid=()=>new WorkError('teloa/invalid-input','受限 HTTP 的路径、方法或参数范围格式不正确。')
const denied=()=>new WorkError('teloa/forbidden','请求不在单独授予的 HTTP 范围内。')
const fields=(value:unknown,keys:string[])=>{if(!isRecord(value)||Object.keys(value).some(key=>!keys.includes(key)))throw invalid();return value}
const list=(value:unknown,max=64)=>{if(!Array.isArray(value)||value.length>max)throw invalid();return value}
const name=(value:unknown)=>{if(typeof value!=='string'||!/^[A-Za-z_][A-Za-z0-9_.-]{0,127}$/.test(value))throw invalid();return value}
export function applicationHttpPath(value:unknown):string{
 if(typeof value!=='string'||value.length>2048||!value.startsWith('/')||value.startsWith('//')||/[\\%?#*;\s\x00-\x1f\x7f]/.test(value)||value.slice(1).split('/').some((part,i,parts)=>part==='.'||part==='..'||part===''&&i<parts.length-1))throw invalid()
 return value
}
function fieldScope(value:unknown,kind:'header'|'query'|'json'|'form'):ApplicationHttpFields{
 const row=fields(value,['allowed','required'])
 if(row.allowed===null&&kind==='header')throw invalid()
 const allowed=row.allowed===null?null:list(row.allowed).map(value=>kind==='header'?normalizedHeaderName(name(value)):name(value))
 if(allowed&&(new Set(allowed).size!==allowed.length||kind==='header'&&allowed.some(value=>isForbiddenModelHeader(value)||value==='content-type')))throw invalid()
 if(!isRecord(row.required)||Object.keys(row.required).length>64)throw invalid()
 const required:Record<string,Primitive[]>=Object.create(null)
 for(const [raw,values] of Object.entries(row.required)){
  const key=kind==='header'?normalizedHeaderName(name(raw)):name(raw),items=list(values,100)
  if(Object.hasOwn(required,key)||allowed&&!allowed.includes(key)||!items.length||items.some(value=>!['string',...(kind==='json'?['number','boolean']:[])].includes(typeof value)||typeof value==='number'&&!Number.isFinite(value)||typeof value==='string'&&(value.length>8192||/[\x00]/.test(value)||kind==='header'&&/[^\t\x20-\x7e]/.test(value))))throw invalid()
  required[key]=items as Primitive[]
 }
 return {allowed,required}
}
export function readApplicationHttpScope(value:unknown):ApplicationHttpScope{
 const row=fields(value,['rules']),rules=list(row.rules,32).map(raw=>{
  const r=fields(raw,['paths','methods','headers','query','body']),paths=list(r.paths,32).map(raw=>{const p=fields(raw,['path','match']);if(p.match!=='exact'&&p.match!=='prefix')throw invalid();return {path:applicationHttpPath(p.path),match:p.match}}),methods=list(r.methods,5)
  if(!paths.length||!methods.length||methods.some(value=>!applicationHttpMethods.includes(value as ApplicationHttpMethod))||new Set(methods).size!==methods.length||new Set(paths.map(value=>value.match+':'+value.path)).size!==paths.length)throw invalid()
  const b=fields(r.body,['kind','fields','contentType']);let body:ApplicationHttpRule['body']
  if(b.kind==='none'){fields(b,['kind']);body={kind:'none'}}
  else if(b.kind==='json'||b.kind==='form'){fields(b,['kind','fields']);body={kind:b.kind,fields:fieldScope(b.fields,b.kind)}}
  else if(b.kind==='text'){fields(b,['kind','contentType']);if(typeof b.contentType!=='string'||b.contentType.length>200||!/^[-a-zA-Z0-9.+]+\/[-a-zA-Z0-9.+]+(?:;\s*charset=utf-8)?$/i.test(b.contentType))throw invalid();body={kind:'text',contentType:b.contentType}}
  else throw invalid()
  return {paths,methods:methods as ApplicationHttpMethod[],headers:fieldScope(r.headers,'header'),query:fieldScope(r.query,'query'),body}
 })
 return {rules:rules as ApplicationHttpRule[]}
}
export function readApplicationHttpScopeText(value:unknown):ApplicationHttpScope{
 if(typeof value!=='string'||value.length>32000)throw invalid()
 try{return readApplicationHttpScope(JSON.parse(value))}catch(error){if(error instanceof WorkError)throw error;throw invalid()}
}
/** 空规则仅用于可配置候选，不能保存为有效授权。授权时不允许覆盖应用认证位置。 */
export function assertApplicationHttpScopeConnection(c:ApplicationConnection,scope:ApplicationHttpScope):void{
 if(c.definition.capabilities.kind!=='http'||!c.definition.capabilities.restrictedHttp||!scope.rules.length)throw denied()
 const auth=c.definition.authentication
 if(auth.kind==='api-key')for(const rule of scope.rules){const field=auth.in==='header'?rule.headers:rule.query,key=auth.in==='header'?normalizedHeaderName(auth.name):auth.name.toLowerCase();if(field.allowed?.some(value=>(auth.in==='header'?normalizedHeaderName(value):value.toLowerCase())===key)||Object.keys(field.required).some(value=>(auth.in==='header'?normalizedHeaderName(value):value.toLowerCase())===key))throw denied()}
 if(usesApplicationHttpSignatures(auth)&&scope.rules.some(rule=>[...(rule.headers.allowed??[]),...Object.keys(rule.headers.required)].some(applicationSignatureHeader)))throw denied()
}
function inputFields(value:unknown,header=false):Record<string,string>{
 if(value===undefined)return {}
 if(!isRecord(value)||Object.keys(value).length>64)throw invalid()
 const result:Record<string,string>=Object.create(null),seen=new Set<string>()
 for(const [raw,valueString] of Object.entries(value)){const key=header?name(raw).toLowerCase():name(raw),normalized=header?normalizedHeaderName(key):key;if(typeof valueString!=='string'||valueString.length>8192||/[\x00]/.test(valueString)||seen.has(normalized)||header&&(/[^\t\x20-\x7e]/.test(valueString)||isForbiddenModelHeader(key)||normalized==='content-type'))throw invalid();seen.add(normalized);result[key]=valueString}
 return result
}
export function readApplicationHttpInput(value:unknown):ApplicationHttpInput{
 const row=fields(value,['method','path','headers','query','body'])
 if(!applicationHttpMethods.includes(row.method as ApplicationHttpMethod))throw invalid()
 if(row.body!==undefined&&(row.method==='GET'||typeof row.body!=='string'&&!isRecord(row.body)||typeof row.body==='string'&&(row.body.length>1_000_000||row.body.includes('\0'))))throw invalid()
 if(isRecord(row.body))applicationJson(row.body,1_000_000)
 return {method:row.method as ApplicationHttpMethod,path:applicationHttpPath(row.path),headers:inputFields(row.headers,true),query:inputFields(row.query),...(row.body===undefined?{}:{body:row.body as Record<string,unknown>|string})}
}
function fieldsAllowed(scope:ApplicationHttpFields,values:Record<string,unknown>):boolean{return (!scope.allowed||Object.keys(values).every(key=>scope.allowed!.includes(key)))&&Object.entries(scope.required).every(([key,allowed])=>Object.hasOwn(values,key)&&allowed.some(value=>value===values[key]))}
export function assertApplicationHttpRequest(scope:ApplicationHttpScope,input:ApplicationHttpInput):ApplicationHttpRule{
 for(const rule of scope.rules){
  if(!rule.methods.includes(input.method)||!rule.paths.some(({path,match})=>input.path===path||match==='prefix'&&input.path.startsWith(path.endsWith('/')?path:path+'/'))||!fieldsAllowed(rule.headers,Object.fromEntries(Object.entries(input.headers).map(([key,value])=>[normalizedHeaderName(key),value])))||!fieldsAllowed(rule.query,input.query))continue
  if(rule.body.kind==='none'&&input.body===undefined||rule.body.kind==='text'&&typeof input.body==='string')return rule
  if((rule.body.kind==='json'||rule.body.kind==='form')&&isRecord(input.body)&&fieldsAllowed(rule.body.fields,input.body)&&(rule.body.kind==='json'||Object.values(input.body).every(value=>typeof value==='string')))return rule
 }
 throw denied()
}
export function assertApplicationHttpInputConnection(c:ApplicationConnection,input:ApplicationHttpInput):void{
 const auth=c.definition.authentication
 if(auth.kind==='api-key'&&(auth.in==='header'?Object.keys(input.headers).some(key=>normalizedHeaderName(key)===normalizedHeaderName(auth.name)):Object.keys(input.query).some(key=>key.toLowerCase()===auth.name.toLowerCase())))throw denied()
 if(usesApplicationHttpSignatures(auth)&&Object.keys(input.headers).some(applicationSignatureHeader))throw denied()
}
