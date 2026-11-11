import {applicationAccessEndpoints,applicationFields,readApplicationExecutorStatus,readApplicationTargetContext,readApplicationTargetReferenceRequest,WorkError,type ApplicationTargetContext,type ApplicationExecutorStatus} from '@teloa/contract'
import type {ApplicationAccessService,RoleToolGrantService} from '@teloa/backend'
import type {createApplicationOAuthLogin} from './application-oauth-login.ts'

/** 仅当前本人浏览器装配。模型工具和员工会话没有配置、取密钥或代授入口。 */
export function createApplicationAccessHandler(owner:string,get:()=>Promise<ApplicationAccessService>,discover?:(input:unknown,assertCurrent:()=>void)=>Promise<unknown>,conversation?:(context:ApplicationTargetContext)=>Promise<string>,executor?:()=>Promise<ApplicationExecutorStatus>,roleGrants?:(service:ApplicationAccessService)=>RoleToolGrantService,oauthLogin?:ReturnType<typeof createApplicationOAuthLogin>){return async(endpoint:string,input:unknown,assertCurrent:()=>void,assertBrowser=assertCurrent)=>{
 if(!(applicationAccessEndpoints as readonly string[]).includes(endpoint))throw new WorkError('teloa/not-found','未提供此应用配置接口。')
 assertCurrent()
 if(endpoint==='applications/oauth/metadata'||endpoint==='applications/oauth/redirect'||endpoint==='applications/oauth/start'||endpoint==='applications/oauth/status'){
  if(!oauthLogin)throw new WorkError('teloa/unavailable','当前宿主未提供 OAuth 用户登录。')
  return oauthLogin.handle(endpoint,input,assertCurrent,assertBrowser)
 }
 if(endpoint==='applications/executor'){applicationFields(input,[]);const result=readApplicationExecutorStatus(executor?await executor():{state:'unconfigured'});assertCurrent();return result}
 const service=await get();assertCurrent()
 if(endpoint==='applications/presets/list'){const result=await service.packagePresets(owner,input);assertCurrent();return result}
 if(endpoint==='applications/presets/adopt'){
  if(!roleGrants)throw new WorkError('teloa/unavailable','当前宿主没有接入员工工具授权。')
  const result=await service.adoptPackagePreset(owner,input,roleGrants(service),assertCurrent);assertCurrent();return result
 }
 if(endpoint==='applications/conversation-targets/list'||endpoint==='applications/conversation-targets/select'){
  const selection=endpoint.endsWith('/select'),request=selection?readApplicationTargetReferenceRequest(input):readApplicationTargetContext(input)
  if(!conversation)throw new WorkError('teloa/forbidden','当前会话不能选择应用目标。')
  const boundary=await conversation(request);assertCurrent()
  const result=selection?await service.selectConversationTarget(owner,request,assertCurrent):await service.conversationTargetCandidates(owner,request)
  if(await conversation(request)!==boundary)throw new WorkError('teloa/version-conflict','选择期间会话上下文已变化，请重新选择连接。')
  assertCurrent();return result
 }
 if(endpoint==='applications/discover'){if(!discover)throw new WorkError('teloa/unavailable','MCP 发现执行器尚未接入。');const result=await discover(input,assertCurrent);assertCurrent();return result}
 if(endpoint==='applications/program-permission'){const result=await service.saveProgramPermission(owner,input,assertCurrent);assertCurrent();return result}
 const result=endpoint==='applications/task-targets/get'?await service.taskTargets(owner,input):endpoint==='applications/task-targets/save'?await service.saveTaskTargets(owner,input,assertCurrent):endpoint==='applications/project-targets/get'?await service.projectTargets(owner,input):endpoint==='applications/project-targets/save'?await service.saveProjectTargets(owner,input,assertCurrent):endpoint==='applications/selections'?await service.saveSelections(owner,input,assertCurrent):endpoint==='applications/list'?await service.list(owner,input):endpoint==='applications/connection'?await service.saveConnection(owner,input,assertCurrent):endpoint==='applications/credential'?await service.saveCredential(owner,input,assertCurrent):endpoint==='applications/proxy-credential'?await service.saveProxyCredential(owner,input,assertCurrent):endpoint==='applications/binding'?await service.saveBinding(owner,input,assertCurrent):endpoint==='applications/default'?await service.saveDefault(owner,input,assertCurrent):await service.saveOwnerPermissions(owner,input,assertCurrent)
 assertCurrent();return result
}}
