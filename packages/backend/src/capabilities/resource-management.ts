import {AsyncLocalStorage} from 'node:async_hooks'
import {WorkError,isBusinessScopeKey} from '@teloa/contract'

export type ResourceManagementAccess={ownerId:string;scope:string;assertCurrent:()=>Promise<void>}
const current=new AsyncLocalStorage<ResourceManagementAccess>()
const queues=new Map<string,Promise<void>>()
export const currentResourceManagement=()=>current.getStore()
export async function verifyResourceManagement(){await current.getStore()?.assertCurrent()}
/** 仅宿主可建立的调用上下文，不放进请求或持久化主体；事务提交点沿同一授权复核。 */
export async function withResourceManagement<T>(access:ResourceManagementAccess,write:boolean,operation:()=>Promise<T>):Promise<T>{
 if(!access.ownerId||!isBusinessScopeKey(access.scope)||access.scope==='general'||typeof access.assertCurrent!=='function')throw new WorkError('teloa/forbidden','知识管理需要可信的当前业务。')
 if(current.getStore())throw new WorkError('teloa/forbidden','不能在资源管理操作中切换身份。')
 // 只读方法先释放连接再返回，由此处核验结果；写入另在真正提交前核验。
 const run=()=>current.run(access,async()=>{await verifyResourceManagement();const value=await operation();await verifyResourceManagement();return value})
 if(!write)return run()
 // 原生并行调用等待时不占连接，给提交点的会话权限查询保留数据库连接。
 const result=(queues.get(access.ownerId)??Promise.resolve()).then(run),tail=result.then(()=>{},()=>{})
 queues.set(access.ownerId,tail);void tail.then(()=>{if(queues.get(access.ownerId)===tail)queues.delete(access.ownerId)})
 return result
}
