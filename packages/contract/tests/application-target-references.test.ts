import test from 'node:test'
import assert from 'node:assert/strict'
import {randomUUID} from 'node:crypto'
import {encodeApplicationTargetReference,parseApplicationTargetReferences,readApplicationTargetReferenceIds,readApplicationTargetReferenceRequest} from '../src/application-target-references.ts'
test('应用目标引用严格解析且去重；选择请求不接受账号或执行主体',()=>{
 const request={requestId:randomUUID(),sessionId:'session-one',target:{application:'example/logs',connectionId:randomUUID()}},reference=encodeApplicationTargetReference(request.requestId)
 assert.deepEqual(readApplicationTargetReferenceRequest(request),request)
 assert.deepEqual(parseApplicationTargetReferences('查询 '+reference+' '+reference),[request.requestId])
 assert.deepEqual(parseApplicationTargetReferences('应用的使用说明'),[])
 for(const value of ['[[teloa-application-target:bad]]',reference.slice(0,-2),'[[teloa-application-target-invalid]]',reference.repeat(129)])assert.throws(()=>parseApplicationTargetReferences(value))
 for(const value of [{...request,subject:{kind:'owner'}},{...request,target:{...request.target,credentialId:randomUUID()}},{...request,sessionId:''}])assert.throws(()=>readApplicationTargetReferenceRequest(value))
 assert.throws(()=>readApplicationTargetReferenceIds([request.requestId,request.requestId]))
})
