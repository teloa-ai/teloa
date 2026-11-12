import {createHash} from 'node:crypto'
import type {Pool} from 'pg'
import {WorkError,readManagedMcpImpact,type ManagedMcpUsage} from '@teloa/contract'
import {readRoleToolGrant} from './role-tool-grants.ts'
import {readStoredRole} from './roles.ts'
import {readStoredTask} from './tasks.ts'
import type {IndustryMcpConnectionSource} from './industry-mcp-connection-source.ts'
import {readIndustryMcpConnectionBinding} from './industry-mcp-connections.ts'
import type {BusinessDefinitionSourceReader} from './business-definition-source.ts'
import {readStoredPlan} from './plans.ts'

/** 一次数据库快照读全实际引用；任何来源无法核验时拒绝预览，不把失败当作无人使用。 */
export class ManagedMcpUsageService{
 readonly pool:Pool;readonly source:Pick<IndustryMcpConnectionSource,'read'>;readonly definitions:Pick<BusinessDefinitionSourceReader,'forScopeVersioned'>
 constructor(pool:Pool,source:Pick<IndustryMcpConnectionSource,'read'>,definitions:Pick<BusinessDefinitionSourceReader,'forScopeVersioned'>){this.pool=pool;this.source=source;this.definitions=definitions}
 async list(owner:string,serverNames:readonly string[]):Promise<ManagedMcpUsage[]>{
  if(!owner||owner.length>128||serverNames.some(name=>!/^[A-Za-z0-9_-]{1,32}$/.test(name)))throw new WorkError('teloa/invalid-input','MCP 使用范围查询不正确。')
  if(!serverNames.length)return []
  const names=new Set(serverNames),usages:ManagedMcpUsage[]=[],db=await this.pool.connect()
  const hash=(value:unknown)=>createHash('sha256').update(JSON.stringify(value)).digest('hex')
  const matching=(tools:readonly string[])=>[...names].filter(name=>tools.some(tool=>tool.startsWith('mcp__'+name+'__')))
  try{
   await db.query('begin isolation level repeatable read')
   const instances=(await db.query(`select m.*,source.scope as load_scope
    from teloa_industry_mcp_instances m
    join teloa_industry_loads source on source.id=m.load_id and source.owner_id=m.owner_id and source.status<>'unloaded'
    where m.owner_id=$1 and m.state<>'detached' and exists (
     select 1 from teloa_industry_loads l join teloa_industry_load_items i on i.load_id=l.id and i.kind='mcp' and i.status='pending-adapter'
     where l.owner_id=m.owner_id and l.scope=m.scope and l.status='active' and coalesce(i.carried_from,i.instance_id)=m.item_instance_id
    ) order by m.id`,[owner])).rows
   for(const row of instances){
    if(row.scope!==row.load_scope)throw new WorkError('teloa/storage-corrupt','MCP 实例与所属业务不一致。')
    const fixed=await this.source.read(db,owner,{loadId:row.load_id,itemInstanceId:row.item_instance_id})
    const servers=new Set([fixed.definition.serverName,...row.binding?[readIndustryMcpConnectionBinding(row.binding).serverName]:[]])
    for(const serverName of servers)if(names.has(serverName))usages.push({serverName,kind:'team',id:row.id,scope:row.scope,title:row.item_local_id,state:row.state,revision:hash([row.revision,fixed.fileHash,row.binding])})
   }
   const employees=(await db.query("select r.*,row_to_json(g.*) as current_grant from teloa_roles r left join lateral (select * from teloa_role_tool_grants where role_id=r.id order by role_version desc limit 1) g on true where r.owner_id=$1 and r.state<>'retired'",[owner])).rows
   const inherited=employees.some(row=>!row.current_grant)&&instances.length?(await db.query(`select r.role_id,r.revision,m.id instance_id
    from teloa_industry_loads l
    join teloa_industry_load_items ri on ri.load_id=l.id and ri.kind='role' and ri.status not in ('skipped','detached')
    join teloa_industry_role_instances r on r.owner_id=l.owner_id and r.item_instance_id=coalesce(ri.carried_from,ri.instance_id)
    join teloa_industry_load_items i on i.load_id=l.id and i.kind='mcp' and i.status='pending-adapter'
    join teloa_industry_mcp_instances m on m.owner_id=l.owner_id and m.scope=l.scope and m.item_instance_id=coalesce(i.carried_from,i.instance_id)
    where l.owner_id=$1 and l.status='active' and r.phase in ('prepared','needs-recovery') and m.id=any($2::uuid[])
     and l.relations @> jsonb_build_array(jsonb_build_object('kind','role-connection','from',ri.instance_id::text,'to',i.instance_id::text))
    order by l.id,ri.instance_id,i.instance_id`,[owner,instances.map(row=>row.id)])).rows:[]
   for(const row of employees){
    const role=readStoredRole(row),raw=row.current_grant
    if(!raw){
     const references=inherited.filter(reference=>reference.role_id===role.id)
     for(const reference of references)for(const use of usages.filter(use=>use.kind==='team'&&use.id===reference.instance_id))
      if(role.scopes.includes(use.scope))usages.push({...use,kind:'employee',id:role.id,title:role.name,state:role.state,revision:hash([role.version,reference.revision,use.revision])})
     continue
    }
    const grant=readRoleToolGrant({...raw,created_at:new Date(raw.created_at)})
    if(grant.roleVersion>role.version)throw new WorkError('teloa/storage-corrupt','员工授权版本不正确。')
    if(grant.state!=='active')continue
    for(const serverName of matching(grant.rules.map(rule=>rule.name)))for(const scope of role.scopes)usages.push({serverName,kind:'employee',id:role.id,scope,title:role.name,state:role.state,revision:hash([role.version,grant])})
   }
   const runs=(await db.query("select r.id as run_id,r.state as run_state,r.allowed_tools,r.role_version,t.* from teloa_task_runs r join teloa_tasks t on t.id=r.task_id and t.owner_id=r.owner_id where r.owner_id=$1 and r.state in ('prepared','submitting','accepted','active')",[owner])).rows
   for(const row of runs){
    const task=readStoredTask(row)
    if(!Array.isArray(row.allowed_tools)||row.allowed_tools.some((name:unknown)=>typeof name!=='string'))throw new WorkError('teloa/storage-corrupt','运行工具快照不正确。')
    for(const serverName of matching(row.allowed_tools))usages.push({serverName,kind:'run',id:row.run_id,scope:task.scope,title:task.title,state:row.run_state,revision:hash([row.run_state,row.allowed_tools,row.role_version])})
   }
   for(const row of (await db.query("select * from teloa_plans where owner_id=$1 and state<>'archived' order by id",[owner])).rows){
    const plan=readStoredPlan(row),servers=plan.ownerGrant?matching(plan.ownerGrant.policy.allowedTools):[...new Set(usages.filter(use=>use.kind==='employee'&&use.id===plan.roleId&&use.scope===plan.scope).map(use=>use.serverName))]
    for(const serverName of servers)usages.push({serverName,kind:'automation',id:plan.id,scope:plan.scope,title:plan.title,state:plan.state,revision:hash([plan.version,plan.configVersion,plan.state,plan.ownerGrant?.policyHash])})
   }
   const scopes=(await db.query("select scope from teloa_business_scopes where owner_id=$1 and scope<>'general' order by scope",[owner])).rows
   for(const {scope} of scopes)for(const bundle of await this.definitions.forScopeVersioned(db,owner,scope))for(const mapping of bundle.mappings){
    const source=mapping.definition.source
    if(source.kind==='mcp-tool'&&names.has(source.serverName))usages.push({serverName:source.serverName,kind:'sync',id:mapping.definition.id,scope,title:mapping.definition.title,state:'configured',revision:hash(mapping)})
   }
   const unique=new Map<string,ManagedMcpUsage>()
   for(const use of usages){const key=JSON.stringify([use.serverName,use.kind,use.id,use.scope]),previous=unique.get(key);unique.set(key,previous?{...use,revision:hash([previous.revision,use.revision])}:use)}
   const result=readManagedMcpImpact({digest:'0'.repeat(64),usages:[...unique.values()]}).usages
   await db.query('commit');return result
  }catch(error){await db.query('rollback');throw error}finally{db.release()}
 }
}
