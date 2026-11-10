import test from 'node:test'
import assert from 'node:assert/strict'
import {randomUUID} from 'node:crypto'
import {readSkillProgramUseGrant,skillProgramUseGrants,skillProgramGrantRule,skillProgramCallAllowed} from '../src/skill-program-grants.ts'
import {readTaskToolArgumentRules,taskToolArgumentsAllowed} from '../src/task-tool-arguments.ts'
import {skillProgramToolName,skillProgramDigest} from '../src/skill-program.ts'
import {readSkillProgramExecutionPermit} from '../src/skill-program-permission.ts'
const source=()=>({skill:'search-logs',installationId:randomUUID(),bundleHash:'a'.repeat(64)}),call={skill:'search-logs',script:'daily',parameters:'{"query":"error","limit":12}'}
test('脚本使用权限绑定确切安装与入口，业务参数不成为安装或身份授权',()=>{
 const grant={...source(),script:'daily'},rule=skillProgramGrantRule([grant]),rules=readTaskToolArgumentRules([rule])
 assert.deepEqual(skillProgramUseGrants(rules),[grant]);assert.equal(taskToolArgumentsAllowed(rules,skillProgramToolName,call),true)
 for(const args of [{...call,script:'delete'},{...call,skill:'other'},{...call,parameters:'[]'},{...call,parameters:'not json'},{...call,installationId:grant.installationId},{...call,employeeId:randomUUID()}])assert.equal(taskToolArgumentsAllowed(rules,skillProgramToolName,args),false)
 assert.equal(skillProgramCallAllowed([],call),false)
 assert.equal(taskToolArgumentsAllowed([{name:skillProgramToolName,anyArguments:true,allowed:[]}],skillProgramToolName,call),false,'形状候选永远不能充当实际脚本授权')
})
test('同名同入口不能绑定多个安装，不能使用整工具或许可版本字段偷带权限',()=>{
 const grant={...source(),script:'daily'}
 for(const invalid of [{...grant,bundleHash:'x'},{...grant,permissionVersion:1},{...grant,script:'../daily'},{...grant,installationId:'latest'}])assert.throws(()=>readSkillProgramUseGrant(invalid))
 for(const rules of [[{name:skillProgramToolName,allowed:[grant,{...grant,installationId:randomUUID()}]}],[{name:skillProgramToolName,anyArguments:true,allowed:[]}],[{name:skillProgramToolName,allowed:[grant],workspaceFiles:'default-workspace'}]])assert.throws(()=>skillProgramUseGrants(rules as never))
 assert.throws(()=>skillProgramUseGrants([skillProgramGrantRule([grant]),skillProgramGrantRule([grant])]))
})
test('运行许可严格固定代码摘要、许可代次和启停代次',()=>{
 const selected=source(),permit={source:selected,digest:skillProgramDigest(selected),permissionVersion:1,availabilityVersion:2}
 assert.deepEqual(readSkillProgramExecutionPermit(permit),permit)
 for(const change of [{digest:'b'.repeat(64)},{permissionVersion:0},{availabilityVersion:0},{source:{...selected,installationId:randomUUID()}},{current:true}])assert.throws(()=>readSkillProgramExecutionPermit({...permit,...change}))
})
