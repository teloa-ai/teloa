import test from 'node:test'
import assert from 'node:assert/strict'
import {randomUUID} from 'node:crypto'
import {applicationSkillHttpScopeUsable} from '../src/application-skill-http.ts'
import {readApplicationConnection} from '../src/application-access.ts'
import {applicationDefinition} from '../../backend/tests/fixtures/application-package.ts'
import {legacyHttpSource} from './fixtures/application-skill-http.ts'
import {httpScope} from './fixtures/application-http-scope.ts'

test('旧技能就绪需要原路径、方法和所需请求头存在真实交集，连接基础路径也参与判断',()=>{
 const source=legacyHttpSource(),connection=readApplicationConnection({id:randomUUID(),version:1,libraryEntryId:randomUUID(),name:'日志',environment:'测试',baseUrl:'https://logs.example.com',network:'public',state:'active',definition:applicationDefinition()}),scope=httpScope()
 const check=(value=scope,c=connection)=>applicationSkillHttpScopeUsable(c,source,'https://logs.example.com',JSON.stringify(value))
 assert.equal(check(),true)
 assert.equal(check({...scope,rules:[{...scope.rules[0]!,paths:[{path:'/search-other',match:'prefix'}]}]}),false)
 assert.equal(check({...scope,rules:[{...scope.rules[0]!,methods:['DELETE']}]}),false)
 assert.equal(check({...scope,rules:[{...scope.rules[0]!,methods:['GET']}]}),false,'GET 不能承接必需请求体')
 assert.equal(check({...scope,rules:[{...scope.rules[0]!,headers:{allowed:['x-other'],required:{'x-other':['value']}}}]}),false)
 assert.equal(check(scope,{...connection,baseUrl:'https://logs.example.com/other'}),false)
 assert.equal(check({...scope,rules:[{...scope.rules[0]!,paths:[{path:'/',match:'prefix'}]}]}),true,'应用父路径可与旧声明的子路径相交')
 assert.equal(check({...scope,rules:[{...scope.rules[0]!,paths:[{path:'/',match:'exact'}]}]}),false)
 assert.equal(check({...scope,rules:[{...scope.rules[0]!,paths:[{path:'/jobs',match:'prefix'}]}]},{...connection,baseUrl:'https://logs.example.com/search'}),true)
 const exactBase={...source,secrets:[{...source.secrets[0]!,endpoints:[{origin:'https://logs.example.com',pathPrefixes:['/search']}]}]}
 assert.equal(applicationSkillHttpScopeUsable({...connection,baseUrl:'https://logs.example.com/search'},exactBase,'https://logs.example.com',JSON.stringify({...scope,rules:[{...scope.rules[0]!,paths:[{path:'/',match:'exact'}]}]})),true,'末尾斜线本身也是原声明允许的一个有效请求')
})
