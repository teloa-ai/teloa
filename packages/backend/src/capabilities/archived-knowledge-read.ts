import {WorkError} from '@teloa/contract'

declare const archivedKnowledgeRead:unique symbol
export type ArchivedKnowledgeRead={readonly [archivedKnowledgeRead]:true}
type Reference={ownerId:string;knowledgeId:string;version:number;contentHash:string;bytes:number}
const issued=new WeakMap<object,Readonly<Reference>>()
/** 仅员工知识服务在核对当前绑定及历史来源后签发；不从包入口导出。 */
export function createArchivedKnowledgeRead(reference:Reference):ArchivedKnowledgeRead{
 const capability=Object.freeze({}) as ArchivedKnowledgeRead
 issued.set(capability,Object.freeze({...reference}));return capability
}
export function authorizeArchivedKnowledgeRead(capability:ArchivedKnowledgeRead,ownerId:string):Readonly<Reference>{
 const fixed=issued.get(capability)
 if(!fixed||fixed.ownerId!==ownerId)throw new WorkError('teloa/forbidden','历史正文需要当前员工知识管理授权。')
 return fixed
}
