import test from 'node:test'
import assert from 'node:assert/strict'
import {industrySkillName} from '../src/work/industry-skill-name.ts'
import {readRoleRunSkillSelection} from '../src/work/task-run-skills.ts'
const bytes=(text:string)=>new TextEncoder().encode(text)

test('方法名摘要支持普通、引用和 CRLF 写法，不从正文或包内编号猜测',()=>{
 for(const value of ['research-brief',"'research-brief'",'"research-brief"']){
  const text=`---\nname: ${value}\ndescription: |\n  简报\n  方法\n---\n正文 name: wrong-name`
  assert.equal(industrySkillName(bytes(text)),'research-brief')
  assert.equal(industrySkillName(bytes(text.replaceAll('\n','\r\n'))),'research-brief')
 }
 for(const header of ['description: name: research-brief','name: one\nname: two','name: one\n"name": two','name: one\n<<: *override','name: one\n  continued','name: >\n  two','name: *alias','name: "one\\u002dtwo"','name: One','name: one # ambiguous'])assert.equal(industrySkillName(bytes(`---\n${header}\n---\nname: research-brief`)),undefined,header)
 assert.equal(industrySkillName(new Uint8Array([255])),undefined)
})

test('运行的不可用方法集合必须来自员工声明，不能与固定安装相交或夹带未知字段',()=>{
 const binding={name:'fixed',installationId:'12345678-1234-4234-8234-123456789012'},names=['fixed','optional']
 assert.deepEqual(readRoleRunSkillSelection([binding],names),{bindings:[binding],unavailable:[]})
 assert.deepEqual(readRoleRunSkillSelection({bindings:[binding],unavailable:['optional']},names),{bindings:[binding],unavailable:['optional']})
 for(const input of [{bindings:[binding],unavailable:['fixed']},{bindings:[],unavailable:['other']},{bindings:[],unavailable:['optional','optional']},{bindings:[],unavailable:[],allowed:['other']},{bindings:[]}])assert.throws(()=>readRoleRunSkillSelection(input,names),{code:'teloa/storage-corrupt'})
})
