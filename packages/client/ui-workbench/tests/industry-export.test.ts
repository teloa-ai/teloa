import test from 'node:test'
import assert from 'node:assert/strict'
import { readFile } from 'node:fs/promises'
import { readIndustryArchive } from '../src/client/industry-archive.ts'
import { exportIndustryArchive } from '../src/client/industry-export.ts'
import { readIndustryDirectory } from '../src/client/industry-directory.ts'
import {inspectBusinessShareContent} from '@teloa/contract'
const fixture=new URL('../../../../tests/fixtures/行业压缩包/行业模板.zip',import.meta.url)
const encode=(text:string)=>new TextEncoder().encode(text),secret='gh'+'p_'+'Ab1Cd2Ef3Gh4Ij5Kl6Mn7Op8Qr9St0Uv1Wx2'
async function portable(files:{path:string;bytes:Uint8Array}[]=[]){
 const manifest={format:'teloa.business-package/v4',id:'portable',title:'可移植模板',version:'1.0.0',domain:'soc',scope:'soc',description:'静态方法定义',resources:[{id:'guide',kind:'knowledge',title:'方法说明',version:'1.0.0',required:true,source:{kind:'local',path:'guide.md'}}],relations:[],entrypoints:[]}
 const entries=[{path:'teloa.json',bytes:encode(JSON.stringify(manifest))},{path:'guide.md',bytes:encode('# 工作方法')},...files]
 return readIndustryDirectory(entries.map(file=>({path:file.path,size:file.bytes.length,read:async()=>file.bytes})),'teloa.json','原始模板')
}

test('原包下载也检查全部实际文件，不以固定摘要或没有预览为由放行凭据',async()=>{
 for(const file of [
  {path:'notes.txt',bytes:encode(secret)},
  {path:'sidecar.json',bytes:encode('{"note":"'+secret.replace('ghp','\\u0067hp')+'"}')},
  {path:'assets/image.png',bytes:new Uint8Array([137,80,78,71,255,0,...encode(secret)])},
  {path:'notes.txt',bytes:encode('https://user:short@example.test/api')},
  {path:secret+'.txt',bytes:encode('静态附件')},
 ]){
  const source=await portable([file]),before=structuredClone(source.packageContent)
  await assert.rejects(exportIndustryArchive(source),(error:any)=>{assert.equal(error.code,'teloa/invalid-input');assert.equal(error.details?.reason,'business-export-sensitive');assert.ok(!JSON.stringify(error).includes(secret));assert.ok(!error.message.includes(secret));return true})
  assert.deepEqual(source.packageContent,before,'拒绝导出不静默删改固定发行文件')
 }
})

test('分享下载在最终出口复核预览字节和用途，伪造或过期摘要不能生成ZIP',async()=>{
 const source=await portable(),purpose='分享工作方法',inspection=await inspectBusinessShareContent({files:source.packageContent!.files,purpose})
 const result=await exportIndustryArchive(source,{digest:inspection.digest,purpose});assert.ok(result.bytes.length)
 for(const review of [{digest:'0'.repeat(64),purpose},{digest:inspection.digest,purpose:'另一用途'}])await assert.rejects(exportIndustryArchive(source,review),{code:'teloa/version-conflict'})
 const tainted=await portable([{path:'notes.md',bytes:encode(secret)}]),forged=await inspectBusinessShareContent({files:tainted.packageContent!.files,purpose})
 await assert.rejects(exportIndustryArchive(tainted,{digest:forged.digest,purpose}),{code:'teloa/invalid-input'})
})

test('原始静态文件与摘要一次固定，运行元数据和公共解析副本不进入实际ZIP',async()=>{
 const source=await portable([{path:'assets/image.png',bytes:new Uint8Array([137,80,78,71,255,0])}]),expected=structuredClone(source.packageContent!)
 Object.assign(source,{credentials:{apiKey:secret},tasks:[{result:'private-run-result'}],businessRecords:[{note:'private-business-row'}],memory:'private-employee-memory'})
 Object.assign(source.packageContent!,{resolved:[{sourceFiles:[{path:'account.txt',bytes:encode(secret)}]}]})
 const exporting=exportIndustryArchive(source)
 source.packageContent!.hash='f'.repeat(64);source.packageContent!.manifestPath='another.json';source.packageContent!.files[1]!.bytes=encode(secret)
 const output=await exporting,restored=(await readIndustryArchive(output.bytes,output.name))[0]!.item!
 assert.equal(restored.packageContent!.hash,expected.hash);assert.deepEqual(restored.packageContent!.files,expected.files)
 assert.ok(!JSON.stringify(restored).includes('private-run-result'));assert.ok(!JSON.stringify(restored).includes('private-business-row'));assert.ok(!JSON.stringify(restored).includes('private-employee-memory'))
})
test('导出完整模板再导入，正文、文件身份与内容摘要保持一致，排除兄弟模板',async()=>{
 const rows=await readIndustryArchive(await readFile(fixture),'样例.zip'),source=rows.find(row=>row.item?.title==='通用研究')!.item!
 const output=await exportIndustryArchive(source)
 assert.match(output.name,/\.zip$/)
 const restored=await readIndustryArchive(output.bytes,output.name)
 assert.equal(restored.length,1)
 assert.equal(restored[0]?.item?.packageContent?.hash,source.packageContent?.hash)
 assert.deepEqual(restored[0]?.item?.packageContent?.files,source.packageContent?.files)
})
test('内容被改动后拒绝冒充已固定版本导出',async()=>{
 const source=(await readIndustryArchive(await readFile(fixture),'样例.zip'))[0]!.item!
 source.packageContent!.files.find(file=>file.path.endsWith('.md'))!.bytes[0]=0
 await assert.rejects(()=>exportIndustryArchive(source),/内容.*变化/)
})
test('嵌套模板不能把未参与固定摘要的兄弟文件夹附带进ZIP',async()=>{
 const source=(await readIndustryArchive(await readFile(fixture),'样例.zip')).find(row=>row.item?.title==='通用研究')!.item!
 assert.ok(source.packageContent!.manifestPath.includes('/'))
 source.packageContent!.files.push({path:'private-runtime/records.json',bytes:encode('{"private-record":"runtime-only"}'),hash:'0'.repeat(64)})
 await assert.rejects(exportIndustryArchive(source),/文件集合|内容.*变化/)
})
test('仅清单及公共引用声明可导出，但不伪造未取得的公共正文',async()=>{
 const raw=await readFile(new URL('../../../../tests/fixtures/公共引用消费方/teloa.json',import.meta.url)),source=await readIndustryDirectory([{path:'teloa.json',size:raw.length,read:async()=>raw}],'teloa.json','消费方')
 const output=await exportIndustryArchive(source),restored=(await readIndustryArchive(output.bytes,output.name))[0]!.item!
 assert.deepEqual(restored.manifest,source.manifest)
 assert.equal(restored.packageContent!.files.length,1)
 assert.equal(restored.packageContent!.resources[0]?.state,'unresolved')
})

test('v3 目录经 ZIP 导出与重新导入保留模型依赖、原始文件及固定摘要',async()=>{
 const dependency={catalogId:'teloa.model.sensevoice',version:'1.0.0',usage:'speech-to-text',required:true}
 const manifest={format:'teloa.business-package/v3',id:'meeting-notes',title:'会议纪要',version:'1.0.0',domain:'general',scope:'general',description:'在本机转写后整理会议纪要。',resources:[
  {id:'transcribe',kind:'work-template',title:'转写会议录音',version:'1.0.0',required:true,source:{kind:'local',path:'tasks/transcribe.json'},modelDependencies:[dependency]},
  {id:'outline',kind:'knowledge',title:'纪要格式',version:'1.0.0',required:false,source:{kind:'local',path:'knowledge/outline.md'}},
 ],relations:[],entrypoints:['transcribe']}
 const raw=new TextEncoder().encode(JSON.stringify(manifest,null,2)+'\n')
 const files=[{path:'teloa.json',bytes:raw},{path:'tasks/transcribe.json',bytes:new TextEncoder().encode('{"format":"teloa.work-template/v1","id":"transcribe"}\n')},{path:'knowledge/outline.md',bytes:new TextEncoder().encode('# 纪要格式\n\n结论与下一步。\n')}]
 const source=await readIndustryDirectory(files.map(file=>({path:file.path,size:file.bytes.length,read:async()=>file.bytes})),'teloa.json','会议纪要')
 const output=await exportIndustryArchive(source),restored=(await readIndustryArchive(output.bytes,output.name))[0]!.item!
 assert.ok(restored.manifest?.format==='teloa.business-package/v3')
 assert.deepEqual(restored.manifest,source.manifest)
 assert.deepEqual(restored.manifest.resources[0]!.modelDependencies,[dependency])
 assert.deepEqual(restored.packageContent!.files,source.packageContent!.files)
 assert.equal(restored.packageContent!.hash,source.packageContent!.hash)
 assert.deepEqual(restored.packageContent!.files.find(file=>file.path==='teloa.json')!.bytes,raw)
 assert.deepEqual(restored.packageContent!.resources,[{id:'transcribe',state:'available'},{id:'outline',state:'available'}])
 // 导出不能通过修改固定清单中的模型版本来冒充原有内容。
 source.packageContent!.files.find(file=>file.path==='teloa.json')!.bytes=new TextEncoder().encode(JSON.stringify({...manifest,resources:[{...manifest.resources[0],modelDependencies:[{...dependency,version:'2.0.0'}]},manifest.resources[1]]}))
 await assert.rejects(()=>exportIndustryArchive(source),/内容.*变化/)
})
