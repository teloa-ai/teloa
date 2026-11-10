import type {PoolClient} from 'pg'
import type {IndustryUnloadBlocker} from '@teloa/contract'

/** 群范围在创建后固定。查询原消息、路由及投递事实；不以租约到期、阻塞或停止请求推断原生结束。 */
export async function industryUnloadGroupBlockers(db:PoolClient,owner:string,loadId:string,tables:Set<string>):Promise<IndustryUnloadBlocker[]>{
 const has=(...names:string[])=>names.every(name=>tables.has(name)),found:IndustryUnloadBlocker[]=[]
 if(!has('teloa_groups','teloa_group_messages'))return found
 if(has('teloa_group_routing_decisions')){
  const unsettled=["not exists(select 1 from teloa_group_routing_decisions d where d.owner_id=m.owner_id and d.message_id=m.id)"]
  if(has('teloa_group_routing_attempts'))unsettled.push("exists(select 1 from teloa_group_routing_attempts a where a.owner_id=m.owner_id and a.message_id=m.id and a.decision is null)")
  if(has('teloa_group_routing_wakes'))unsettled.push("exists(select 1 from teloa_group_routing_wakes w where w.owner_id=m.owner_id and w.message_id=m.id and w.state in ('pending','leased'))")
  const rows=(await db.query(`select m.id from teloa_group_messages m join teloa_groups g on g.owner_id=m.owner_id and g.id=m.group_id
   join teloa_industry_loads l on l.owner_id=g.owner_id and l.id=$2 and l.scope=g.definition->>'scope'
   where m.owner_id=$1 and (${unsettled.join(' or ')}) order by m.id limit 100`,[owner,loadId])).rows
  found.push(...rows.map(row=>({kind:'group-routing' as const,id:row.id})))
 }
 if(has('teloa_group_routing_outbox')){
  const rows=(await db.query(`select o.id from teloa_group_routing_outbox o join teloa_groups g on g.owner_id=o.owner_id and g.id=o.group_id
   join teloa_industry_loads l on l.owner_id=o.owner_id and l.id=$2 and (l.scope=g.definition->>'scope' or l.scope=o.business_target->>'scope')
   where o.owner_id=$1 and (o.state in ('waiting','pending','leased','submitted','unknown')
    or o.reply_execution is not null and (o.reply_execution->>'state' in ('prepared','submitting','accepted','active','unknown')
     or o.reply_execution ? 'nativeMessageId' and not (o.reply_execution ? 'evidence' or o.reply_execution ? 'nativeTerminal')))
   order by o.id limit 100`,[owner,loadId])).rows
  found.push(...rows.map(row=>({kind:'group-dispatch' as const,id:row.id})))
 }
 if(has('teloa_group_work_inputs','teloa_tasks')){
  const rows=(await db.query(`select i.request_id id from teloa_group_work_inputs i join teloa_groups g on g.owner_id=i.owner_id and g.id=i.group_id
   join teloa_tasks t on t.owner_id=i.owner_id and t.id=i.task_id
   join teloa_industry_loads l on l.owner_id=i.owner_id and l.id=$2 and (l.scope=g.definition->>'scope' or l.scope=t.definition->>'scope')
   where i.owner_id=$1 and i.state in ('reserved','continued','unknown') order by i.request_id limit 100`,[owner,loadId])).rows
  found.push(...rows.map(row=>({kind:'group-input' as const,id:row.id})))
 }
 if(has('teloa_task_runs','teloa_tasks')){
  const rows=(await db.query(`select r.id from teloa_task_runs r join teloa_tasks t on t.owner_id=r.owner_id and t.id=r.task_id
   join teloa_groups g on g.owner_id=r.owner_id and g.id::text=coalesce(r.input_text::jsonb#>>'{groupContext,groupId}',r.input_text::jsonb#>>'{planContext,reportGroup,groupId}')
   join teloa_industry_loads l on l.owner_id=r.owner_id and l.id=$2 and (l.scope=g.definition->>'scope' or l.scope=t.definition->>'scope')
   where r.owner_id=$1 and r.state='ended' and r.group_publication is not null
    and not exists(select 1 from teloa_group_messages m where m.owner_id=r.owner_id and m.run_id=r.id)
   order by r.id limit 100`,[owner,loadId])).rows
  found.push(...rows.map(row=>({kind:'group-dispatch' as const,id:row.id})))
 }
 return found.slice(0,100)
}
