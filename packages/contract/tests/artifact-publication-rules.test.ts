import test from 'node:test'
import assert from 'node:assert/strict'
import {randomUUID} from 'node:crypto'
import {readArtifactPublicationRuleSave,readArtifactPublicationJob,readArtifactPublicationJobRetry} from '../src/index.ts'
const request={requestId:randomUUID(),ruleId:randomUUID(),expectedVersion:0,definition:{name:'项目成果发布',enabled:true,source:{projectId:randomUUID(),scope:'SOC'},target:{kind:'team',scope:'SOC'}}}
test('发布规则固定来源项目和目标，拒绝自报授权、正文条件与通配来源',()=>{
 assert.deepEqual(readArtifactPublicationRuleSave(request),request)
 for(const value of [{...request,actor:'owner'},{...request,expectedVersion:-1},{...request,definition:{...request.definition,when:'正文说允许发布'}},{...request,definition:{...request.definition,source:{scope:'SOC',projectId:'*'}}},{...request,definition:{...request.definition,target:{kind:'team',scope:'SOC',projectId:randomUUID()}}}])assert.throws(()=>readArtifactPublicationRuleSave(value),{code:'teloa/invalid-input'})
})
test('执行回执区分待办、失败和完成，重试固定尝试次数且不能改来源与规则',()=>{
 const job={id:randomUUID(),ruleId:request.ruleId,ruleVersion:1,ruleName:request.definition.name,source:{artifactId:randomUUID(),version:1},state:'pending',attempts:0,publicationId:null,error:null,createdAt:'2026-11-09T00:00:00Z',updatedAt:'2026-11-09T00:00:00Z'}
 assert.deepEqual(readArtifactPublicationJob(job),job)
 for(const value of [{...job,state:'completed'},{...job,state:'failed'},{...job,publicationId:randomUUID()},{...job,attempts:-1},{...job,state:'cancelled',error:{code:'secret',message:'x'}}])assert.throws(()=>readArtifactPublicationJob(value))
 assert.deepEqual(readArtifactPublicationJob({...job,state:'failed',attempts:1,error:{code:'teloa/forbidden',message:'来源不可用'}}).state,'failed')
 const retry={requestId:randomUUID(),jobId:job.id,expectedAttempts:1};assert.deepEqual(readArtifactPublicationJobRetry(retry),retry)
 assert.throws(()=>readArtifactPublicationJobRetry({...retry,target:request.definition.target}))
})
