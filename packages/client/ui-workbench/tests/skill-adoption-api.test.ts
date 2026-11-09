import test from 'node:test'
import assert from 'node:assert/strict'
import {registerHooks} from 'node:module'
import {existsSync} from 'node:fs'
import {skillAdoptionFixture,adoptionDigest} from './fixtures/skill-adoption-fixture.ts'
registerHooks({resolve(specifier,context,next){if(specifier.endsWith('.js')&&specifier.startsWith('.')&&context.parentURL?.includes('/ui-workbench/src/client/')){const source=new URL(specifier.slice(0,-3)+'.ts',context.parentURL);if(existsSync(source))return next(source.href,context)}return next(specifier,context)}})
const {createSkillAdoptionApi}=await import('../src/client/skill-adoption-api.ts')
const storage=()=>{const state={value:null as string|null,failWrite:false,failClear:false};return {state,journal:{read:()=>state.value,write:(value:string)=>{if(state.failWrite)throw Error('write failed');state.value=value},clear:()=>{if(state.failClear)throw Error('clear failed');state.value=null}}}}

test('按已安装目标预览明确团队集合，批次回执可以从前后两侧读取并生成恢复预览',async()=>{
 const f=skillAdoptionFixture(),s=storage(),api=createSkillAdoptionApi(f.call,s.journal);let changed=0
 const stop=api.subscribeDirectory(()=>{changed++});api.subscribeDirectory(()=>{throw Error('观察器错误不影响回执')})
 assert.equal((await api.directory(f.target)).length,2);const preview=await api.preview(f.target,f.source);assert.equal(f.fixture.commands.length,0)
 const applied=await api.change(f.target,preview);assert.equal(applied.preview.changes.length,2);assert.equal(s.state.value,null);assert.equal(changed,1)
 assert.equal((await api.history(f.current))[0]?.requestId,applied.requestId)
 assert.equal((await api.history(f.target))[0]?.requestId,applied.requestId)
 const restore=await api.preview(f.target,{kind:'restore',requestId:applied.requestId});assert.equal(restore.changes[0]?.target.installationId,f.current.id)
 await api.change(f.target,restore);assert.equal((await api.directory(f.target))[0]?.current.installationId,f.current.id);assert.equal(changed,2);stop()
 assert.equal(f.fixture.calls.some(call=>call.endpoint==='skill-selections/change'||call.endpoint==='skill-installations/install'),false)
})

test('丢失回包后重建API仍发送原批次，不允许换页、换本人或更换固定目标',async()=>{
 const f=skillAdoptionFixture(),s=storage(),api=createSkillAdoptionApi(f.call,s.journal);f.fixture.loseOnce=true
 await assert.rejects(api.change(f.target,await api.preview(f.target,f.source)))
 const pending=api.pending()!,restored=createSkillAdoptionApi(f.call,s.journal)
 await assert.rejects(restored.recover(f.third));await assert.rejects(restored.recover({...f.target,ownerId:'another'}));await assert.rejects(restored.recover({...f.target,bundleHash:'f'.repeat(64)}));assert.equal(f.fixture.commands.length,1)
 const receipt=await restored.recover(f.target);assert.equal(receipt.requestId,pending.command.requestId);assert.deepEqual(f.fixture.commands[0],f.fixture.commands[1]);assert.equal(s.state.value,null)
})

test('伪造预览身份、范围或摘要时不发送写请求；坏回执保留原请求',async()=>{
 for(const mutate of [(p:any)=>({...p,ownerId:'foreign'}),(p:any)=>({...p,impactDigest:'f'.repeat(64)}),(p:any)=>({...p,source:{...p.source,extra:true}}),(p:any)=>({...p,changes:p.changes.slice(1)})]){
  const f=skillAdoptionFixture(),api=createSkillAdoptionApi(async(endpoint,payload)=>mutate(await f.call(endpoint,payload)))
  await assert.rejects(api.preview(f.target,f.source));assert.equal(f.fixture.commands.length,0)
 }
 const f=skillAdoptionFixture(),s=storage(),api=createSkillAdoptionApi(async(endpoint,payload)=>{const value:any=await f.call(endpoint,payload);return endpoint.endsWith('/change')?{...value,requestId:f.current.id}:value},s.journal)
 await assert.rejects(api.change(f.target,await api.preview(f.target,f.source)));assert.ok(s.state.value);assert.ok(api.pending())
})

test('恢复记录写入失败不发送，回执后的清除失败可安全重试原批次',async()=>{
 const f=skillAdoptionFixture(),s=storage(),api=createSkillAdoptionApi(f.call,s.journal),preview=await api.preview(f.target,f.source);s.state.failWrite=true
 await assert.rejects(api.change(f.target,preview),{code:'teloa/recovery-write-failed'});assert.equal(f.fixture.commands.length,0)
 s.state.failWrite=false;s.state.failClear=true;await assert.rejects(api.recover(f.target),{code:'teloa/recovery-clear-failed'});assert.equal(f.fixture.commands.length,1)
 s.state.failClear=false;await api.recover(f.target);assert.deepEqual(f.fixture.commands[0],f.fixture.commands[1]);assert.equal(s.state.value,null)
})

test('本机恢复记录被另一窗口替换时不覆盖；损坏记录不触发请求',async()=>{
 const f=skillAdoptionFixture(),s=storage();s.state.value='{bad';const broken=createSkillAdoptionApi(f.call,s.journal)
 await assert.rejects(broken.recover(f.target));assert.equal(f.fixture.calls.length,0);broken.discard();assert.equal(s.state.value,null)
 const api=createSkillAdoptionApi(f.call,s.journal);f.fixture.loseOnce=true;await assert.rejects(api.change(f.target,await api.preview(f.target,f.source)))
 const other=JSON.parse(s.state.value!);other.command.requestId=f.current.id;s.state.value=JSON.stringify(other)
 await assert.rejects(api.recover(f.target),{code:'teloa/recovery-write-failed'});assert.equal(JSON.parse(s.state.value!).command.requestId,f.current.id);assert.equal(f.fixture.commands.length,1)
})

test('选择目标的原生名称或安装摘要不符，即使摘要重新计算也不能借预览改投',async()=>{
 const f=skillAdoptionFixture(),api=createSkillAdoptionApi(async(endpoint,payload)=>{const value:any=await f.call(endpoint,payload);const changed={...value,changes:value.changes.map((c:any)=>({...c,target:{...c.target,bundleHash:'f'.repeat(64)}}))};const {impactDigest,...body}=changed;return {...body,impactDigest:await adoptionDigest(body)}})
 await assert.rejects(api.preview(f.target,f.source));assert.equal(f.fixture.commands.length,0)
})
