import test from 'node:test'
import assert from 'node:assert/strict'
import { roleSupportsScope,isBusinessScopeLabel } from '../src/index.ts'

test('业务生命周期独立于计数：仅明确的待归档或归档状态可出现在标签中',()=>{
 const label={scope:'review',title:'核对团队',kind:'domain',loads:1,activeLoads:1,tasks:3,groups:1}
 assert.equal(isBusinessScopeLabel(label),true)
 for(const workState of ['draining','archived'])assert.equal(isBusinessScopeLabel({...label,workState}),true)
 for(const workState of [undefined,null,'accepting','deleted',0,{}])assert.equal(isBusinessScopeLabel({...label,workState}),false)
 assert.equal(isBusinessScopeLabel({...label,activeLoads:0,workState:'archived'}),true)
 assert.equal(isBusinessScopeLabel({...label,workState:'archived',extra:true}),false)
})

test('通用工作对任何岗位都成立，业务范围仍要求岗位声明含该范围',()=>{
  assert.equal(roleSupportsScope([],'general'),true)
  assert.equal(roleSupportsScope(['AppSec'],'SOC'),false)
  assert.equal(roleSupportsScope(['SOC'],'SOC'),true)
})
