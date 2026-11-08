import type {Pool} from 'pg'

const queues=new WeakMap<Pool,Map<string,Promise<void>>>()
/** 等待同一主人的应用短事务时不占连接，给提交时的权限复核保留连接。
 * 仅包围数据库事务；外部 HTTP/MCP 请求不进入队列。数据库锁仍负责跨进程互斥。
 * 事务内组合操作须复用现有 PoolClient，不能再次排队。
 */
export function queueApplicationTransaction<T>(pool:Pool,owner:string,run:()=>Promise<T>):Promise<T>{
 let queue=queues.get(pool);if(!queue){queue=new Map();queues.set(pool,queue)}
 const result=(queue.get(owner)??Promise.resolve()).then(run),tail=result.then(()=>{},()=>{})
 queue.set(owner,tail)
 void tail.then(()=>{if(queue.get(owner)===tail)queue.delete(owner)})
 return result
}
