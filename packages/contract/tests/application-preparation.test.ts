import test from 'node:test'
import assert from 'node:assert/strict'
import {createHash,randomUUID} from 'node:crypto'
import {applicationDefinitionHash,readApplicationPreparation} from '../src/application-preparation.ts'
import {industryUpdateCanonical} from '../src/industry-update-compare.ts'
import type {ApplicationDefinition} from '../src/application-definition.ts'

const roleItemId=randomUUID(),connection={id:randomUUID(),name:'生产日志',selected:true,state:'ready'},check={subject:{kind:'employee',id:randomUUID()},roleItemId,state:'ready',connections:[connection]}
const summary=()=>({application:'example.apps/logs',version:'1.2.0',definitionHash:'a'.repeat(64),local:true,checks:[structuredClone(check)]})
test('准备清单分别保留员工、本人和未创建员工的身份；拒绝混入密钥、程序或其他主体',()=>{
 assert.deepEqual(readApplicationPreparation(summary()),summary())
 const owner={subject:{kind:'owner'},roleItemId:null,state:'connection',connections:[]}
 const employee={subject:null,roleItemId,state:'employee',connections:[]}
 for(const value of [owner,employee])assert.deepEqual(readApplicationPreparation({...summary(),checks:[value]}).checks,[value])
 for(const bad of [
  {...summary(),token:'secret'}, {...summary(),definition:{}}, {...summary(),local:'true'}, {...summary(),checks:[]},
  {...summary(),application:'logs'}, {...summary(),definitionHash:'x'.repeat(64)}, {...summary(),version:'latest'},
  {...summary(),checks:[{...check,subject:{kind:'service',id:randomUUID()}}]},
  {...summary(),checks:[{...check,roleItemId:null}]}, {...summary(),checks:[{...owner,roleItemId}]},
  {...summary(),checks:[{...employee,subject:{kind:'owner'}}]}, {...summary(),checks:[{...employee,connections:[connection]}]},
  {...summary(),checks:[{...check,subject:null}]}, {...summary(),checks:[{...check,credentialId:randomUUID()}]},
  {...summary(),checks:[check,check]}, {...summary(),checks:[{...check,connections:[connection,connection]}]},
  {...summary(),checks:[{...check,connections:[{...connection,token:'secret'}]}]},
  {...summary(),checks:[{...check,connections:[{...connection,selected:false}]}]},
  {...summary(),checks:[{...check,connections:[{...connection,state:'binding'}]}]},
  {...summary(),checks:[{...check,state:'connection'}]},
 ])assert.throws(()=>readApplicationPreparation(bad),{code:'teloa/invalid-input'})
})
test('浏览器与后端对当前完整采用定义计算同一摘要；字段顺序不影响，能力变化必须影响',()=>{
 const definition:ApplicationDefinition={format:'teloa.application/v1',identity:{namespace:'example.apps',name:'logs'},version:'1.0.0',title:'日志',description:'查询日志',authentication:{kind:'none'},capabilities:{kind:'mcp',transport:'http',discovery:'per-identity',requiredTools:[]},companionSkills:[]}
 const expected=createHash('sha256').update(industryUpdateCanonical(definition)).digest('hex')
 assert.equal(applicationDefinitionHash(definition),expected)
 assert.equal(applicationDefinitionHash(Object.fromEntries(Object.entries(definition).reverse()) as ApplicationDefinition),expected)
 assert.notEqual(applicationDefinitionHash({...definition,authentication:{kind:'bearer'}}),expected)
})
