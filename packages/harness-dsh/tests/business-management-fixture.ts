import type {BusinessConversationAuthorizationPorts} from '../src/business-conversation-authorization.ts'

/** 默认模拟已选择 SOC 的本人平台身份；边界测试可逐个替换权威读口。 */
export function businessManagementFixture(owner:string,overrides:Partial<BusinessConversationAuthorizationPorts>={}):BusinessConversationAuthorizationPorts{
 return {owner,conversation:async sessionId=>({ownerId:owner,sessionId,status:'ready'}),readTaskPolicy:async()=>null,
  isRoleConversation:async()=>false,requestedRoleId:async()=>null,isTaskConversation:async()=>false,binding:async()=>undefined,
  context:async sessionId=>({sessionId,scopeId:'SOC',roleId:null,version:1,locked:true}),scopes:async()=>[{scope:'SOC',title:'安全运营'},{scope:'AppSec',title:'应用安全'}],...overrides}
}
