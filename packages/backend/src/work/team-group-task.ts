import type {PoolClient} from 'pg'
import {isDeepStrictEqual} from 'node:util'
import {WorkError,groupDefinition,groupTaskCreateInput,taskDefinition,type GroupTaskCreateInput} from '@teloa/contract'
import {groupTaskTitle} from './task-title.ts'
import {readGroupDispatchTaskInput} from './group-routing-outbox.ts'
import {assertTeamExistingWork} from './team-work-lifecycle.ts'

export type GroupTaskAdmission=Readonly<{requestId:string}>
const permits=new WeakMap<GroupTaskAdmission,{db:PoolClient;transactionId:string;owner:string;input:GroupTaskCreateInput;scope:string;title:string}>()
const denied=()=>new WorkError('teloa/conflict','群派工与原受理待办不一致，不能作为原工作继续。')

/** 群派工先锁原 outbox，再锁角色／群／任务。纯结构输入或手动创建不能冒充已受理派工。 */
export async function groupTaskAdmission(db:PoolClient,owner:string,input:GroupTaskCreateInput):Promise<GroupTaskAdmission|undefined>{
 if(input.trigger!=='routed')return
 if(!(await db.query("select to_regclass('teloa_group_routing_outbox') present")).rows[0]?.present)return
 const row=(await db.query('select * from teloa_group_routing_outbox where owner_id=$1 and request_id=$2 for share',[owner,input.requestId])).rows[0]
 if(!row)return
 const fixed=groupTaskCreateInput(await readGroupDispatchTaskInput(db,owner,row))
 if(!['pending','leased','unknown','submitted'].includes(row.state)||!isDeepStrictEqual(fixed,input))throw denied()
 const group=(await db.query('select definition from teloa_groups where owner_id=$1 and id=$2',[owner,input.groupId])).rows[0]
 const message=(await db.query('select text from teloa_group_messages where owner_id=$1 and group_id=$2 and id=$3',[owner,input.groupId,input.messageId])).rows[0]
 if(!group||!message)throw denied()
 const permit=Object.freeze({requestId:input.requestId})
 const transactionId=(await db.query('select pg_current_xact_id()::text transaction_id')).rows[0].transaction_id
 permits.set(permit,{db,transactionId,owner,input:structuredClone(input),scope:input.businessTarget?.scope??groupDefinition(group.definition).scope,title:groupTaskTitle(message.text)})
 return permit
}

export async function assertGroupTaskAdmission(permit:GroupTaskAdmission,db:PoolClient,owner:string,input:{requestId:string;fields:unknown;assignee:unknown}):Promise<void>{
 const proof=permits.get(permit)
 if(!proof||proof.db!==db||proof.owner!==owner||input.requestId!==proof.input.requestId||!isDeepStrictEqual(input.fields,taskDefinition({title:proof.title,goal:proof.input.goal,scope:proof.scope,groupId:proof.input.groupId}))||!isDeepStrictEqual(input.assignee,proof.input.assignee??null))throw denied()
 if((await db.query('select pg_current_xact_id()::text transaction_id')).rows[0].transaction_id!==proof.transactionId)throw denied()
 await assertTeamExistingWork(db,owner,[proof.scope])
}
