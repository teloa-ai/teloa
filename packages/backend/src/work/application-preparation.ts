import {WorkError,isRecord,applicationFields,applicationSubjectKey,applicationKey,applicationGrantRule,applicationOperationGrants,readApplicationConnection,readApplicationCredential,readApplicationBinding,readApplicationMcpCatalog,readApplicationDefault,readApplicationSelection,readApplicationProxyCredential,type ApplicationDefinition,type ApplicationSubject,type ApplicationPreparationCheck,type ApplicationPreparationConnection} from '@teloa/contract'
import {applicationAdoptionHash} from './application-adoption-state.ts'
import {assertApplicationGrantFacts,applicationExecutionSupported} from './application-access.ts'
import {assertApplicationProgramPermission,storedApplicationProgramPermission} from './application-program-permissions.ts'
import {assertApplicationProxyCredential} from './application-proxy-credentials.ts'
import {applicationMcpContextMatches,applicationMcpHash} from './application-mcp-catalog.ts'
import {readRoleToolGrant} from './role-tool-grants.ts'

const corrupt=()=>new WorkError('teloa/storage-corrupt','应用准备元数据不完整。')
const expected=(error:unknown)=>error instanceof WorkError&&['teloa/dependency-unavailable','teloa/forbidden','teloa/unavailable','teloa/invalid-input'].includes(error.code)
/** 使用与运行相同的许可检查解释缺项，不补授权限，也不从候选连接推断实际可执行。 */
export function applicationPreparationChecks(input:unknown){
 let raw:Record<string,unknown>
 try{raw=applicationFields(input,['subjects','connections','bindings','credentials','programPermissions','proxyCredentials','catalogs','selections','defaults','ownerPermissions','employeePermissions'])}catch{throw corrupt()}
 const rows=<T>(key:string,read:(value:any)=>T):T[]=>{try{if(!Array.isArray(raw[key]))throw Error();return (raw[key] as unknown[]).map(read)}catch{throw corrupt()}}
 const connections=rows('connections',r=>{const c=readApplicationConnection(r.value);if(c.id!==r.id||c.version!==r.version)throw Error();return c})
 const bindings=new Map(rows('bindings',r=>{const b=readApplicationBinding(r.value);if(b.id!==r.id||b.version!==r.version||b.connectionId!==r.connection_id||applicationSubjectKey(b.subject)!==r.subject_key)throw Error();return [r.subject_key+':'+b.connectionId,b] as const}))
 const credentials=new Map(rows('credentials',r=>{const k=readApplicationCredential(r.credential);if(k.id!==r.id||k.version!==r.version)throw Error();return [k.id,k] as const}))
 const programs=new Map(rows('programPermissions',r=>{const p=storedApplicationProgramPermission(r);return [p.connectionId,p] as const}))
 const proxies=new Map(rows('proxyCredentials',r=>{const p=readApplicationProxyCredential(r);return [p.connectionId,p] as const}))
 const catalogs=new Map(rows('catalogs',r=>{const c=readApplicationMcpCatalog(r);if(c.tools.some(t=>applicationMcpHash(t)!==t.hash))throw Error();return [c.bindingId,c] as const}))
 const selections=new Map(rows('selections',r=>{const s=readApplicationSelection(r);return [s.roleId,s] as const}))
 const defaults=rows('defaults',r=>r.value===null?null:readApplicationDefault(r.value)).filter(r=>r!==null)
 const grants=new Map(rows('employeePermissions',r=>{const g=readRoleToolGrant({...r,created_at:new Date(r.created_at)});return [g.roleId,g] as const}))
 let ownerRules:ReturnType<typeof applicationGrantRule>[]=[]
 try{if(raw.ownerPermissions!==null){if(!isRecord(raw.ownerPermissions)||!Array.isArray(raw.ownerPermissions.grants))throw Error();if(raw.ownerPermissions.grants.length)ownerRules=[applicationGrantRule(raw.ownerPermissions.grants)]}}catch{throw corrupt()}
 return (app:ApplicationDefinition,subject:ApplicationSubject,roleItemId:string|null,ready:boolean):ApplicationPreparationCheck=>{
  const key=applicationSubjectKey(subject),selection=subject.kind==='employee'?selections.get(subject.id):undefined,grant=subject.kind==='employee'?grants.get(subject.id):undefined,rules=subject.kind==='owner'?ownerRules:grant?.state==='active'?grant.rules:[]
  const operations=applicationOperationGrants(rules).filter(g=>g.application===applicationKey(app)),fixed=applicationAdoptionHash(app)
  const matching=connections.filter(c=>applicationAdoptionHash(c.definition)===fixed)
  const details:ApplicationPreparationConnection[]=matching.map(c=>{
   const selected=!selection||selection.connectionIds.includes(c.id)
   const state=():ApplicationPreparationConnection['state']=>{
    if(c.state!=='active')return 'disabled'
    if(!applicationExecutionSupported(c))return 'unsupported'
    try{assertApplicationProgramPermission(c,programs.get(c.id))}catch(error){if(expected(error))return 'program-permission';throw error}
    try{assertApplicationProxyCredential(c,proxies.get(c.id))}catch(error){if(expected(error))return 'proxy-credential';throw error}
    const b=bindings.get(key+':'+c.id);if(!b||b.state!=='active')return 'binding'
    const credential=b.credentialId?credentials.get(b.credentialId):undefined
    if(c.definition.authentication.kind==='none'){if(b.credentialId!==null)throw corrupt()}
    else if(!credential||credential.connectionId!==c.id||credential.state!=='confirmed')return 'credential'
    const proxy=proxies.get(c.id),catalog=catalogs.get(b.id)??null
    if(c.definition.capabilities.kind==='mcp'){
     if(!catalog||catalog.state!=='ready'||!applicationMcpContextMatches(catalog,{connection:c,binding:b,credential:credential??null,materialId:null,...(proxy?{proxy:{credential:proxy,materialId:''}}:{})}))return 'discovery'
     const available=catalog.tools.filter(t=>t.available&&t.execution?.taskSupport!=='required')
     if(!available.length)return 'no-tools'
     if(c.definition.capabilities.requiredTools.some(name=>!available.some(t=>t.name===name)))return 'required-tools'
    }
    const valid=operations.filter(g=>g.connectionId===c.id).filter(g=>{try{assertApplicationGrantFacts(c,subject,b,credential??null,[g],catalog,proxy,programs.get(c.id));return true}catch(error){if(expected(error))return false;throw error}})
    if(!valid.length||c.definition.capabilities.kind==='mcp'&&c.definition.capabilities.requiredTools.some(name=>!valid.some(g=>g.operation===name)))return 'operations'
    return 'ready'
   }
   return {id:c.id,name:c.name,selected,state:state()}
  })
  const eligible=details.filter(c=>c.selected&&c.state==='ready'),preferred=defaults.find(d=>applicationSubjectKey(d.subject)===key&&d.application===applicationKey(app))
  if(ready&&!eligible.length)throw corrupt()
  const state:ApplicationPreparationCheck['state']=ready?'ready':!details.length?'connection':!details.some(c=>c.selected)?'selection':eligible.length>1||eligible.length===1&&preferred?.connectionId!==undefined&&!eligible.some(c=>c.id===preferred.connectionId)?'target':'configuration'
  return {subject,roleItemId,state,connections:details}
 }
}
