// 受管 MCP 连接客户端 API；认证值只通过本人登记／更新请求提交，回包不含认证值。
import {readCustomMcpDefinition,readManagedMcpImpact,readManagedMcpProgram,readManagedMcpCredentialState,managedMcpCredentialDefinition,sha256Digest,type MarketCatalogConnectorEntry,type ManagedMcpCredentialState,type ManagedMcpProgram,type ManagedMcpImpact,type CustomMcpDefinition} from '@teloa/contract'
type Call=(method:string,payload:unknown)=>Promise<unknown>

const uuid=(v:unknown):v is string=>typeof v==='string'&&/^[0-9a-f]{8}-[0-9a-f]{4}-[1-8][0-9a-f]{3}-[89ab][0-9a-f]{3}-[0-9a-f]{12}$/i.test(v)
const stamp=(v:unknown):v is string=>{if(typeof v!=='string')return false;try{return new Date(v).toISOString()===v}catch{return false}}
const serverNamePat=/^[A-Za-z0-9_-]{1,32}$/
const catalogIdPat=/^[a-zA-Z0-9][a-zA-Z0-9._-]{0,119}$/

function exact(value:unknown,keys:readonly string[]):Record<string,unknown>{
 if(!value||typeof value!=='object'||Array.isArray(value)||Object.keys(value as object).some(k=>!keys.includes(k)))throw Error()
 return value as Record<string,unknown>
}

export type ManagedMcpConnectionRecord={
 id:string
 catalogId:string
 serverName:string
 /** installing：宿主首次安装依赖中（npm ci + 逐条核对，上限 180 秒），界面显示正在安装 */
 status:'saved'|'installing'|'connected'|'error'|'pending-oauth'
 errorMessage?:string
 /** 安装失败的明确错误码（可重试）；界面按它给本地化文案 */
 errorCode?:'install-timeout'|'install-failed'
 tools?:{name:string;fullName:string;readOnly:boolean;description?:string;inputSchema?:Record<string,unknown>;annotations?:{readOnlyHint?:boolean;destructiveHint?:boolean;idempotentHint?:boolean;openWorldHint?:boolean}}[]
 sourceScopeSupport?:'unsupported'
 custom?:{title:string}
 impact?:ManagedMcpImpact
 program?:ManagedMcpProgram
 credentialState?:ManagedMcpCredentialState
 createdAt:string
 updatedAt:string
}
const recordStatuses:readonly ManagedMcpConnectionRecord['status'][]=['saved','installing','connected','error','pending-oauth']
const installErrorCodes:readonly NonNullable<ManagedMcpConnectionRecord['errorCode']>[]=['install-timeout','install-failed']
/** oauth-start 回包：授权链接（由负责人在浏览器中点击）或已连接标记；绝不含令牌 */
export type ManagedMcpOAuthStart={authorizationUrl:string}|{status:'already-connected'}
/** oauth-status 回包：授权进度；error 时附脱敏 errorMessage */
export type ManagedMcpOAuthStatus={status:'pending-oauth'|'connected'|'error';errorMessage?:string}

function readRecord(value:unknown):ManagedMcpConnectionRecord{
 try{
  const row=exact(value,['id','catalogId','serverName','status','errorMessage','errorCode','tools','sourceScopeSupport','custom','impact','program','credentialState','createdAt','updatedAt'])
  if(row.sourceScopeSupport!==undefined&&row.sourceScopeSupport!=='unsupported')throw Error()
  if(!uuid(row.id)||typeof row.catalogId!=='string'||!catalogIdPat.test(row.catalogId))throw Error()
  if(typeof row.serverName!=='string'||!serverNamePat.test(row.serverName))throw Error()
  if(!(recordStatuses as readonly unknown[]).includes(row.status))throw Error()
  if(row.errorMessage!==undefined&&(typeof row.errorMessage!=='string'||!row.errorMessage))throw Error()
  if(row.errorCode!==undefined&&!(installErrorCodes as readonly unknown[]).includes(row.errorCode))throw Error()
  if(!stamp(row.createdAt)||!stamp(row.updatedAt))throw Error()
  let tools:ManagedMcpConnectionRecord['tools']
  if(row.tools!==undefined){
   if(!Array.isArray(row.tools))throw Error()
   tools=row.tools.map(item=>{
    const t=exact(item,['name','fullName','readOnly','description','inputSchema','annotations'])
    if(typeof t.name!=='string'||!t.name||typeof t.fullName!=='string'||!t.fullName||typeof t.readOnly!=='boolean')throw Error()
    if(t.description!==undefined&&(typeof t.description!=='string'||t.description.length>32_768))throw Error()
    if(t.inputSchema!==undefined&&(!t.inputSchema||typeof t.inputSchema!=='object'||Array.isArray(t.inputSchema)||JSON.stringify(t.inputSchema).length>131_072))throw Error()
    if(t.annotations!==undefined){const annotations=exact(t.annotations,['readOnlyHint','destructiveHint','idempotentHint','openWorldHint']);if(Object.values(annotations).some(value=>typeof value!=='boolean'))throw Error()}
    return {name:t.name,fullName:t.fullName,readOnly:t.readOnly,...t.description===undefined?{}:{description:t.description as string},...t.inputSchema===undefined?{}:{inputSchema:t.inputSchema as Record<string,unknown>},...t.annotations===undefined?{}:{annotations:t.annotations as NonNullable<NonNullable<ManagedMcpConnectionRecord['tools']>[number]['annotations']>}}
   })
  }
  const rec:ManagedMcpConnectionRecord={id:(row.id as string).toLowerCase(),catalogId:row.catalogId as string,serverName:row.serverName as string,status:row.status as ManagedMcpConnectionRecord['status'],createdAt:row.createdAt as string,updatedAt:row.updatedAt as string}
  if(row.errorMessage)rec.errorMessage=row.errorMessage as string
  if(row.errorCode)rec.errorCode=row.errorCode as NonNullable<ManagedMcpConnectionRecord['errorCode']>
  if(tools)rec.tools=tools
  if(row.sourceScopeSupport==='unsupported')rec.sourceScopeSupport='unsupported'
  if(row.impact!==undefined)rec.impact=readManagedMcpImpact(row.impact)
  if(row.credentialState!==undefined)rec.credentialState=readManagedMcpCredentialState(row.credentialState)
  if(row.program!==undefined)rec.program=readManagedMcpProgram(row.program)
  if(row.custom!==undefined){const custom=exact(row.custom,['title']);if(typeof custom.title!=='string'||!custom.title.trim()||custom.title.length>120||/[\x00-\x1f\x7f]/.test(custom.title))throw Error();rec.custom={title:custom.title}}
  return rec
 }catch{throw Error('受管 MCP 连接记录格式不正确。')}
}
/** 会话工具回执与管理页面沿用同一份连接身份校验。 */
export const readManagedMcpConnectionRecord=readRecord

/** 可展示为外链的授权入口：授权服务器的 https 地址，或本地宿主的授权入口 http://127.0.0.1:<端口>/oauth/start?state=<32 位十六进制>（下发浏览器绑定 cookie 后跳转） */
export function oauthAuthorizationUrlAllowed(url:string):boolean{
 return /^https:\/\/[^/]/.test(url)||/^http:\/\/127\.0\.0\.1:\d{1,5}\/oauth\/start\?state=[0-9a-f]{32}$/.test(url)
}

function readOAuthStart(value:unknown):ManagedMcpOAuthStart{
 try{
  const row=exact(value,['authorizationUrl','status'])
  if(row.status!==undefined){
   if(row.authorizationUrl!==undefined||row.status!=='already-connected')throw Error()
   return {status:'already-connected'}
  }
  if(typeof row.authorizationUrl!=='string'||!oauthAuthorizationUrlAllowed(row.authorizationUrl))throw Error()
  return {authorizationUrl:row.authorizationUrl}
 }catch{throw Error('受管 MCP OAuth 授权回包格式不正确。')}
}

function readOAuthStatus(value:unknown):ManagedMcpOAuthStatus{
 try{
  const row=exact(value,['status','errorMessage'])
  if(row.status!=='pending-oauth'&&row.status!=='connected'&&row.status!=='error')throw Error()
  if(row.errorMessage!==undefined&&(typeof row.errorMessage!=='string'||!row.errorMessage))throw Error()
  const rec:ManagedMcpOAuthStatus={status:row.status}
  if(row.errorMessage)rec.errorMessage=row.errorMessage as string
  return rec
 }catch{throw Error('受管 MCP OAuth 状态回包格式不正确。')}
}

export async function managedMcpCredentialDefinitionDigest(entry:MarketCatalogConnectorEntry):Promise<string>{return Array.from(new Uint8Array(await sha256Digest(new TextEncoder().encode(managedMcpCredentialDefinition(entry)))),byte=>byte.toString(16).padStart(2,'0')).join('')}

export type ManagedMcpConnectionApi=ReturnType<typeof createManagedMcpConnectionApi>
export type CustomMcpAppApi=Pick<ManagedMcpConnectionApi,'getCustom'|'previewCustom'|'saveCustom'|'updateCustom'|'authorizeCustom'|'connect'|'disconnect'|'delete'>
export function hasCustomMcpAppApi(api:Partial<ManagedMcpConnectionApi>):api is CustomMcpAppApi{
 return (['getCustom','previewCustom','saveCustom','updateCustom','authorizeCustom','connect','disconnect','delete'] as const).every(key=>typeof api[key]==='function')
}
export type CustomMcpPreview={definition:CustomMcpDefinition;definitionHash:string;savedDefinitionHash?:string;authorizationConfigured:boolean;authorizedReadOnlyTools?:string[];connection?:ManagedMcpConnectionRecord}
function readCustomPreview(value:unknown):CustomMcpPreview{
 const row=exact(value,['schema','definition','definitionHash','savedDefinitionHash','connection','authorizationConfigured','authorizedReadOnlyTools','readiness','next'])
 if(row.schema!=='teloa.mcp-preview/v1'||typeof row.definitionHash!=='string'||!/^[a-f0-9]{64}$/.test(row.definitionHash))throw Error('自定义应用预览格式不正确。')
 if(typeof row.authorizationConfigured!=='boolean')throw Error('自定义应用认证状态不正确。')
 if(row.savedDefinitionHash!==undefined&&(typeof row.savedDefinitionHash!=='string'||!/^[a-f0-9]{64}$/.test(row.savedDefinitionHash)))throw Error('已保存应用定义版本不正确。')
 const tools=row.authorizedReadOnlyTools
 if(tools!==undefined&&(!row.authorizationConfigured||row.connection===undefined||!Array.isArray(tools)||tools.length>32||new Set(tools).size!==tools.length||tools.some(name=>typeof name!=='string'||!/^[A-Za-z0-9_-]{1,128}$/.test(name))))throw Error('自定义应用原只读授权清单不正确。')
 return {definition:readCustomMcpDefinition(row.definition),definitionHash:row.definitionHash,authorizationConfigured:row.authorizationConfigured,...(row.savedDefinitionHash===undefined?{}:{savedDefinitionHash:row.savedDefinitionHash as string}),...(tools===undefined?{}:{authorizedReadOnlyTools:[...tools as string[]]}),...row.connection===undefined?{}:{connection:readRecord(row.connection)}}
}
export function createManagedMcpConnectionApi(call:Call){
 const listeners=new Set<()=>void>()
 const impact=(digest?:string)=>{if(digest!==undefined&&!/^[a-f0-9]{64}$/.test(digest))throw Error('连接影响摘要不正确。');return digest===undefined?{}:{expectedImpactDigest:digest}}
 const changed=<T,>(value:T):T=>{for(const listener of listeners)listener();return value}
 const identity=(id:string,definitionHash?:string)=>{if(!uuid(id)||definitionHash!==undefined&&!/^[a-f0-9]{64}$/.test(definitionHash))throw Error('应用身份或预览版本不正确。')}
 return {
  subscribe(listener:()=>void){listeners.add(listener);return ()=>{listeners.delete(listener)}},
  async previewCustom(definition:CustomMcpDefinition){return readCustomPreview(await call('mcp-connections/preview-custom',{definition:readCustomMcpDefinition(definition)}))},
  async getCustom(id:string){identity(id);return readCustomPreview(await call('mcp-connections/get-custom',{id}))},
  async saveCustom(input:{requestId:string;definition:CustomMcpDefinition;expectedDefinitionHash:string}){
   identity(input.requestId,input.expectedDefinitionHash)
   return changed(readRecord(await call('mcp-connections/save-custom',{...input,definition:readCustomMcpDefinition(input.definition)})))
  },
  async updateCustom(input:{id:string;requestId:string;definition:CustomMcpDefinition;expectedDefinitionHash:string;expectedImpactDigest?:string|undefined}){
   identity(input.id,input.expectedDefinitionHash);identity(input.requestId)
   const {expectedImpactDigest,...fields}=input
   return changed(readRecord(await call('mcp-connections/update-custom',{...fields,...impact(expectedImpactDigest),definition:readCustomMcpDefinition(input.definition)})))
  },
  /** 仅可信浏览器控件调用；认证值不写浏览器存储或通用待恢复请求。 */
  async authorizeCustom(input:{id:string;expectedDefinitionHash:string;credentials:Record<string,string>;readOnlyTools:string[];expectedImpactDigest?:string|undefined}){
   identity(input.id,input.expectedDefinitionHash)
   if(!Array.isArray(input.readOnlyTools)||input.readOnlyTools.length>32||new Set(input.readOnlyTools).size!==input.readOnlyTools.length||input.readOnlyTools.some(v=>!/^[^\x00-\x20\x7f]{1,128}$/.test(v))||Object.values(input.credentials).some(v=>typeof v!=='string'||!v.trim()||v.length>8192||/[\x00-\x1f\x7f]/.test(v)))throw Error('请核对认证值和只读工具清单。')
   const {expectedImpactDigest,...fields}=input
   return changed(readRecord(await call('mcp-connections/authorize-custom',{...fields,...impact(expectedImpactDigest)})))
  },
  /** 添加连接器；credentials 只含配方声明字段，值均为字符串 */
  async add(catalogId:string,credentials?:Record<string,string>,expectedProgramDigest?:string,expectedCredentialDefinitionDigest?:string):Promise<ManagedMcpConnectionRecord>{
   if(typeof catalogId!=='string'||!catalogIdPat.test(catalogId))throw Error('catalogId 格式不正确。')
   // 凭据字段只允许 A-Z 开头且全大写字母数字下划线，或 bearer_<serverName> 格式
   const creds:Record<string,string>={}
   for(const [k,v] of Object.entries(credentials??{})){
    if(typeof v!=='string')throw Error('密钥值必须是字符串。')
    // oauth_* 槽由宿主写入；客户端只允许提交用户自带的 oauth_client_id
    if(/^oauth_/i.test(k)&&k!=='oauth_client_id')throw Error('密钥字段不允许提交：'+k)
    creds[k]=v
   }
   const payload:Record<string,unknown>={catalogId}
   if(expectedProgramDigest!==undefined){if(!/^[a-f0-9]{64}$/.test(expectedProgramDigest))throw Error('程序运行许可摘要格式不正确。');payload.expectedProgramDigest=expectedProgramDigest}
   if(expectedCredentialDefinitionDigest!==undefined){if(!/^[a-f0-9]{64}$/.test(expectedCredentialDefinitionDigest))throw Error('认证配置摘要格式不正确。');payload.expectedCredentialDefinitionDigest=expectedCredentialDefinitionDigest}
   if(Object.keys(creds).length>0)payload.credentials=creds
   return readRecord(await call('mcp-connections/add',payload))
  },
  /** 认证值只写专用凭据存储，不进入浏览器恢复记录，也不自动连接。 */
  async updateCredentials(input:{id:string;credentials:Record<string,string>;expectedCredentialDigest:string;expectedImpactDigest?:string|undefined}):Promise<ManagedMcpConnectionRecord>{
   identity(input.id,input.expectedCredentialDigest)
   if(!Object.keys(input.credentials).length||Object.entries(input.credentials).some(([key,value])=>/^oauth_/i.test(key)||typeof value!=='string'||!value||value.length>8192))throw Error('请填写要保存的认证值。')
   const {expectedImpactDigest,...payload}=input
   return changed(readRecord(await call('mcp-connections/update-credentials',{...payload,id:input.id.toLowerCase(),...impact(expectedImpactDigest)})))
  },
  /** 建立连接 */
  async program(catalogId:string):Promise<ManagedMcpProgram|null>{
   if(!catalogIdPat.test(catalogId))throw Error('受管 MCP 目录身份格式不正确。')
   const result=exact(await call('mcp-connections/program',{catalogId}),['program'])
   return result.program===null?null:readManagedMcpProgram(result.program)
  },
  async revokeProgram(id:string,expectedImpactDigest?:string):Promise<ManagedMcpConnectionRecord>{
   if(!uuid(id))throw Error('受管 MCP 连接 id 格式不正确。')
   return changed(readRecord(await call('mcp-connections/revoke-program',{id:id.toLowerCase(),...impact(expectedImpactDigest)})))
  },
  async connect(id:string,expectedImpactDigest?:string,expectedProgramDigest?:string):Promise<ManagedMcpConnectionRecord>{
   if(!uuid(id))throw Error('受管 MCP 连接 id 格式不正确。')
   if(expectedProgramDigest!==undefined&&!/^[a-f0-9]{64}$/.test(expectedProgramDigest))throw Error('程序运行许可摘要格式不正确。')
   return changed(readRecord(await call('mcp-connections/connect',{id:id.toLowerCase(),...impact(expectedImpactDigest),...expectedProgramDigest?{expectedProgramDigest}:{}})))
  },
  /** 断开连接（保留凭据与配置） */
  async disconnect(id:string,expectedImpactDigest?:string):Promise<ManagedMcpConnectionRecord>{
   if(!uuid(id))throw Error('受管 MCP 连接 id 格式不正确。')
   return changed(readRecord(await call('mcp-connections/disconnect',{id:id.toLowerCase(),...impact(expectedImpactDigest)})))
  },
  /** 删除连接与凭据 */
  async delete(id:string,expectedImpactDigest?:string):Promise<void>{
   if(!uuid(id))throw Error('受管 MCP 连接 id 格式不正确。')
   await call('mcp-connections/delete',{id:id.toLowerCase(),...impact(expectedImpactDigest)})
   changed(undefined)
  },
  /** 发起 OAuth 授权：只提交 {id}；回包为授权链接，由负责人在浏览器中点击完成 */
  async oauthStart(id:string,expectedImpactDigest?:string):Promise<ManagedMcpOAuthStart>{
   if(!uuid(id))throw Error('受管 MCP 连接 id 格式不正确。')
   return readOAuthStart(await call('mcp-connections/oauth-start',{id:id.toLowerCase(),...impact(expectedImpactDigest)}))
  },
  /** 查询 OAuth 授权进度：只提交 {id} */
  async oauthStatus(id:string):Promise<ManagedMcpOAuthStatus>{
   if(!uuid(id))throw Error('受管 MCP 连接 id 格式不正确。')
   return readOAuthStatus(await call('mcp-connections/oauth-status',{id:id.toLowerCase()}))
  },
  /** 获取单条连接记录 */
  async get(id:string):Promise<ManagedMcpConnectionRecord>{
   if(!uuid(id))throw Error('受管 MCP 连接 id 格式不正确。')
   return readRecord(await call('mcp-connections/get',{id:id.toLowerCase()}))
  },
  /** 列出所有受管 MCP 连接 */
  async list():Promise<ManagedMcpConnectionRecord[]>{
   let row:Record<string,unknown>
   try{row=exact(await call('mcp-connections/list',{}),['items']);if(!Array.isArray(row.items))throw Error()}
   catch{throw Error('受管 MCP 连接列表格式不正确。')}
   return (row.items as unknown[]).map(readRecord)
  },
 }
}
