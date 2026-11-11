import test from 'node:test'
import assert from 'node:assert/strict'
import {randomUUID} from 'node:crypto'
import {readApplicationOAuth} from '../src/application-oauth.ts'
import {readApplicationOAuthLoginRequest,readApplicationOAuthLoginStatus,readApplicationOAuthRedirect,readApplicationOAuthStart} from '../src/application-oauth-login.ts'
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

test('用户登录固定授权服务和账号查询端点，浏览器状态只返回身份引用',()=>{
 const code={...oauth,grant:'authorization_code',clientAuthentication:'none',clientId:'client',issuer:'https://identity.example',authorizationEndpoint:'https://identity.example/oauth/authorize',accountEndpoint:'https://identity.example/account',subjectField:'sub'}
 assert.deepEqual(readApplicationOAuth(code),code)
 for(const patch of [{clientSecret:'private'},{redirectUri:'https://other.example'},{issuer:'https://identity.example#fragment'},{accountEndpoint:'http://identity.example/account'},{authorizationEndpoint:'https://identity.example/authorize?redirect_uri=x'},{subjectField:'a[b]'},{clientId:''}])assert.throws(()=>readApplicationOAuth({...code,...patch}))
 assert.throws(()=>readApplicationConnection({id:randomUUID(),version:1,libraryEntryId:randomUUID(),name:'登录账号',environment:'生产',baseUrl:'http://api.example',network:'private',oauth:code,state:'active',definition}))
 const credentialId=randomUUID(),start={connectionId:randomUUID(),expectedConnectionVersion:1,expectedCredentialVersion:0,name:'员工账号'}
 assert.deepEqual(readApplicationOAuthLoginRequest(start),start)
 assert.throws(()=>readApplicationOAuthLoginRequest({...start,upstreamSubject:'someone'}))
 assert.throws(()=>readApplicationOAuthLoginRequest({...start,credentialId}))
 assert.deepEqual(readApplicationOAuthLoginStatus({state:'saved',credentialId}),{state:'saved',credentialId})
 assert.throws(()=>readApplicationOAuthLoginStatus({state:'saved',credentialId,accessToken:'private'}))
 const state='a'.repeat(43),base='http://127.0.0.1:8765/application-oauth'
 assert.equal(readApplicationOAuthRedirect({redirectUri:base+'/callback/'+'a'.repeat(64)}),base+'/callback/'+'a'.repeat(64))
 assert.deepEqual(readApplicationOAuthStart({state,startUrl:base+'/start?state='+state}),{state,startUrl:base+'/start?state='+state})
 for(const startUrl of [base+'/start?state='+state+'&code=secret','javascript:alert(1)','http://identity.example/application-oauth/start?state='+state])assert.throws(()=>readApplicationOAuthStart({state,startUrl}))
})
