import test from 'node:test'
import assert from 'node:assert/strict'
import {readSkillProgramManifest,readSkillProgramCall,skillProgramJson,skillProgramPath,skillProgramInputBytes} from '../src/skill-program.ts'

const manifest=()=>({format:'teloa.skill-program/v1',runtime:'node',scripts:[{id:'search',entry:'scripts/search.mjs',applications:[{application:'example.apps/logs',operation:'search'}]}]})
test('脚本声明只包含固定入口和显式应用需求，不接受环境、镜像或权限授予',()=>{
 const value=manifest();assert.deepEqual(readSkillProgramManifest(value),value)
 for(const key of ['command','args','image','environment','mounts','credentials','allowNetwork','granted','dependencies'])assert.throws(()=>readSkillProgramManifest({...value,[key]:'injected'}),{code:'teloa/invalid-input'})
 for(const runtime of ['python','shell','node:latest','docker'])assert.throws(()=>readSkillProgramManifest({...value,runtime}),{code:'teloa/invalid-input'})
 for(const patch of [{id:'bad id'},{entry:'../host.mjs'},{entry:'/tmp/host.mjs'},{entry:'script.py'},{applications:[{application:'*',operation:'*'}]},{applications:[{application:'https://outside.test',operation:'search'}]}])assert.throws(()=>readSkillProgramManifest({...value,scripts:[{...value.scripts[0],...patch}]}),{code:'teloa/invalid-input'})
})
test('重复脚本和应用需求被拒绝，空需求允许纯本地计算',()=>{
 const value=manifest(),script=value.scripts[0]!
 assert.throws(()=>readSkillProgramManifest({...value,scripts:[script,script]}))
 assert.throws(()=>readSkillProgramManifest({...value,scripts:[{...script,applications:[...script.applications,...script.applications]}]}))
 assert.deepEqual(readSkillProgramManifest({...value,scripts:[{...script,applications:[]}]}).scripts[0]!.applications,[])
 assert.throws(()=>readSkillProgramManifest({...value,scripts:[]}))
 assert.throws(()=>readSkillProgramManifest({...value,scripts:[{...script,applications:undefined}]}))
})
test('脚本工具仅接受技能、声明入口名及业务 JSON，不能携带执行身份或宿主路径',()=>{
 const value={skill:'log-search',script:'search',parameters:'{"query":"中文测试"}'}
 assert.deepEqual(readSkillProgramCall(value),{skill:'log-search',script:'search',parameters:{query:'中文测试'}})
 for(const key of ['path','employeeId','installationId','connectionId','token','code','env'])assert.throws(()=>readSkillProgramCall({...value,[key]:'injected'}))
 for(const parameters of ['', 'null','[]','{bad}',JSON.stringify({query:'汉'.repeat(skillProgramInputBytes/2)})])assert.throws(()=>readSkillProgramCall({...value,parameters}))
})
test('JSON 字节、深度和类型受限，不静默截断或把非法结果转为 null',()=>{
 const round={input:['中文',null,true,1.5]};assert.deepEqual(JSON.parse(skillProgramJson(round,1024)),round)
 for(const value of [undefined,()=>{},NaN,Infinity,1n,new Date(),{n:undefined},new Map(),Array(5)])assert.throws(()=>skillProgramJson(value,1024))
 const cyclic:Record<string,unknown>={};cyclic.self=cyclic;assert.throws(()=>skillProgramJson(cyclic,1024))
 assert.throws(()=>skillProgramJson('汉'.repeat(10),20));assert.throws(()=>skillProgramJson(Array(40000).fill(0),1000000))
})
test('附件路径可以直接形成只读普通文件，不接受控制目录和跨目录寻址',()=>{
 assert.equal(skillProgramPath('scripts/lib/util.mjs'),'scripts/lib/util.mjs')
 for(const path of ['', '../x','/root/a','a//b','a/./b','.teloa-bootstrap.cjs','a/.teloa-boot','a\\b','a:stream','a\0b','a'.repeat(101)])assert.throws(()=>skillProgramPath(path))
})
