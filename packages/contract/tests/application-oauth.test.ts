import test from 'node:test'
import assert from 'node:assert/strict'
import {randomUUID} from 'node:crypto'
import {readApplicationOAuth} from '../src/application-oauth.ts'
import {readApplicationDefinition} from '../src/application-definition.ts'
import {readApplicationConnection,applicationConnectionExecutionIdentity} from '../src/application-access.ts'
const oauth={grant:'client_credentials',tokenEndpoint:'https://identity.example/oauth/token',network:'public',clientAuthentication:'client_secret_basic'}
const definition={format:'teloa.application/v1',identity:{namespace:'example.apps',name:'oauth'},version:'1.0.0',title:'OAuth',description:'客户端凭据',authentication:{kind:'oauth2',scopes:['logs.read']},capabilities:{kind:'http',operations:[],restrictedHttp:true},companionSkills:[]}
test('OAuth 令牌配置只接受固定 HTTPS 目标，不保存凭据或用户交互状态',()=>{
 assert.deepEqual(readApplicationOAuth(oauth),oauth)
 for(const tokenEndpoint of ['http://localhost/token','https://user:secret@id.example/token','https://id.example/token?secret=value','https://id.example/token#fragment','https://id.example/a/../token','https://id.example/%2fadmin','https://id.example/\\token'])assert.throws(()=>readApplicationOAuth({...oauth,network:'private',tokenEndpoint}))
 for(const value of [{...oauth,clientSecret:'secret'},{...oauth,grant:'authorization_code'},{...oauth,clientAuthentication:'none'},{...oauth,redirectUri:'https://platform.example'}])assert.throws(()=>readApplicationOAuth(value))
})
test('OAuth 连接和执行身份固定令牌端点，普通改名保持身份，其他认证不能夹带 OAuth',()=>{
 const c=readApplicationConnection({id:randomUUID(),version:1,authorizationVersion:1,libraryEntryId:randomUUID(),name:'OAuth',environment:'生产',baseUrl:'https://api.example',network:'public',oauth,state:'active',definition})
 assert.deepEqual(applicationConnectionExecutionIdentity(c),applicationConnectionExecutionIdentity({...c,name:'改名',version:2}))
 assert.notDeepEqual(applicationConnectionExecutionIdentity(c),applicationConnectionExecutionIdentity({...c,oauth:{...c.oauth!,tokenEndpoint:'https://other.example/token'}}))
 assert.throws(()=>readApplicationConnection({...c,definition:{...definition,authentication:{kind:'bearer'}}}))
})
test('OAuth scope 使用协议字符集合，不允许空格、重复、引号、反斜杠或非 ASCII 字符',()=>{
 for(const scopes of [['logs read'],['read','read'],['read"'],['read\\'],['读取']])assert.throws(()=>readApplicationDefinition({...definition,authentication:{kind:'oauth2',scopes}}))
 assert.deepEqual(readApplicationDefinition({...definition,authentication:{kind:'oauth2',scopes:['https://api.example/read','logs:read','!#$%&()*+,-./:;<=>?@[]^_`{|}~']}}).authentication,{kind:'oauth2',scopes:['https://api.example/read','logs:read','!#$%&()*+,-./:;<=>?@[]^_`{|}~']})
})
