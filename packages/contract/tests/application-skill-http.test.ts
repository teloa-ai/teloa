import test from 'node:test'
import assert from 'node:assert/strict'
import {readApplicationSkillHttpCall,readApplicationSkillHttpSource} from '../src/application-skill-http.ts'
import {skillHttpSource} from './fixtures/application-skill-http.ts'

test('Skill HTTP 使用应用操作参数，调用方不能指定连接、身份或密钥',()=>{
 const input={skill:'log-search',application:'example.apps/logs',operation:'search',parameters:'{"query":"error"}'}
 assert.deepEqual(readApplicationSkillHttpCall(input),{skill:'log-search',call:{application:input.application,operation:'search',parameters:{query:'error'}}})
 for(const extra of ['url','headers','body','connectionId','employeeId','credentialId','subject','token'])assert.throws(()=>readApplicationSkillHttpCall({...input,[extra]:'injected'}),{code:'teloa/invalid-input'})
 assert.throws(()=>readApplicationSkillHttpCall({skill:'log-search',method:'POST',url:'https://logs.example.com/search'}),{code:'teloa/invalid-input'})
})
test('Skill 来源只保存安装身份与包摘要，不接受秘密声明或旧映射',()=>{
 const source=skillHttpSource();assert.deepEqual(readApplicationSkillHttpSource(source),source)
 for(const extra of ['secrets','declarationHash','group','mappingId'])assert.throws(()=>readApplicationSkillHttpSource({...source,[extra]:'old'}),{code:'teloa/invalid-input'})
 assert.throws(()=>readApplicationSkillHttpSource({...source,bundleHash:'bad'}),{code:'teloa/invalid-input'})
})
