import {createHash} from 'node:crypto'
import {industryUpdateCanonical,type KnowledgeAdoptionDirectory,type KnowledgeAdoptionPreview,type KnowledgeAdoptionReceipt,type KnowledgeAdoptionCommand,type KnowledgeAdoptionSource,type WorkResource} from '../../src/index.ts'
export const adoptionHash=(v:unknown)=>createHash('sha256').update(industryUpdateCanonical(v)).digest('hex')
export function knowledgeAdoptionFixture(count=2){
 const id=(i:number)=>'00000000-0000-4000-8000-'+String(i).padStart(12,'0'),loadId=id(1),owner='owner',scope='SOC',time='2026-11-09T00:00:00.000Z'
 const resource=(i:number,version:number):WorkResource=>({id:id(100+i*3+version),ownerId:owner,title:'知识 '+(i+1),sourceId:'fixture_'+i+'_'+version,sourceVersion:adoptionHash([i,version]),scopeIds:[scope],version:1,status:'active',createdAt:time,updatedAt:time})
 const items=Array.from({length:count},(_,i)=>({loadId,itemInstanceId:id(10+i),scope,teamTitle:'安全运营',title:'运营知识条目 '+(i+1),revision:0,original:resource(i,0),current:resource(i,0)})),candidates=items.flatMap((s,i)=>[s.original,resource(i,1)]),targets=items.map((s,i)=>({loadId,itemInstanceId:s.itemInstanceId,resourceIds:[s.original.id,resource(i,1).id]}))
 const directory:KnowledgeAdoptionDirectory={items,candidates,targets,versions:candidates.map((r,i)=>({resourceId:r.id,version:i%2===0?'1.0.0':'2.0.0'}))}
 const source:KnowledgeAdoptionSource={kind:'select',changes:items.slice(0,2).map((s,i)=>({loadId,itemInstanceId:s.itemInstanceId,targetResourceId:resource(i,1).id}))}
 const body={ownerId:owner,source,changes:items.slice(0,2).map((s,i)=>({...s,target:resource(i,1),currentPublishedVersion:'1.0.0',targetPublishedVersion:'2.0.0',available:i!==1,employees:[{roleId:id(500+i),name:'分析员 '+(i+1),originResourceId:s.original.id,currentResourceId:s.current.id,targetResourceId:resource(i,1).id,action:'follow' as const,selectionRevision:0}],stateHash:adoptionHash(s)}))}
 const preview:KnowledgeAdoptionPreview={...body,impactDigest:adoptionHash(body)},command:KnowledgeAdoptionCommand={requestId:id(2),source,expectedImpactDigest:preview.impactDigest},receipt:KnowledgeAdoptionReceipt={ownerId:owner,requestId:command.requestId,preview,results:preview.changes.map(c=>({loadId,itemInstanceId:c.itemInstanceId,revision:1})),createdAt:time}
 const latest:KnowledgeAdoptionDirectory={...directory,items:items.map(s=>{const c=preview.changes.find(c=>c.itemInstanceId===s.itemInstanceId);return c?{...s,current:c.target,revision:1}:s})}
 return {owner,scope,loadId,directory,source,preview,command,receipt,latest}
}
