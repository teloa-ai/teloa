import test from 'node:test'
import assert from 'node:assert/strict'
import {createIndustryLoadApi,readUnloadBlockers} from '../src/client/industry-load-api.ts'
import {skillProgramDigest} from '@teloa/contract'

const requestId='12345678-1234-4234-8234-123456789012',contentId='22345678-1234-4234-8234-123456789012',spaceId='32345678-1234-4234-8234-123456789012',loadId='42345678-1234-4234-8234-123456789012',roleId='52345678-1234-4234-8234-123456789012',skillId='62345678-1234-4234-8234-123456789012',hash='a'.repeat(64)
const input={requestId,contentId,contentHash:hash,target:{kind:'new' as const,spaceId,name:' 安全运营 '}}
const record={id:loadId,ownerId:'owner',contentId,contentHash:hash,templateId:'security-template',templateVersion:'1.2.0',templateTitle:'安全模板',domain:'security',scope:'SOC',description:'安全工作资源',targetVersion:1,space:{id:spaceId,name:'安全运营',version:1,scope:'SOC'},items:[{localId:'analyst',instanceId:roleId,kind:'role',title:'分析岗位',version:'1.0.0',required:true,status:'pending-adapter'},{localId:'optional-skill',instanceId:skillId,kind:'skill',title:'可选 Skill',version:'1.0.0',required:false,status:'skipped'}],relations:[],entrypoints:[roleId],createdAt:'2026-09-12T00:00:00.000Z',mappingHash:'b'.repeat(64),status:'active'}
test('程序准备只接受一致的安装摘要和节点状态，未许可或节点未就绪不能显示就绪',async()=>{
 const source={skill:'logs',installationId:contentId,bundleHash:hash},digest=skillProgramDigest(source),program={source,digest,availability:'enabled',availabilityVersion:1,permission:null,scripts:2}
 const row={itemInstanceId:skillId,kind:'skill',title:'日志查询',state:'needs-user',step:null,entry:'skill-program',program}
 const readiness={loadId,status:'active',title:'调查',version:'1.0.0',digest:hash,counts:{ready:0,auto:0,needsUser:1,optional:0,pending:0},rows:[row],executor:{state:'unconfigured'}}
 assert.deepEqual(await createIndustryLoadApi(async()=>readiness).readiness(loadId),readiness)
 const granted={...program,permission:{installationId:contentId,digest,version:1,state:'granted'}},ready={...readiness,executor:{state:'ready'},counts:{...readiness.counts,ready:1,needsUser:0},rows:[{...row,state:'ready',entry:null,program:granted}]}
 assert.deepEqual(await createIndustryLoadApi(async()=>ready).readiness(loadId),ready)
 for(const invalid of [
  {...readiness,executor:undefined},{...readiness,executor:{state:'ready',token:'private'}},
  ...[{program:undefined},{program:{...program,scripts:0}},{kind:'role'},{step:'skill'}].map(change=>({...readiness,rows:[{...row,...change}]})),
  {...ready,executor:{state:'unavailable'}},{...ready,rows:[{...ready.rows[0],program}]},{...ready,rows:[{...ready.rows[0],program:{...granted,availability:'disabled'}}]}
 ])await assert.rejects(createIndustryLoadApi(async()=>invalid).readiness(loadId),/格式/)
})
test('恢复加载保留历史修订来源和原员工引用，缺少血缘或夹带未知字段不能读取',async()=>{
 const row={...record,restoration:{loadId:contentId,configurationVersion:3,configurationHash:hash,requestId},items:[{...record.items[0],carriedFrom:requestId}],entrypoints:[]}
 assert.deepEqual(await createIndustryLoadApi(async()=>row).get(loadId),row)
 for(const bad of [{...row,restoration:{...row.restoration,loadId}},{...row,restoration:{...row.restoration,configurationHash:'bad'}},{...row,restoration:undefined},{...row,restoration:{...row.restoration,grant:true}},{...row,items:[{...row.items[0],kind:'skill'}]}])await assert.rejects(createIndustryLoadApi(async()=>bad).get(loadId))
})

test('包知识覆盖确认绑定原请求，未知结果恢复保留已确认digest',async()=>{
 let raw:string|null=null,fail=true;const calls:unknown[]=[],journal={read:()=>raw,write:(value:string)=>{raw=value},clear:()=>{raw=null}},confirmed={...input,knowledgeResetDigest:'c'.repeat(64)}
 const call=async(method:string,payload:unknown)=>{calls.push([method,payload]);if(fail){fail=false;throw Error('结果未知')}return record}
 await assert.rejects(createIndustryLoadApi(call,journal).create(confirmed))
 const api=createIndustryLoadApi(call,journal);assert.equal(api.pending()?.knowledgeResetDigest,confirmed.knowledgeResetDigest)
 await assert.rejects(api.create({...confirmed,knowledgeResetDigest:'d'.repeat(64)}),/原请求/)
 await api.recover();assert.deepEqual(calls[0],calls[1]);assert.equal(raw,null)
 await assert.rejects(createIndustryLoadApi(async()=>record).create({...input,knowledgeResetDigest:'invalid'}),/格式/)
})
test('知识覆盖预览固定加载映射及候选内容，拒绝异常清单',async()=>{
 const preview={digest:hash,documents:[{roleId,resourceId:skillId,knowledgeId:contentId,bodyVersion:2,contentHash:hash,title:'本地调查手册'}]},target={loadId,expectedMappingHash:record.mappingHash,candidateContentId:contentId,candidateContentHash:hash},calls:unknown[]=[]
 assert.deepEqual(await createIndustryLoadApi(async(method,payload)=>{calls.push([method,payload]);return preview}).previewKnowledgeReset(target),preview)
 assert.deepEqual(calls,[['industry-loads/knowledge-reset-preview',target]])
 const selected={...target,choices:{resources:{guide:'keep' as const},roles:{},relations:'keep' as const,entrypoints:'keep' as const,positioning:'keep' as const}}
 const selectedCalls:unknown[]=[]
 assert.deepEqual(await createIndustryLoadApi(async(method,payload)=>{selectedCalls.push([method,payload]);return preview}).previewKnowledgeReset(selected),preview)
 assert.deepEqual(selectedCalls,[['industry-loads/knowledge-reset-preview',selected]])
 await assert.rejects(createIndustryLoadApi(async()=>{throw Error('非法选择不应发起请求')}).previewKnowledgeReset({...selected,choices:{...selected.choices,resources:{guide:'unknown' as never}}}),/资源处理方式不正确/)
 for(const bad of [{...preview,digest:'bad'},{...preview,documents:[{...preview.documents[0],bodyVersion:0}]},{...preview,documents:[...preview.documents,...preview.documents]}])await assert.rejects(createIndustryLoadApi(async()=>bad).previewKnowledgeReset(target))
 await assert.rejects(createIndustryLoadApi(async()=>preview).previewKnowledgeReset({loadId,expectedMappingHash:hash,candidateContentId:contentId}))
})

const modelDependency={catalogId:'teloa.model.sensevoice',version:'1.0.0',usage:'speech-to-text',required:true}
test('v3 加载记录保留模型依赖，非法资源类型或非固定声明不能被静默丢弃',async()=>{
 const withModel={...record,items:[{...record.items[1],status:'pending-adapter',modelDependencies:[modelDependency]}],entrypoints:[skillId]}
 assert.deepEqual(await createIndustryLoadApi(async()=>withModel).get(loadId),withModel)
 for(const change of [
  {kind:'knowledge'},
  {modelDependencies:[]},
  {modelDependencies:[{...modelDependency,version:'latest'}]},
  {modelDependencies:[{...modelDependency,required:'true'}]},
  {modelDependencies:[{...modelDependency,url:'https://example.com/weights'}]},
  {modelDependencies:[modelDependency,modelDependency]},
 ])await assert.rejects(createIndustryLoadApi(async()=>({...withModel,items:[{...withModel.items[0],...change}]})).get(loadId),/格式/)
})

test('模型 readiness RPC 保留所有实际阶段、必需标记和入口；拒绝异常状态与扩展字段',async()=>{
 const model={...modelDependency,title:'SenseVoice 本地语音',phase:'disabled'}
 const row={itemInstanceId:skillId,kind:'skill',title:'录音整理',state:'needs-user',step:null,entry:'model-settings',models:[model]}
 const readiness={loadId,status:'active',title:'录音整理',version:'1.0.0',digest:hash,counts:{ready:0,auto:0,needsUser:1,optional:0,pending:0},rows:[row]}
 for(const phase of ['unsupported','disabled','unprepared','checking','downloading','loading','waking','ready','standby','cancelling','cancelled','failed','unavailable'])for(const required of [true,false]){
  const expected={...readiness,rows:[{...row,models:[{...model,phase,required}]}]}
  assert.deepEqual(await createIndustryLoadApi(async()=>expected).readiness(loadId),expected)
  const receipt={loadId,digest:hash,results:[],readiness:expected}
  assert.deepEqual((await createIndustryLoadApi(async()=>receipt).prepare(loadId,hash)).readiness,expected)
 }
 // 公开载荷只在分享接收明确要求时附带 activate:false；缺省与非 false 的选项都不改变原一键准备请求。
 const sent:unknown[]=[],api=createIndustryLoadApi(async(_method,payload)=>{sent.push(payload);return {loadId,digest:hash,results:[],readiness}})
 await api.prepare(loadId,hash);await api.prepare(loadId,hash,{activate:false});await api.prepare(loadId,hash,{activate:undefined as never})
 assert.deepEqual(sent,[{loadId,expectedDigest:hash},{loadId,expectedDigest:hash,activate:false},{loadId,expectedDigest:hash}])
 for(const invalid of [
  [],[{...model,phase:'installed'}],[{...model,required:1}],[{...model,version:'^1.0.0'}],[{...model,title:''}],
  [{...model,downloadUrl:'https://example.com/weights'}],[model,model],
 ])await assert.rejects(createIndustryLoadApi(async()=>({...readiness,rows:[{...row,models:invalid}]})).readiness(loadId),/格式/)
 // 旧方案没有模型字段时不增加虚构状态，也不改变原有入口。
 const legacy={...readiness,rows:[{itemInstanceId:skillId,kind:'skill',title:'研究方法',state:'needs-user',step:null,entry:'skill-confirm'}]}
 assert.deepEqual(await createIndustryLoadApi(async()=>legacy).readiness(loadId),legacy)
})

test('创建失败保留完整固定请求，恢复重放同一参数且成功才清理',async()=>{
 let raw:string|null=null,fail=true;const calls:unknown[]=[]
 const journal={read:()=>raw,write:(value:string)=>{raw=value},clear:()=>{raw=null}}
 const call=async(method:string,payload:unknown)=>{calls.push([method,payload]);if(fail){fail=false;throw Error('连接断开')}return record}
 await assert.rejects(createIndustryLoadApi(call,journal).create(input),/连接断开/)
 const api=createIndustryLoadApi(call,journal);assert.deepEqual(api.pending(),{...input,target:{...input.target,name:'安全运营'}})
 assert.deepEqual(await api.recover(),record);assert.deepEqual(calls[0],calls[1]);assert.equal(raw,null)
})

test('已安装但待本人关联的技能入口保持严格语义，不可冒充其他资源或就绪状态',async()=>{
 const row={itemInstanceId:skillId,kind:'skill',title:'调查方法',state:'needs-user',step:null,entry:'skill-link'}
 const readiness={loadId,status:'active',title:'调查',version:'1.3.1',digest:hash,counts:{ready:0,auto:0,needsUser:1,optional:0,pending:0},rows:[row]}
 assert.deepEqual(await createIndustryLoadApi(async()=>readiness).readiness(loadId),readiness)
 for(const change of [{kind:'role'},{state:'ready'},{step:'skill'}])await assert.rejects(createIndustryLoadApi(async()=>({...readiness,rows:[{...row,...change}]})).readiness(loadId),/格式/)
})

test('同一待核对请求不能更换来源或目标，日志写失败时不调用服务',async()=>{
 let raw:string|null=null,calls=0;const journal={read:()=>raw,write:(value:string)=>{raw=value},clear:()=>{raw=null}}
 await assert.rejects(createIndustryLoadApi(async()=>{calls++;throw Error('未知')},journal).create(input),/未知/)
 await assert.rejects(createIndustryLoadApi(async()=>record,journal).create({...input,contentHash:'b'.repeat(64)}),/原请求/)
 const broken=createIndustryLoadApi(async()=>{calls++;return record},{read:()=>null,write:()=>{throw Error('无法保存')},clear:()=>{}})
 await assert.rejects(broken.create(input),/无法保存/);assert.equal(calls,1)
})

test('get与list使用固定端点并严格解析记录',async()=>{
 const calls:unknown[]=[];const api=createIndustryLoadApi(async(method,payload)=>{calls.push([method,payload]);return method==='industry-loads/list'?{items:[record]}:record})
 assert.deepEqual(await api.get(loadId),record);assert.deepEqual(await api.list(),[record])
 assert.deepEqual(calls,[['industry-loads/get',{loadId}],['industry-loads/list',{}]])
})

test('团队加载包含业务看板配置时保留完整记录，不使整个已添加目录读取失败',async()=>{
 const configuration={...record.items[1],localId:'sales-dashboard',kind:'business-configuration',title:'销售看板',required:true,status:'instantiated'}
 const loaded={...record,items:[record.items[0],configuration]}
 const api=createIndustryLoadApi(async method=>method==='industry-loads/list'?{items:[loaded]}:loaded)
 assert.deepEqual(await api.get(loadId),loaded)
 assert.deepEqual(await api.list(),[loaded])
 await assert.rejects(createIndustryLoadApi(async()=>({...loaded,items:[{...configuration,kind:'unknown-configuration'}]})).get(loadId),/格式/)
})

test('拒绝损坏身份、状态、空间、关系与重复资源',async()=>{
 const bad=[
  {...record,id:'bad'},
  {...record,space:{...record.space,scope:'  '}},
  {...record,targetVersion:2},
  {...record,items:[record.items[0],record.items[0]]},
  {...record,items:[{...record.items[0],status:'ready'}]},
  {...record,items:[{...record.items[0],status:'skipped'}]},
  {...record,relations:[{kind:'role-skill',from:roleId,to:'72345678-1234-4234-8234-123456789012'}]},
 ]
 for(const value of bad)await assert.rejects(createIndustryLoadApi(async()=>value).get(loadId),/格式/)
 assert.deepEqual(await createIndustryLoadApi(async()=>({...record,relations:[{kind:'role-skill',from:roleId,to:skillId}],entrypoints:[skillId]})).get(loadId),{...record,relations:[{kind:'role-skill',from:roleId,to:skillId}],entrypoints:[skillId]})
 await assert.rejects(createIndustryLoadApi(async()=>({items:[record,record]})).list(),/重复/)
 await assert.rejects(createIndustryLoadApi(async()=>({items:[],extra:true})).list(),/目录格式/)
 await assert.rejects(createIndustryLoadApi(async()=>({items:[record,{...record,id:'82345678-1234-4234-8234-123456789012',contentId:'92345678-1234-4234-8234-123456789012',contentHash:'b'.repeat(64),space:{...record.space,version:2}}]})).list(),/空间现状不一致/)
})

test('请求与恢复日志严格校验',async()=>{
 await assert.rejects(createIndustryLoadApi(async()=>record).create({...input,requestId:'bad'}),/请求格式/)
 const api=createIndustryLoadApi(async()=>record,{read:()=>JSON.stringify({schema:'teloa.industry-load-create/v1',request:{...input,target:{kind:'new',spaceId,name:'x',extra:true}}}),write:()=>{},clear:()=>{}})
 assert.equal(api.recoveryMessage()?.code,'teloa/storage-corrupt');await assert.rejects(api.recover(),(error:unknown)=>(error as {code?:unknown})?.code==='teloa/storage-corrupt')
})
test('服务明确拒绝释放请求，未知错误与坏回包仍保留',async()=>{
 for(const [failure,kept] of [[Object.assign(Error('拒绝'),{rejected:true,code:'teloa/version-conflict'}),false],[Error('断线'),true]] as const){let raw:string|null=null;const api=createIndustryLoadApi(async()=>{throw failure},{read:()=>raw,write:value=>{raw=value},clear:()=>{raw=null}});await assert.rejects(api.create(input));assert.equal(!!api.pending(),kept)}
 let raw:string|null=null;const api=createIndustryLoadApi(async()=>({...record,id:'bad'}),{read:()=>raw,write:value=>{raw=value},clear:()=>{raw=null}});await assert.rejects(api.create(input),/格式/);assert.ok(api.pending())
})

test('记录解析接受实例化后的投影状态并拒绝其它状态',async()=>{
 for(const status of ['pending-adapter','instantiated','active','detached']){
  const projected={...record,items:[{...record.items[0]!,status},record.items[1]!]}
  assert.deepEqual(await createIndustryLoadApi(async()=>projected).get(loadId),projected)
 }
 for(const status of ['pending','instantiating','retired','']){
  const projected={...record,items:[{...record.items[0]!,status},record.items[1]!]}
  await assert.rejects(createIndustryLoadApi(async()=>projected).get(loadId),/格式/)
 }
 await assert.rejects(createIndustryLoadApi(async()=>({...record,items:[{...record.items[0]!,status:'skipped'},record.items[1]!]})).get(loadId),/格式/)
})

const unloaded={...record,status:'unloaded',unloadedAt:'2026-09-13T00:00:00.000Z'}
const unloadInput={requestId,loadId,expectedMappingHash:'b'.repeat(64)}
const cancellation={...unloadInput,cancelledAt:'2026-11-11T00:00:00.000Z'}
const memoryJournal=()=>{let raw:string|null=null;return {read:()=>raw,write:(value:string)=>{raw=value},clear:()=>{raw=null}}}

test('取消归档回包丢失后重建恢复原请求，取消未核对前不能重新发送卸载',async()=>{
 const unloadJournal=memoryJournal(),cancelJournal=memoryJournal(),calls:unknown[]=[]
 unloadJournal.write(JSON.stringify({schema:'teloa.industry-load-unload/v1',request:unloadInput}))
 const api=createIndustryLoadApi(async(method,payload)=>{calls.push([method,payload]);throw Error('断线')},undefined,unloadJournal,undefined,cancelJournal)
 await assert.rejects(api.cancelUnload(unloadInput),/断线/)
 assert.deepEqual(api.cancelUnloadPending(),unloadInput)
 await assert.rejects(api.recoverUnload(),/取消归档/)
 await assert.rejects(api.unload({...unloadInput,requestId:spaceId}),/取消归档/)
 await assert.rejects(api.cancelUnload({...unloadInput,loadId:spaceId}),/原取消归档请求/)
 assert.equal(calls.length,1)
 const restarted=createIndustryLoadApi(async(method,payload)=>{calls.push([method,payload]);return cancellation},undefined,unloadJournal,undefined,cancelJournal)
 assert.deepEqual(await restarted.recoverUnloadCancellation(),cancellation)
 assert.deepEqual(calls,[['industry-loads/cancel-unload',unloadInput],['industry-loads/cancel-unload',unloadInput]])
 assert.equal(unloadJournal.read(),null);assert.equal(cancelJournal.read(),null)
 assert.equal(restarted.unloadPending(),undefined);assert.equal(restarted.cancelUnloadPending(),undefined)
})

test('取消回执不能释放另一卸载请求，坏回包保留取消记录，明确拒绝仅清本次取消',async()=>{
 const original={...unloadInput,requestId:spaceId},journal=memoryJournal()
 journal.write(JSON.stringify({schema:'teloa.industry-load-unload/v1',request:original}))
 const api=createIndustryLoadApi(async()=>cancellation,undefined,journal)
 await api.cancelUnload(unloadInput);assert.deepEqual(api.unloadPending(),original);assert.ok(journal.read())
 for(const result of [record,unloaded,{...cancellation,requestId:spaceId},{...cancellation,loadId:spaceId},{...cancellation,expectedMappingHash:hash},{...cancellation,cancelledAt:'bad'}]){
  const saved=memoryJournal(),bad=createIndustryLoadApi(async()=>result,undefined,undefined,undefined,saved)
  await assert.rejects(bad.cancelUnload(unloadInput));assert.ok(saved.read());assert.deepEqual(bad.cancelUnloadPending(),unloadInput)
 }
 const saved=memoryJournal(),failed=createIndustryLoadApi(async()=>{throw Object.assign(Error('已完成'),{rejected:true,code:'teloa/conflict'})},undefined,journal,undefined,saved)
 await assert.rejects(failed.cancelUnload(unloadInput));assert.equal(saved.read(),null);assert.equal(failed.cancelUnloadPending(),undefined)
 assert.deepEqual(failed.unloadPending(),original)
})

test('取消与卸载共用发送屏障，存储失败不发送，损坏的取消日志不允许重放卸载',async()=>{
 let resolve!:(value:unknown)=>void,calls=0
 const api=createIndustryLoadApi(async()=>{calls++;return new Promise(done=>{resolve=done})})
 const sending=api.unload(unloadInput)
 await assert.rejects(api.cancelUnload(unloadInput),/正在核对/)
 assert.equal(api.cancelUnloadPending(),undefined);resolve(unloaded);await sending;assert.equal(calls,1)
 const broken=createIndustryLoadApi(async()=>{assert.fail('存储失败不得发送')},undefined,undefined,undefined,{read:()=>null,write:()=>{throw Error('保存失败')},clear:()=>{}})
 await assert.rejects(broken.cancelUnload(unloadInput),/保存失败/)
 assert.deepEqual(broken.cancelUnloadPending(),unloadInput)
 const damaged=createIndustryLoadApi(async()=>assert.fail('损坏记录不得发送'),undefined,undefined,undefined,{read:()=>'{broken',write:()=>{},clear:()=>{}})
 assert.equal(damaged.cancelUnloadRecoveryMessage()?.code,'teloa/storage-corrupt')
 await assert.rejects(damaged.unload(unloadInput),{code:'teloa/storage-corrupt'})
 await assert.rejects(damaged.cancelUnload(unloadInput),{code:'teloa/storage-corrupt'})
})

test('待归档保留原请求日志，页面重建后复核同一请求，真正卸载后才清理',async()=>{
 const progress={requestId,startedAt:'2026-09-13T00:00:00.000Z',checkedAt:'2026-09-13T00:00:00.000Z',blockers:[{kind:'conversation-work',id:roleId},{kind:'native-input',id:loadId}]}
 const draining={...record,pendingUnload:progress},calls:unknown[]=[]
 let raw:string|null=null
 const journal={read:()=>raw,write:(value:string)=>{raw=value},clear:()=>{raw=null}}
 const first=createIndustryLoadApi(async(method,input)=>{calls.push([method,input]);return draining},undefined,journal)
 assert.deepEqual(await first.unload(unloadInput),draining)
 assert.deepEqual(first.unloadPending(),unloadInput);assert.ok(raw)
 const restarted=createIndustryLoadApi(async(method,input)=>{calls.push([method,input]);return unloaded},undefined,journal)
 assert.deepEqual(restarted.unloadPending(),unloadInput)
 assert.deepEqual(await restarted.recoverUnload(),unloaded)
 assert.deepEqual(calls,[['industry-loads/unload',unloadInput],['industry-loads/unload',unloadInput]])
 assert.equal(raw,null);assert.equal(restarted.unloadPending(),undefined)
 for(const bad of [
  {...draining,pendingUnload:{...progress,requestId:roleId}},
  {...unloaded,pendingUnload:progress},
  {...draining,pendingUnload:{...progress,startedAt:'2026-09-11T00:00:00.000Z'}},
 ]){
  const api=createIndustryLoadApi(async()=>bad,undefined,journal)
  await assert.rejects(api.unload(unloadInput))
  assert.deepEqual(api.unloadPending(),unloadInput);assert.ok(raw,'不明或坏回包不能丢失原请求')
 }
})

test('卸载写入独立日志，成功清理且只提交请求身份、加载与映射指纹',async()=>{
 let raw:string|null=null;const calls:unknown[]=[]
 const journal={read:()=>raw,write:(value:string)=>{raw=value},clear:()=>{raw=null}}
 const api=createIndustryLoadApi(async(method,payload)=>{calls.push([method,payload]);return unloaded},undefined,journal)
 assert.deepEqual(await api.unload(unloadInput),unloaded)
 assert.deepEqual(calls,[['industry-loads/unload',unloadInput]])
 assert.equal(raw,null);assert.equal(api.unloadPending(),undefined)
 await assert.rejects(api.unload({...unloadInput,expectedMappingHash:'bad'}),/卸载请求格式/)
 const stale=createIndustryLoadApi(async()=>record,undefined,journal)
 await assert.rejects(stale.unload(unloadInput),/卸载响应与原请求不一致/)
})

test('卸载失败保留请求，明确拒绝才清理独立日志',async()=>{
 for(const [failure,kept] of [[Object.assign(Error('阻塞'),{rejected:true,code:'teloa/conflict'}),false],[Error('断线'),true]] as const){
  let raw:string|null=null
  const api=createIndustryLoadApi(async()=>{throw failure},undefined,{read:()=>raw,write:value=>{raw=value},clear:()=>{raw=null}})
  await assert.rejects(api.unload(unloadInput));assert.equal(!!api.unloadPending(),kept);assert.equal(raw!==null,kept)
 }
 let raw:string|null=null;const journal={read:()=>raw,write:(value:string)=>{raw=value},clear:()=>{raw=null}}
 await assert.rejects(createIndustryLoadApi(async()=>{throw Error('断线')},undefined,journal).unload(unloadInput),/断线/)
 const resumed=createIndustryLoadApi(async()=>unloaded,undefined,journal)
 assert.deepEqual(resumed.unloadPending(),unloadInput)
 await assert.rejects(resumed.unload({...unloadInput,loadId:spaceId}),/再卸载其他行业模板/)
 assert.deepEqual(await resumed.recoverUnload(),unloaded);assert.equal(raw,null)
 const broken=createIndustryLoadApi(async()=>unloaded,undefined,{read:()=>JSON.stringify({schema:'teloa.industry-load-unload/v1',request:{...unloadInput,extra:true}}),write:()=>{},clear:()=>{}})
 assert.equal(broken.unloadRecoveryMessage()?.code,'teloa/storage-corrupt');await assert.rejects(broken.unload(unloadInput),(error:unknown)=>(error as {code?:unknown})?.code==='teloa/storage-corrupt')
})

test('目录默认不带过滤，显式索取已卸载加载时提交标记并接受卸载记录',async()=>{
 const calls:unknown[]=[];const api=createIndustryLoadApi(async(method,payload)=>{calls.push([method,payload]);return {items:[unloaded]}})
 assert.deepEqual(await api.list(true),[unloaded])
 await createIndustryLoadApi(async()=>({items:[record]})).list()
 assert.deepEqual(calls,[['industry-loads/list',{includeUnloaded:true}]])
 await assert.rejects(createIndustryLoadApi(async()=>({...record,unloadedAt:'2026-09-13T00:00:00.000Z'})).get(loadId),/格式/)
 await assert.rejects(createIndustryLoadApi(async()=>({...unloaded,unloadedAt:'2026-09-11T00:00:00.000Z'})).get(loadId),/格式/)
 await assert.rejects(createIndustryLoadApi(async()=>({...record,status:'removed'})).get(loadId),/格式/)
 await assert.rejects(createIndustryLoadApi(async()=>({...record,mappingHash:'bad'})).get(loadId),/格式/)
})

test('阻塞项只从冲突拒绝的既定形状读出，其它一律视为没有阻塞项',()=>{
 const blockers=[{kind:'plan-occurrence',id:roleId},{kind:'task-run',id:skillId},{kind:'task',id:loadId}]
 assert.deepEqual(readUnloadBlockers(Object.assign(Error('阻塞'),{rejected:true,code:'teloa/conflict',details:{blockers}})),blockers)
 for(const reason of [
  Object.assign(Error('阻塞'),{code:'teloa/version-conflict',details:{blockers}}),
  Object.assign(Error('阻塞'),{code:'teloa/conflict',details:{}}),
  Object.assign(Error('阻塞'),{code:'teloa/conflict',details:{blockers:[{kind:'other',id:roleId}]}}),
  Object.assign(Error('阻塞'),{code:'teloa/conflict',details:{blockers:[{kind:'task-run',id:'bad'}]}}),
  Error('断线'),undefined,
 ])assert.deepEqual(readUnloadBlockers(reason),[])
})

test('同一空间下多个业务范围标签共存：scope 不参与空间现状一致性，id/name/version 仍严格',async()=>{
 const other={...record,id:'82345678-1234-4234-8234-123456789012',contentId:'92345678-1234-4234-8234-123456789012',contentHash:'b'.repeat(64),domain:'finance',scope:'finance',templateTitle:'财务模板'}
 const rows=await createIndustryLoadApi(async()=>({items:[{...record,space:{...record.space,scope:'SOC'}},{...other,space:{...other.space,scope:'finance'}}]})).list()
 assert.deepEqual(rows.map(row=>row.space.scope),['SOC','finance'])
 assert.equal(new Set(rows.map(row=>row.space.id)).size,1)
 for(const drift of [{name:'别的空间'},{version:2}])
  await assert.rejects(createIndustryLoadApi(async()=>({items:[{...record,space:{...record.space,scope:'SOC'}},{...other,space:{...other.space,scope:'finance',...drift}}]})).list(),/空间现状不一致/)
})
