import test from 'node:test'
import assert from 'node:assert/strict'
import {createRuntime,autoReview,defineTool,createUserMessage,toolResponse,textResponse} from '../../../tests/native-auto-review-fixture.mjs'
import {registerNativeAutoReviewGuard} from '../src/native-auto-review-guard.ts'
import {registerTaskToolGuard} from '../src/task-tool-guard.ts'
import {registerManagedMcpWriteApproval} from '../src/managed-mcp-connections.ts'
import {createSkillHttpAuthorizer,skillHttpToolName} from '../src/skill-http-authorization.ts'
import {registerSkillHttpApplicationTool} from '../src/application-skill-http.ts'
import {randomUUID} from 'node:crypto'
import {WorkError,applicationCallAllowed,applicationGrantRule,readApplicationConnection} from '@teloa/contract'
import {applicationDefinition} from '../../backend/tests/fixtures/application-package.ts'
import {skillHttpSource} from '../../contract/tests/fixtures/application-skill-http.ts'

for(const mode of ['danger-full-access','workspace-write'])test(`生产守卫顺序：最后授权读期间切换 ${mode} 不能沿用 Auto 结果`,async t=>{
 const {ctx,adapter,create}=await createRuntime(t),agent=await create('late-permission-change-'+mode)
 await ctx.plugin(autoReview);ctx.permissionPresets.set(agent.session,'auto')
 let reads=0,bodies=0
 const read=async()=>{
  // 岗位前置与派发前复核：最后一次异步岗位读取后只能同步复核原生权限。
  if(++reads===2){await Promise.resolve();ctx.permissionPresets.set(agent.session,mode)}
  return {nativeRequestId:'review-request',allowedTools:['probe']}
 }
 ctx.tools.register(defineTool({name:'probe',description:'Synthetic fixture.',parameters:{},output:{schema:{type:'string'},render:(_args,value)=>[{type:'text',text:value}]},execute:async()=>{bodies++;return 'synthetic'}}))
 registerNativeAutoReviewGuard(ctx,async()=>({nativeRequestId:'review-request',allowedTools:['probe']}))
 registerTaskToolGuard(ctx,read)
 adapter.script.push(toolResponse('probe','late-change'),textResponse(JSON.stringify({risk:'low',decision:'allow'})),textResponse('done'))
 agent.followup(createUserMessage({source:{kind:'user',rpcId:'review-request'},content:[{type:'text',text:'Run the fixture.'}]}));await agent.whenIdle()
 assert.equal(reads,2);assert.equal(bodies,0)
 const result=agent.session.snapshotEvents().find(event=>event.type==='tool/result')
 assert.equal(result.data.message.isError,true)
 assert.match(JSON.stringify(result.data.message),/权限模式已变化/)
})

// 使用官方审核插件、Agent 循环与工具运行器；脚本化模型只验证授权协议，不代表风险识别质量。
for(const scenario of ['allow','confirm','reject','review-failed','scope-denied','arguments-denied','cancel','revoked','permission-changed','permission-lowered','tool-replaced','child','restricted-child-revoked'])test(`受管原生 Auto review 真循环：${scenario}`,async t=>{
 const {ctx,adapter,create}=await createRuntime(t),root=await create('managed-auto-root')
 const agent=scenario.includes('child')?await create('managed-auto-child',{origin:'subagent',parentSession:root.session.id,delegationDepth:1}):root
 await ctx.plugin(autoReview)
 ctx.permissionPresets.set(root.session,'auto')
 if(agent!==root){
  if(scenario==='child'){ctx.permissionPresets.set(agent.session,'auto');agent.session.append('approval/policy',{policy:'never'})}
  root.session.append('turn/start',{turn:0})
  root.session.append('user/message',createUserMessage({source:{kind:'user',rpcId:'review-request'},content:[{type:'text',text:'Write the synthetic fixture result.'}]}),{surfaceOp:'append'})
 }
 let bodies=0,asks=0,revoked=false
 const ids=[]
 const read=async id=>{ids.push(id);return {nativeRequestId:'review-request',allowedTools:scenario==='scope-denied'||revoked?[]:['mcp_write'],argumentRules:[{name:'mcp_write',allowed:[{target:'synthetic'}]}]}}
 const register=()=>ctx.tools.register(defineTool({name:'mcp_write',description:'Write only the synthetic fixture result.',parameters:{target:{type:'string'}},output:{schema:{type:'string'},render:(_args,value)=>[{type:'text',text:value}]},execute:async()=>{bodies++;return 'synthetic'}}))
 const removeTool=register()
 registerManagedMcpWriteApproval(ctx,name=>name==='mcp_write'?'测试连接':undefined)
 registerTaskToolGuard(ctx,read)
 registerNativeAutoReviewGuard(ctx,read)
 ctx.on('approval/request',async()=>{asks++;if(scenario==='cancel')agent.cancel();if(scenario==='revoked'||scenario==='restricted-child-revoked')revoked=true;if(scenario==='permission-changed'||scenario==='permission-lowered')ctx.permissionPresets.set(agent.session,scenario==='permission-lowered'?'workspace-write':'danger-full-access');if(scenario==='tool-replaced'){removeTool();register()}return scenario==='reject'?'rejected':'allowed-once'})
 const response=toolResponse('mcp_write','review-call'),args=JSON.stringify({target:scenario==='arguments-denied'?'outside':'synthetic'})
 response[1].argumentsDelta=args;response[2].block.arguments=args
 const needsApproval=['confirm','reject','cancel','revoked','permission-changed','permission-lowered','tool-replaced'].includes(scenario)
 adapter.script.push(response,...(scenario==='restricted-child-revoked'?[]:[textResponse(scenario==='review-failed'?'invalid review':JSON.stringify({risk:needsApproval?'medium':'low',decision:needsApproval?'deny':'allow'}))]),textResponse('done'))
 agent.followup(createUserMessage({source:{kind:'user',rpcId:'review-request'},content:[{type:'text',text:'Write the synthetic fixture result.'}]}));await agent.whenIdle()
 const results=agent.session.snapshotEvents().filter(event=>event.type==='tool/result')
 const allowed=['allow','confirm','child'].includes(scenario)
 assert.equal(bodies,allowed?1:0)
 assert.equal(asks,needsApproval||scenario==='restricted-child-revoked'?1:0)
 if(scenario!=='cancel'){assert.equal(results.length,1);assert.equal(results[0].data.message.isError,!allowed)}
 assert.ok(ids.length>0);assert.ok(ids.every(id=>id===root.session.id))
})

for(const review of ['read','allow','reject','revoked','source-changed'])test(`受管 Auto 的 Skill 应用操作遵循原生 ${review} 审核和独立权限`,async t=>{
 const {ctx,adapter,create}=await createRuntime(t),agent=await create('managed-auto-skill-'+review)
 await ctx.plugin(autoReview);ctx.permissionPresets.set(agent.session,'auto')
 let bodies=0,asks=0,active=true,source=skillHttpSource()
 const definition=applicationDefinition(),connection=readApplicationConnection({id:randomUUID(),version:1,libraryEntryId:randomUUID(),name:'日志',environment:'验收',baseUrl:'https://fixture.example',network:'public',state:'active',definition}),run={id:randomUUID(),roleId:randomUUID(),sessionId:agent.session.id}
 const permission={application:'example.apps/logs',connectionId:connection.id,operation:'search',parameterLimits:'{}',confirmation:review==='read'?'never':'always'},audit=[]
 const read=async()=>({nativeRequestId:'review-request',allowedTools:[skillHttpToolName,'teloa_application_call'],argumentRules:[{name:skillHttpToolName,allowed:[{skill:source.skill}]},applicationGrantRule([permission])]})
 const service={materials:{read:async()=>({token:'synthetic-key'})},authorize:async()=>{if(!active)throw new WorkError('teloa/forbidden','应用权限已撤销');return {fixed:{connection,bindingId:randomUUID()},credential:null,materialId:'material',grant:permission}},beginCall:async(_owner,event)=>{audit.push(event);return {send:true}},finishCall:async(_owner,_id,value)=>{audit.push({value})}}
 registerSkillHttpApplicationTool(ctx,{
  owner:'synthetic-owner',service:async()=>service,source:async()=>source,visible:async()=>true,
  skillCaller:createSkillHttpAuthorizer({agents:ctx.agents,isRouting:()=>false,policy:read,run:async()=>({...run,skills:[{name:source.skill,provider:'teloa-market',managed:{installationId:source.installationId}}]}),selectedInstallation:async()=>source.installationId,ordinary:async()=>{throw Error('not an owner chat')}}),
  caller:async(_exec,args)=>{if(!applicationCallAllowed((await read()).argumentRules,args))throw new WorkError('teloa/forbidden','应用操作未授权');return run},approvalPolicy:exec=>ctx.approval.overrideOf(exec.agent.session),
  transport:{request:async(_connection,request,_signal,_identity,beforeSend)=>{await beforeSend();assert.equal(request.headers.authorization,'Bearer synthetic-key');assert.equal(request.url.pathname,'/search');bodies++;return new Response('{"synthetic":true}',{status:200,headers:{'content-type':'application/json'}})},dispose:()=>{}},
 })
 registerTaskToolGuard(ctx,read);registerNativeAutoReviewGuard(ctx,read)
 ctx.on('approval/request',async()=>{asks++;if(review==='revoked')active=false;if(review==='source-changed')source={...source,bundleHash:'d'.repeat(64)};return review==='reject'?'rejected':'allowed-once'})
 const response=toolResponse(skillHttpToolName,'skill-call'),args=JSON.stringify({skill:source.skill,application:'example.apps/logs',operation:'search',parameters:'{"query":"error"}'})
 response[1].argumentsDelta=args;response[2].block.arguments=args
 adapter.script.push(response,textResponse(JSON.stringify({risk:['allow','read'].includes(review)?'low':'medium',decision:['allow','read'].includes(review)?'allow':'deny'})),textResponse('done'))
 agent.followup(createUserMessage({source:{kind:'user',rpcId:'review-request'},content:[{type:'text',text:'Search the authorized fixture application.'}]}));await agent.whenIdle()
 assert.equal(bodies,['allow','read'].includes(review)?1:0);assert.equal(asks,review==='read'?0:1,'显式单次确认不能由 Auto 结果替代')
 const results=agent.session.snapshotEvents().filter(event=>event.type==='tool/result');assert.equal(results.length,1);assert.equal(results[0].data.message.isError,!['allow','read'].includes(review))
 if(['allow','read'].includes(review))assert.deepEqual(audit[0].requestMetadata.source,source)
 assert.doesNotMatch(JSON.stringify(audit),/synthetic-key/)
})
