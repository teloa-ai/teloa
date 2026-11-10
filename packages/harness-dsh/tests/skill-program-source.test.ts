import test from 'node:test'
import assert from 'node:assert/strict'
import {prepareSkillProgram,loadSkillProgram} from '../src/skill-program-source.ts'
import type {SkillInstallation} from '@teloa/backend'
import {scriptFixture,skillHash} from './fixtures/skill-program.ts'

test('脚本装配只读取完整固定字节，不执行代码，并复制附件',()=>{
 const fixture=scriptFixture('throw Error("must not execute on import")')
 assert.equal(fixture.prepared.script.entry,'scripts/main.mjs');assert.equal(fixture.prepared.files.length,3)
 fixture.bundle.files.find(file=>file.path==='scripts/main.mjs')!.bytes.fill(0)
 assert.match(Buffer.from(fixture.prepared.files.find(file=>file.path==='skill/scripts/main.mjs')!.content).toString(),/must not execute/)
 assert.throws(()=>prepareSkillProgram(fixture.source,fixture.bundle,'main'),{code:'teloa/source-unavailable'})
})
test('附件、入口、声明和安装身份变化均不能复用原代码许可摘要',()=>{
 const a=scriptFixture('export default()=>1'),b=scriptFixture('export default()=>1',[],{'data.json':'{"a":2}'})
 assert.notEqual(a.prepared.digest,b.prepared.digest)
 const other=prepareSkillProgram({...a.source,installationId:b.source.installationId},a.bundle,'main');assert.notEqual(other.digest,a.prepared.digest)
 const changed=structuredClone(a.bundle);changed.files[0]!.bytes=Buffer.from('changed');changed.files[0]!.hash=skillHash('changed')
 assert.throws(()=>prepareSkillProgram(a.source,changed,'main'),{code:'teloa/source-unavailable'})
 assert.throws(()=>prepareSkillProgram({...a.source,bundleHash:'0'.repeat(64)},a.bundle,'main'),{code:'teloa/source-unavailable'})
 assert.throws(()=>prepareSkillProgram(a.source,a.bundle,'not-declared'),{code:'teloa/forbidden'})
})
test('有效包摘要不能掩盖缺失入口、坏声明、目录冲突及大小写重复',()=>{
 const fixture=scriptFixture('export default()=>1')
 for(const patch of [
  {path:'teloa.skill-program.json',bytes:Buffer.from('{bad')},
  {path:'scripts/main.mjs',rename:'scripts/other.mjs'},
  {path:'SKILL.md',rename:'skill.md'},
 ]){
  const bundle=structuredClone(fixture.bundle),file=bundle.files.find(file=>file.path===patch.path)!
  if(patch.bytes){file.bytes=patch.bytes;file.hash=skillHash(file.bytes)}else file.path=patch.rename!
  bundle.files.sort((a,b)=>a.path<b.path?-1:a.path>b.path?1:0);bundle.bundleHash=skillHash(JSON.stringify(bundle.files.map(file=>[file.path,file.hash])))
  assert.throws(()=>prepareSkillProgram({...fixture.source,bundleHash:bundle.bundleHash},bundle,'main'),{code:'teloa/source-unavailable'})
 }
 assert.throws(()=>scriptFixture('export default()=>1',[],{'scripts':'file'}))
 assert.throws(()=>scriptFixture('export default()=>1',[],{'SCRIPTS/main.mjs':'duplicate'}))
})

test('仅携带脚本文件不会自动推断执行入口或生成许可',()=>{
 const fixture=scriptFixture('export default()=>1'),bundle=structuredClone(fixture.bundle)
 bundle.files=bundle.files.filter(file=>file.path!=='teloa.skill-program.json');bundle.bundleHash=skillHash(JSON.stringify(bundle.files.map(file=>[file.path,file.hash])))
 assert.throws(()=>prepareSkillProgram({...fixture.source,bundleHash:bundle.bundleHash},bundle,'main'),{code:'teloa/dependency-unavailable'})
})
test('正式加载按安装身份取固定内容，拒绝错本人、来源替换和调用期间取消',async()=>{
 const f=scriptFixture('export default input=>input',[]),signal=new AbortController(),installed={id:f.source.installationId,ownerId:f.bundle.ownerId,state:'installed',bundleHash:f.source.bundleHash,source:f.bundle.source,native:{name:f.source.skill,modelInvocable:true}} as SkillInstallation
 let installation=installed,bundle=f.bundle,reads=0
 const ports={getInstallation:async(id:string)=>{assert.equal(id,f.source.installationId);return installation},readSource:async(input:unknown)=>{assert.deepEqual(input,{kind:'atomic',contentId:f.bundle.source.contentId});reads++;return bundle}}
 assert.deepEqual(await loadSkillProgram(f.bundle.ownerId,f.source,'main',ports,signal.signal),f.prepared)
 for(const patch of [{ownerId:'another-owner'},{bundleHash:'0'.repeat(64)},{state:'pending'},{native:{...installed.native,modelInvocable:false}}]){installation={...installed,...patch} as SkillInstallation;await assert.rejects(loadSkillProgram(f.bundle.ownerId,f.source,'main',ports,signal.signal),{code:'teloa/source-unavailable'})}
 assert.equal(reads,1,'不合格安装不读取附件');installation=installed
 bundle={...f.bundle,source:{...f.bundle.source,resourceVersion:'2.0.0'}};await assert.rejects(loadSkillProgram(f.bundle.ownerId,f.source,'main',ports,signal.signal),{code:'teloa/source-unavailable'})
 bundle={...f.bundle,trustHash:'a'.repeat(64)};await assert.rejects(loadSkillProgram(f.bundle.ownerId,f.source,'main',ports,signal.signal),{code:'teloa/source-unavailable'})
 bundle=f.bundle;await assert.rejects(loadSkillProgram(f.bundle.ownerId,f.source,'main',{...ports,readSource:async input=>{signal.abort();return ports.readSource(input)}},signal.signal),{name:'AbortError'})
})
