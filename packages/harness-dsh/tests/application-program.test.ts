import test from 'node:test'
import assert from 'node:assert/strict'
import {createHash} from 'node:crypto'
import {mkdtemp,readFile,writeFile,readdir,lstat,rm,chmod} from 'node:fs/promises'
import {join} from 'node:path'
import {readApplicationDefinition,type ApplicationDefinition} from '@teloa/contract'
import type {ContainerRuntime} from '@teloa/executor'
import {prepareApplicationProgram} from '../src/application-program.ts'

const bytes=await readFile(new URL('./fixtures/container-program-esbuild.package-lock.json',import.meta.url)),lock=JSON.parse(bytes.toString()),top=lock.packages['node_modules/esbuild']
const runtime:ContainerRuntime={kind:'node',platform:'linux',architecture:'arm64',image:'node@sha256:'+'a'.repeat(64)}
const definition=():ApplicationDefinition=>readApplicationDefinition({format:'teloa.application/v1',identity:{namespace:'fixture.test',name:'compiler'},version:'1.0.0',title:'固定安装测试',description:'仅用于验证依赖准备。',authentication:{kind:'none'},capabilities:{kind:'mcp',transport:'stdio',discovery:'per-identity',requiredTools:[],program:{runtime:'node',package:'esbuild',version:top.version,integrity:top.integrity,bin:'lib/main.js',args:[],credentials:[],dependencyLock:{path:'package-lock.json',sha256:createHash('sha256').update(bytes).digest('hex')}}},companionSkills:[]})

test('真实 npm 按 Linux ARM64／x64 固定锁准备不同依赖，忽略安装脚本并复用已核验缓存',{timeout:240000},async t=>{
 const root=await mkdtemp('/tmp/teloa-program-');t.after(()=>rm(root,{recursive:true,force:true}))
 for(const architecture of ['arm64','x64'] as const){
  const target={...runtime,architecture},prepared=await prepareApplicationProgram(root,definition(),bytes,target,new AbortController().signal)
  assert.equal(prepared.entry,'node_modules/esbuild/lib/main.js');assert.ok(prepared.files.length>5)
  const binary=prepared.files.find(file=>file.path===`node_modules/@esbuild/linux-${architecture}/bin/esbuild`);assert.ok(binary);assert.equal(Buffer.from(binary.content).subarray(0,4).toString('hex'),'7f454c46','安装的是 Linux ELF，不是宿主 macOS 二进制');assert.equal(Buffer.from(binary.content).readUInt16LE(18),architecture==='arm64'?183:62)
  assert.ok(!prepared.files.some(file=>file.path.includes('@esbuild/darwin-')));assert.ok(!prepared.files.some(file=>file.path.includes('/.bin/')))
  const launcher=prepared.files.find(file=>file.path==='node_modules/esbuild/bin/esbuild')!;assert.ok(Buffer.from(launcher.content).toString().startsWith('#!/usr/bin/env node'),'postinstall 未把入口替换为二进制')
  const record=join(root,'application-programs',prepared.digest,'.teloa-install.json'),before=await lstat(record)
  const reused=await prepareApplicationProgram(root,definition(),bytes,target,new AbortController().signal);assert.equal(reused.digest,prepared.digest);assert.equal((await lstat(record)).mtimeMs,before.mtimeMs)
  const dir=join(root,'application-programs',prepared.digest);assert.ok(!(await readdir(dir)).includes('.npm-cache'))
  await writeFile(join(dir,prepared.entry),'tampered program')
  const recovered=await prepareApplicationProgram(root,definition(),bytes,target,new AbortController().signal);assert.notEqual(Buffer.from(recovered.files.find(file=>file.path===prepared.entry)!.content).toString(),'tampered program')
 }
 assert.equal((await readdir(join(root,'application-programs'))).length,2)
})

test('依赖锁字节不符及非容器平台在安装前拒绝，不遗留半份安装',{timeout:20000},async t=>{
 const root=await mkdtemp('/tmp/teloa-program-invalid-');t.after(()=>rm(root,{recursive:true,force:true}))
 await assert.rejects(prepareApplicationProgram(root,definition(),Buffer.concat([bytes,Buffer.from(' ')]),runtime,new AbortController().signal),{code:'teloa/dependency-unavailable'})
 await assert.rejects(prepareApplicationProgram(root,definition(),bytes,{...runtime,platform:'darwin'} as unknown as ContainerRuntime,new AbortController().signal),{code:'teloa/dependency-unavailable'})
 assert.deepEqual(await readdir(root),[])
})

test('安装中取消杀掉 npm 并清除半成品，隔离安装不读取宿主 npm 配置和凭据环境',{timeout:20000},async t=>{
 const root=await mkdtemp('/tmp/teloa-program-cancel-'),npm=join(root,'npm.cjs'),report=join(root,'started.json');t.after(()=>rm(root,{recursive:true,force:true}))
 await writeFile(npm,'#!/usr/bin/env node\n'+`require('node:fs').writeFileSync(${JSON.stringify(report)},JSON.stringify({args:process.argv.slice(2),env:Object.keys(process.env)}));setInterval(()=>{},1000);`);await chmod(npm,0o755)
 process.env.TELOA_TEST_PACKAGE_SECRET='synthetic-never-inherited';process.env.NPM_CONFIG_USERCONFIG='/must-not-read';t.after(()=>{delete process.env.TELOA_TEST_PACKAGE_SECRET;delete process.env.NPM_CONFIG_USERCONFIG})
 const stop=new AbortController(),pending=prepareApplicationProgram(root,definition(),bytes,runtime,stop.signal,npm);void pending.catch(()=>{})
 const deadline=Date.now()+5000;let observed:{args:string[];env:string[]}|undefined
 while(!observed){observed=await readFile(report,'utf8').then(value=>JSON.parse(value)).catch(()=>undefined);if(Date.now()>deadline)throw Error('npm fixture did not start');if(!observed)await new Promise(resolve=>setTimeout(resolve,25))}
 assert.ok(observed.args.includes('--os=linux'));assert.ok(observed.args.includes('--cpu=arm64'));assert.ok(observed.args.includes('--libc=glibc'));assert.ok(observed.args.includes('--ignore-scripts'));assert.ok(observed.args.some(arg=>arg.startsWith('--userconfig=')&&!arg.includes('must-not-read')))
 assert.ok(!observed.env.includes('TELOA_TEST_PACKAGE_SECRET'));assert.ok(!observed.env.includes('NPM_CONFIG_USERCONFIG'))
 stop.abort();await assert.rejects(pending);assert.deepEqual(await readdir(join(root,'application-programs')),[])
})
