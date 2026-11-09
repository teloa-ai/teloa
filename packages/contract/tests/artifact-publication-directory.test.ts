import test from 'node:test'
import assert from 'node:assert/strict'
import {readArtifactPublicationDirectoryInput as input,readArtifactPublicationDirectoryPage as page} from '../src/artifact-publication-directory.ts'
const id='22222222-2222-4222-8222-222222222222',original='11111111-1111-4111-8111-111111111111',requestId='33333333-3333-4333-8333-333333333333',at='2026-11-10T00:00:00.000Z'
const publication={requestId,source:{artifactId:original,version:1},contentHash:'a'.repeat(64),target:{kind:'team',scope:'SOC'},artifactId:id,ownerId:'owner',publishedAt:at},item={publication,title:'固定副本',availability:{artifactId:id,state:'available',withdrawal:null}}
test('发布目录筛选严格且有页大小上限，标题查询规范化但不解释权限字段',()=>{
 assert.deepEqual(input({query:'  100%_  '}),{query:'100%_',state:'all',source:'all',target:'all',limit:20})
 for(const bad of [{limit:0},{limit:51},{limit:1.2},{query:'x'.repeat(201)},{query:'bad\nquery'},{cursor:'bad='},{state:[]},{source:'skill'},{target:'external'},{scope:''},{ownerId:'other'},{authorized:true}])assert.throws(()=>input(bad))
})
test('目录回包固定请求、本人、顺序、来源和状态；不接受重复、越界或不匹配撤回',()=>{
 const request=input({limit:1}),response={ownerId:'owner',request,items:[item],nextCursor:'bmV4dA'}
 assert.deepEqual(page(response,request),response)
 for(const bad of [{...response,request:input({scope:'SOC'})},{...response,ownerId:'other'},{...response,items:[item,item]},{...response,items:[],nextCursor:'bmV4dA'},{...response,items:[{...item,targetTitle:'伪造项目'}]},{...response,items:[{...item,availability:{...item.availability,artifactId:original}}]}])assert.throws(()=>page(bad,request))
 for(const request of [input({source:'business-record'}),input({target:'project'}),input({state:'withdrawn'}),input({scope:'general'})])assert.throws(()=>page({ownerId:'owner',request,items:[item]},request))
 const source={kind:'publication',id,scope:'SOC',version:publication.contentHash,title:item.title},withdrawal={requestId,artifactId:id,expectedVersion:1,source,withdrawnAt:at},request2=input({state:'withdrawn'})
 assert.equal(page({ownerId:'owner',request:request2,items:[{...item,availability:{artifactId:id,state:'withdrawn',withdrawal}}]},request2).items[0]!.availability.state,'withdrawn')
 assert.throws(()=>page({ownerId:'owner',request:request2,items:[{...item,availability:{artifactId:id,state:'withdrawn',withdrawal:{...withdrawal,source:{...source,version:'b'.repeat(64)}}}}]},request2))
})
