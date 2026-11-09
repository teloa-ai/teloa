import test from 'node:test'
import assert from 'node:assert/strict'
import {randomUUID} from 'node:crypto'
import {readArtifactPublicationInput,readArtifactPublicationTarget,readArtifactPublication} from '../src/artifact-publication.ts'
test('发布请求严格绑定内容版本与目标；不能携带自报授权、发布主体或宽泛目标',()=>{
 const input={requestId:randomUUID(),source:{artifactId:randomUUID(),version:2},contentHash:'a'.repeat(64),target:{kind:'team',scope:'SOC'}}
 assert.deepEqual(readArtifactPublicationInput(input),input)
 const project={kind:'project',scope:'SOC',projectId:randomUUID()};assert.deepEqual(readArtifactPublicationTarget(project),project)
 for(const invalid of [{...input,authorized:true},{...input,ownerId:'other'},{...input,source:{...input.source,version:0}},{...input,contentHash:'unchecked'},{...input,target:{kind:'team',scope:'SOC',projectId:randomUUID()}},{...input,target:{kind:'all',scope:'*'}}])assert.throws(()=>readArtifactPublicationInput(invalid),{code:'teloa/invalid-input'})
 assert.equal(readArtifactPublication({...input,artifactId:randomUUID(),ownerId:'owner',publishedAt:'2026-11-09T00:00:00.000Z'}).source.version,2)
})
