import test from 'node:test'
import assert from 'node:assert/strict'
import {createArtifactPublicationApi} from '../src/client/artifact-publication-api.ts'
import {createArtifactApi} from '../src/client/artifact-api.ts'
const id='11111111-1111-4111-8111-111111111111',original='22222222-2222-4222-8222-222222222222',requestId='33333333-3333-4333-8333-333333333333',at='2026-11-10T00:00:00.000Z',source={kind:'publication' as const,id,scope:'SOC',version:'a'.repeat(64),title:'固定报告'}
const publication={requestId,source:{artifactId:original,version:1},contentHash:source.version,target:{kind:'team',scope:'SOC'},artifactId:id,ownerId:'owner',publishedAt:at},item={publication,title:source.title,availability:{artifactId:id,state:'available',withdrawal:null}}
test('客户端目录只发一次规范化摘要请求，拒绝混入别的筛选、状态和重复行',async()=>{
 const call=async(method:string,input:unknown)=>{assert.equal(method,'artifacts/publication/directory');return {ownerId:'owner',request:input,items:[item]}}
 const result=await createArtifactPublicationApi(call).directory({query:' 固定 ',source:'artifact',scope:'SOC'})
 assert.equal(result.request.query,'固定');assert.deepEqual(result.items,[item])
 for(const change of [{request:{}},{items:[item,item]},{items:[{...item,publication:{...publication,target:{kind:'team',scope:'general'}}}]}])await assert.rejects(createArtifactPublicationApi(async(_method,input)=>({...await call('artifacts/publication/directory',input),...change})).directory({scope:'SOC'}))
})
test('已打开的另一标签可发现并恢复后来写入的发布撤回，不取正文或产生新请求',async()=>{
 let raw:string|null=null;const storage={read:()=>raw,write:(value:string)=>{raw=value},clear:()=>{raw=null}},sent:unknown[]=[]
 const copy={artifactId:id,ownerId:'owner',number:1,source,content:{title:source.title,sections:[{id:'body',title:'正文',text:'原内容'}],snapshotIds:[],note:'保留'},createdAt:at}
 const call=async(method:string,input:unknown)=>{if(method==='artifacts/versions')return [copy];assert.equal(method,'artifacts/withdraw');sent.push(structuredClone(input));if(sent.length===1)throw Error('回包丢失');return {...input as object,withdrawnAt:at}}
 const existing=createArtifactApi(async(method,input)=>{assert.notEqual(method,'artifacts/versions','恢复不重新读正文');return call(method,input)},storage)
 assert.deepEqual(existing.publicationWithdrawalRecoveries(),[])
 const original=createArtifactApi(call,storage);await assert.rejects(original.withdraw(id),/回包丢失/)
 assert.deepEqual(existing.publicationWithdrawalRecoveries(),[{artifactId:id,title:source.title}]);await existing.recoverWithdrawal(id);assert.deepEqual(sent[0],sent[1]);assert.deepEqual(existing.publicationWithdrawalRecoveries(),[]);assert.equal(raw,null)
 assert.deepEqual(original.publicationWithdrawalRecoveries(),[],'其他标签已完成核对时，原标签不能继续展示旧待办');assert.equal(original.withdrawalPending(id),false);assert.equal(sent.length,2)
})
