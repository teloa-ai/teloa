import test from 'node:test'
import assert from 'node:assert/strict'
import {readMarketResourceIdentity,marketResourceIdentityKey,industryResourceIdentity} from '../src/market-resource-identity.ts'
import {isIndustryPackageFormat,assertIndustryConfigurationResourceFormat} from '../src/industry-model-dependencies.ts'
import {compareIndustryUpdateCore,type IndustryUpdateSide} from '../src/industry-update-compare.ts'

test('稳定资源身份与显示名称、路径、鉴权声明分别处理，缺项和不明确的拼写拒绝',()=>{
 const identity={namespace:'example.soc',name:'incident-triage'}
 assert.deepEqual(readMarketResourceIdentity(identity),identity)
 assert.equal(marketResourceIdentityKey(identity),'example.soc/incident-triage')
 for(const value of [null,[],{}, {...identity,credential:'secret'}, {...identity,name:'报告'}, {...identity,name:'../triage'}, {...identity,name:'TRIAGE'}, {...identity,namespace:'example..soc'}, {...identity,namespace:' example.soc'}, {...identity,namespace:'https://example.com'}, {...identity,namespace:'x'.repeat(121)}, {...identity,name:''}])assert.throws(()=>readMarketResourceIdentity(value),{code:'teloa/invalid-input'})
})

test('v5 要求显式身份，旧格式只兼容读取且不能静默接受身份字段',()=>{
 const identity={namespace:'example',name:'triage'}
 assert.equal(isIndustryPackageFormat('teloa.business-package/v5'),true)
 assert.deepEqual(industryResourceIdentity('teloa.business-package/v5',identity),{identity})
 assert.throws(()=>industryResourceIdentity('teloa.business-package/v5',undefined),{code:'teloa/invalid-input'})
 for(const format of ['teloa.business-package/v2','teloa.business-package/v3','teloa.business-package/v4']){
  assert.deepEqual(industryResourceIdentity(format,undefined),{})
  assert.throws(()=>industryResourceIdentity(format,identity),{code:'teloa/invalid-input'})
 }
 assert.doesNotThrow(()=>assertIndustryConfigurationResourceFormat('teloa.business-package/v5','business-configuration'))
})

test('升级比较不能按包内编号冒用另一命名空间，也不默认为旧包认领身份',()=>{
 const before:IndustryUpdateSide={manifest:{identity:{namespace:'example',name:'team'},title:'团队',description:'描述',resources:[{id:'method',identity:{namespace:'example',name:'triage'},kind:'skill',title:'方法',version:'1.0.0',required:true,source:{kind:'local',path:'SKILL.md'}}],relations:[],entrypoints:['method']},manifestPath:'teloa.json',files:[]}
 const after=structuredClone(before);after.manifest.resources[0]!.version='1.1.0'
 assert.equal(compareIndustryUpdateCore(before,after).resources[0]?.change,'changed')
 const foreign=structuredClone(after);foreign.manifest.identity={namespace:'another',name:'team'}
 assert.throws(()=>compareIndustryUpdateCore(before,foreign),{code:'teloa/invalid-input'})
 const replaced=structuredClone(after);replaced.manifest.resources[0]!.identity={namespace:'another',name:'triage'}
 assert.throws(()=>compareIndustryUpdateCore(before,replaced),{code:'teloa/invalid-input'})
 const legacy=structuredClone(before);delete legacy.manifest.identity
 assert.throws(()=>compareIndustryUpdateCore(legacy,after),{code:'teloa/invalid-input'})
 const lost=structuredClone(after);delete lost.manifest.resources[0]!.identity
 assert.throws(()=>compareIndustryUpdateCore(before,lost),{code:'teloa/invalid-input'})
})
