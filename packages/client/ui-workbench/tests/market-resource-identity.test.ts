import test from 'node:test'
import assert from 'node:assert/strict'
import {createHash,randomUUID} from 'node:crypto'
import {validateIndustryManifest} from '../src/client/industry-manifest.ts'
import {readIndustryDirectory} from '../src/client/industry-directory.ts'
import {readAtomicSkill} from '../src/client/atomic-skill.ts'
import {createMarketContentApi} from '../src/client/market-content-api.ts'
import {validateManifest,atomicContentIdentity,marketTrustHash} from '../../../backend/src/market/content-store.ts'

const identity={namespace:'example.soc',name:'triage'}
const resource={id:'local-method',identity,kind:'skill',title:'研判',version:'1.0.0',required:true,source:{kind:'local',path:'method/SKILL.md'}}
const manifest={format:'teloa.business-package/v5',id:'soc',identity:{namespace:'example.soc',name:'team'},title:'安全运营',version:'1.0.0',domain:'soc',scope:'soc',description:'分析安全事件',resources:[resource],relations:[],entrypoints:['local-method']}
const file=(path:string,text:string)=>{const bytes=new TextEncoder().encode(text);return {path,size:bytes.length,read:async()=>bytes}}

test('客户端与后端对 v5 稳定身份使用相同判据，固定目录导入保留原始声明',async()=>{
 assert.deepEqual(validateIndustryManifest(manifest),validateManifest(manifest))
 for(const value of [{...manifest,identity:undefined},{...manifest,resources:[{...resource,identity:undefined}]},{...manifest,resources:[resource,{...resource,id:'alias'}]},{...manifest,identity},{...manifest,format:'teloa.business-package/v4'}]){
  assert.throws(()=>validateIndustryManifest(value));assert.throws(()=>validateManifest(value))
 }
 const item=await readIndustryDirectory([file('teloa.json',JSON.stringify(manifest)),file('method/SKILL.md','# 研判')],'teloa.json','业务包')
 assert.deepEqual(item.manifest,validateIndustryManifest(manifest))
 let sent:Record<string,any>|undefined
 const api=createMarketContentApi(async(_endpoint,payload)=>{sent=payload as Record<string,any>;throw Error('保留原始上传边界')})
 await assert.rejects(api.importIndustry(item),/保留原始上传边界/)
 assert.deepEqual(JSON.parse(Buffer.from(sent!.files.find((row:any)=>row.path==='teloa.json').base64,'base64').toString('utf8')),manifest)
})

test('独立 Skill 在客户端提交、固定摘要复验和重载时保留稳定身份',async()=>{
 const metadata={id:'local-skill',identity,title:'研判',version:'1.0.0',categories:[]},skill=await readAtomicSkill([file('SKILL.md','# 研判')],metadata)
 assert.equal(skill.hash,atomicContentIdentity({metadata,files:skill.files.map(({path,bytes})=>({path,bytes})),sourceLabel:'本人导入'}).contentHash)
 const contentId=randomUUID(),createdAt=new Date().toISOString()
 let sent:Record<string,any>|undefined,stored:Record<string,any>|undefined
 const api=createMarketContentApi(async(endpoint,payload)=>{
  if(endpoint==='market-content/get')return stored
  sent=payload as Record<string,any>
  stored={id:contentId,ownerId:'owner',kind:'atomic-skill',logicalId:metadata.id,version:metadata.version,hash:skill.hash,baseHash:skill.hash,manifestPath:'SKILL.md',metadata:sent.metadata,files:sent.files.map((row:any)=>({...row,hash:createHash('sha256').update(Buffer.from(row.base64,'base64')).digest('hex')})),provides:[{resourceId:metadata.id,kind:'skill',version:metadata.version,path:'SKILL.md'}],references:[],trust:sent.trust,trustHash:marketTrustHash(sent.trust),createdAt}
  return {receipt:{requestId:sent.requestId,contentId,source:sent.source,createdAt},content:stored}
 })
 const imported=await api.importAtomic(skill,'单独导入')
 assert.deepEqual(sent!.metadata.identity,identity)
 assert.deepEqual(imported.atomicSkill?.identity,identity)
 const loaded=await api.hydrate(imported)
 assert.deepEqual(loaded.atomicSkill?.identity,identity)
})
