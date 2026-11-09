import test from 'node:test'
import assert from 'node:assert/strict'
import {randomUUID} from 'node:crypto'
import {readArtifactPublicationInput,readArtifactPublicationTarget,readArtifactPublication} from '../src/artifact-publication.ts'
import {artifactContent,artifactContentSnapshotIds} from '../src/artifacts.ts'
test('发布请求严格绑定内容版本与目标；不能携带自报授权、发布主体或宽泛目标',()=>{
 const input={requestId:randomUUID(),source:{artifactId:randomUUID(),version:2},contentHash:'a'.repeat(64),target:{kind:'team',scope:'SOC'}}
 assert.deepEqual(readArtifactPublicationInput(input),input)
 const project={kind:'project',scope:'SOC',projectId:randomUUID()};assert.deepEqual(readArtifactPublicationTarget(project),project)
 for(const invalid of [{...input,authorized:true},{...input,ownerId:'other'},{...input,source:{...input.source,version:0}},{...input,contentHash:'unchecked'},{...input,target:{kind:'team',scope:'SOC',projectId:randomUUID()}},{...input,target:{kind:'all',scope:'*'}}])assert.throws(()=>readArtifactPublicationInput(invalid),{code:'teloa/invalid-input'})
 assert.deepEqual(readArtifactPublication({...input,artifactId:randomUUID(),ownerId:'owner',publishedAt:'2026-11-09T00:00:00.000Z'}).source,input.source)
})
test('业务记录发布固定完整引用，不能混用成果身份、替换正文或携带原消息图片',()=>{
 const source={kind:'business-record',record:{scope:'SOC',type:'ticket',id:'ticket-1',version:2,snapshotHash:'c'.repeat(64)}},input={requestId:randomUUID(),source,contentHash:'a'.repeat(64),target:{kind:'team',scope:'SOC'}}
 assert.deepEqual(readArtifactPublicationInput(input),input)
 for(const invalid of [{...input,source:{...source,artifactId:randomUUID()}},{...input,source:{...source,version:2}},{...input,source:{...source,record:{...source.record,fields:[]}}},{...input,source:{...source,record:{...source.record,snapshotHash:'latest'}}},{...input,messageImages:[]},{...input,ownerId:'someone'}])assert.throws(()=>readArtifactPublicationInput(invalid),{code:'teloa/invalid-input'})
})
test('发布消息图片独立计数并严格绑定消息和块，旧无图内容仍兼容',()=>{
 const messageSnapshotId='a'.repeat(64),images=Array.from({length:12},(_,blockIndex)=>({messageSnapshotId,blockIndex,snapshotId:blockIndex.toString(16).padStart(64,'0')}))
 const content={title:'带图成果',sections:[],snapshotIds:[],messageSnapshotIds:[messageSnapshotId],messageImages:images,note:'固定原图'}
 assert.equal(artifactContentSnapshotIds(artifactContent(content)).length,12)
 for(const messageImages of [[images[0],images[0]],[{...images[0],blockIndex:-1}],[{...images[0],messageSnapshotId:'b'.repeat(64)}],[{...images[0],authorized:true}]])assert.throws(()=>artifactContent({...content,messageImages}),{code:'teloa/invalid-input'})
 assert.throws(()=>artifactContent({...content,snapshotIds:images.map(image=>image.snapshotId)}),{code:'teloa/invalid-input'})
 const input={requestId:randomUUID(),source:{artifactId:randomUUID(),version:1},contentHash:'b'.repeat(64),target:{kind:'team',scope:'SOC'},messageImages:[...images].reverse()}
 assert.deepEqual(readArtifactPublicationInput(input).messageImages,images)
 const old={title:'旧成果',sections:[{id:'body',title:'结论',text:'正文'}],snapshotIds:[],note:'旧版本'}
 assert.deepEqual(artifactContent(old),old)
})
