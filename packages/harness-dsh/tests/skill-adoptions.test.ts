import test from 'node:test'
import assert from 'node:assert/strict'
import {mkdtemp,readFile,writeFile,realpath,rm} from 'node:fs/promises'
import {join} from 'node:path'
import {tmpdir} from 'node:os'
import {createHash} from 'node:crypto'
import type {SkillAdoptionService,SkillInstallation,SkillInstallSourceBundle} from '@teloa/backend'
import {createSkillAdoptionHandler,verifySkillAdoptionTarget} from '../src/skill-adoptions.ts'
import {ManagedSkillFiles} from '../src/managed-skill-files.ts'
import {skillAdoptionFixture} from '../../client/ui-workbench/tests/fixtures/skill-adoption-fixture.ts'

test('团队采用入口只使用宿主身份，拒绝客户端身份、未知字段和伪造回执',async()=>{
 const f=skillAdoptionFixture(),calls:string[]=[]
 const ports=Object.fromEntries(['directory','preview','change','history'].map(method=>[method,async(owner:string,input:unknown)=>{assert.equal(owner,f.ownerId);calls.push(method);return f.call('skill-adoptions/'+method,input)}])) as unknown as SkillAdoptionService
 const handler=createSkillAdoptionHandler(f.ownerId,async()=>ports)
 await assert.rejects(handler('skill-adoptions/directory',{targetInstallationId:f.target.id,ownerId:'foreign'}),{code:'teloa/invalid-input'})
 await assert.rejects(handler('skill-adoptions/preview',{source:f.source,allowedTools:['all']}),{code:'teloa/invalid-input'})
 await assert.rejects(handler('skill-adoptions/unknown',{}),{code:'teloa/not-found'});assert.deepEqual(calls,[])
 const preview=await handler('skill-adoptions/preview',{source:f.source}) as Awaited<ReturnType<SkillAdoptionService['preview']>>
 const request={requestId:crypto.randomUUID(),source:f.source,expectedImpactDigest:preview.impactDigest},receipt=await handler('skill-adoptions/change',request)
 assert.deepEqual(receipt,await handler('skill-adoptions/change',request))
 assert.equal((await handler('skill-adoptions/directory',{targetInstallationId:f.target.id}) as {items:unknown[]}).items.length,2)
 assert.equal((await handler('skill-adoptions/history',{targetInstallationId:f.target.id}) as {items:unknown[]}).items.length,1)
 const bad=createSkillAdoptionHandler(f.ownerId,async()=>({...ports,change:async()=>({...receipt as object,ownerId:'another'})}) as unknown as SkillAdoptionService)
 await assert.rejects(bad('skill-adoptions/change',request),{code:'teloa/invalid-host-response'})
})

test('新采用核对固定来源、信任、模型与实际文件；同字节信任变更和损坏附件均拒绝',async t=>{
 const root=await realpath(await mkdtemp(join(tmpdir(),'teloa-skill-adoption-')));t.after(()=>rm(root,{recursive:true,force:true}))
 const hash=(value:string|Uint8Array)=>createHash('sha256').update(value).digest('hex'),f=skillAdoptionFixture(),native={...f.target.native,bodyHash:hash('固定方法')},entries=[{path:'SKILL.md',bytes:new TextEncoder().encode('固定方法')},{path:'references/a.txt',bytes:new TextEncoder().encode('原始附件')}].map(entry=>({...entry,hash:hash(entry.bytes)}))
 const bundle:SkillInstallSourceBundle={ownerId:f.ownerId,source:f.target.source,entryPath:'SKILL.md',files:entries,bundleHash:hash(JSON.stringify(entries.map(entry=>[entry.path,entry.hash])))},installation:SkillInstallation={...f.target,native,bundleHash:bundle.bundleHash},files=new ManagedSkillFiles(join(root,'skills'),async directory=>{assert.equal(await readFile(join(directory,'SKILL.md'),'utf8'),'固定方法');return native},()=>{})
 await files.publish(installation.id,bundle,native)
 let current=bundle,models=0
 const reader={read:async(owner:string,input:unknown)=>{assert.equal(owner,f.ownerId);assert.deepEqual(input,{kind:'atomic',contentId:installation.source.contentId});return current},assertModelsReady:async()=>{models++}}
 await verifySkillAdoptionTarget(f.ownerId,installation,reader,files);assert.equal(models,1)
 for(const changed of [{...bundle,ownerId:'another'},{...bundle,source:{...bundle.source,contentHash:hash('another')}},{...bundle,bundleHash:hash('another')}]){current=changed;await assert.rejects(verifySkillAdoptionTarget(f.ownerId,installation,reader,files),{code:'teloa/storage-corrupt'})}
 current={...bundle,trustHash:hash('changed trust')};await assert.rejects(verifySkillAdoptionTarget(f.ownerId,installation,reader,files),{code:'teloa/source-unavailable'});assert.equal(models,1)
 current=bundle
 await assert.rejects(verifySkillAdoptionTarget(f.ownerId,installation,{...reader,assertModelsReady:async()=>{throw Error('model unavailable')}},files),/model unavailable/)
 await writeFile(join(root,'skills',installation.id,'references/a.txt'),'附件被改写')
 await assert.rejects(verifySkillAdoptionTarget(f.ownerId,installation,reader,files),{code:'teloa/storage-corrupt'})
})

test('目标与原团队集合必须来自固定预览；回包中的不同源不能复用相同请求',async()=>{
 const f=skillAdoptionFixture(),preview=await f.preview(f.source)
 const handler=createSkillAdoptionHandler(f.ownerId,async()=>({preview:async()=>({...preview,source:{kind:'restore',requestId:f.current.id}})}) as unknown as SkillAdoptionService)
 await assert.rejects(handler('skill-adoptions/preview',{source:f.source}),{code:'teloa/invalid-host-response'})
 await assert.rejects(handler('skill-adoptions/preview',{source:{kind:'select',changes:[{...(f.source as {changes:object[]}).changes[0],ownerId:'another'}]}}),{code:'teloa/invalid-input'})
})
