import {createHash} from 'node:crypto'
import {WorkError,isRecord,resourceId,industryUpdateCanonical,readKnowledgeAdoptionSource,readKnowledgeAdoptionCommand,readKnowledgeAdoptionDirectory,readKnowledgeAdoptionPreview,readKnowledgeAdoptionReceipt} from '@teloa/contract'
import type {KnowledgeAdoptionService,WorkAccessLease} from '@teloa/backend'

export const knowledgeAdoptionOwnerEndpoints=['knowledge-adoptions/directory','knowledge-adoptions/preview','knowledge-adoptions/change','knowledge-adoptions/history'] as const
const hash=(value:unknown)=>createHash('sha256').update(industryUpdateCanonical(value)).digest('hex')
const invalid=()=>new WorkError('teloa/invalid-host-response','知识采用回包与请求不一致。')
/** 本人页面专用；不向员工或通用模型执行入口注册。 */
export function createKnowledgeAdoptionHandler(owner:string,scopes:()=>Promise<readonly string[]>,get:(seal:WorkAccessLease)=>Promise<Pick<KnowledgeAdoptionService,'directory'|'preview'|'change'|'history'>>){return async(endpoint:string,payload:unknown,seal:WorkAccessLease)=>{
 if(!seal||typeof seal.assertCurrent!=='function')throw new WorkError('teloa/forbidden','知识版本切换仅供本人页面确认。')
 if(!knowledgeAdoptionOwnerEndpoints.includes(endpoint as typeof knowledgeAdoptionOwnerEndpoints[number]))throw new WorkError('teloa/not-found','未提供此知识采用接口。')
 const method=endpoint.slice('knowledge-adoptions/'.length) as 'directory'|'preview'|'change'|'history'
 if(!isRecord(payload))throw new WorkError('teloa/invalid-input','知识采用请求不完整。')
 const command=method==='change'?readKnowledgeAdoptionCommand(payload):undefined,source=method==='preview'?readKnowledgeAdoptionSource(payload.source):undefined
 if(method==='preview'&&Object.keys(payload).length!==1||(method==='directory'||method==='history')&&(Object.keys(payload).length!==1||!resourceId(payload.loadId)))throw new WorkError('teloa/invalid-input','请选择知识所属的业务包。')
 seal.assertCurrent();const scopeIds=await scopes(),service=await get(seal);seal.assertCurrent()
 const raw:unknown=await service[method]({ownerId:owner,scopeIds},command??(source?{source}:payload));seal.assertCurrent()
 const checkPreview=(value:unknown)=>{const result=readKnowledgeAdoptionPreview(value),{impactDigest,...body}=result;if(result.ownerId!==owner||result.changes.some(c=>!scopeIds.includes(c.scope))||hash(body)!==impactDigest)throw invalid();return result}
 const checkReceipt=(value:unknown)=>{const result=readKnowledgeAdoptionReceipt(value);checkPreview(result.preview);if(result.ownerId!==owner)throw invalid();return result}
 try{
  if(method==='directory'){const result=readKnowledgeAdoptionDirectory(raw);if(result.items.some(s=>s.loadId!==payload.loadId||s.current.ownerId!==owner||!scopeIds.includes(s.scope)))throw invalid();return result}
  if(method==='preview'){const result=checkPreview(raw);if(industryUpdateCanonical(result.source)!==industryUpdateCanonical(source))throw invalid();return result}
  if(method==='change'){const result=checkReceipt(raw);if(result.requestId!==command!.requestId||result.preview.impactDigest!==command!.expectedImpactDigest||industryUpdateCanonical(result.preview.source)!==industryUpdateCanonical(command!.source))throw invalid();return result}
  if(!isRecord(raw)||Object.keys(raw).length!==1||!Array.isArray(raw.items)||raw.items.length>20)throw invalid();return {items:raw.items.map(checkReceipt)}
 }catch{throw invalid()}
}}
