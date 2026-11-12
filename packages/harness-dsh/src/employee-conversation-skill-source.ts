import {createHash} from 'node:crypto'
import type {Agent} from '@deepseek-ai/dsh-agent'
import {isSkillName,type SkillSummary} from '@deepseek-ai/dsh-skill'
import {readRoleIndustrySkillSelection,readStoredSkillInstallation,readStoredSkillSelection,readStoredSkillAvailability,type SkillInstallation,type SkillInstallSource,type TaskRunSkillDatabase} from '@teloa/backend'
import {WorkError,type IndustryModelProbe} from '@teloa/contract'
import {readRoleConversationIdentity,type RoleContextPorts} from './role-conversation-context.ts'
import {resolveManagedRunSkillsByInstallation,type ManagedRunSkillPorts} from './managed-run-skills.ts'
import {verifySkillAdoptionTarget} from './skill-adoptions.ts'
import {resolveRoleSkills} from './role-skills.ts'
import type {EmployeeSkillSelection} from './employee-conversation-skills.ts'
import type {EmployeeMentionSelection} from './employee-mention-context.ts'

type IdentityPorts=Pick<RoleContextPorts,'owner'|'conversation'|'requestedRoleId'|'links'|'role'>
type Ports={identity:IdentityPorts;mention?:(sessionId:string)=>Promise<EmployeeMentionSelection|null>;pool:{connect:()=>Promise<TaskRunSkillDatabase>};managed:ManagedRunSkillPorts;source:()=>Promise<Pick<SkillInstallSource,'read'|'assertModelsReady'>>;models?:IndustryModelProbe}
const stable=(v:unknown)=>JSON.stringify(v,(_,item)=>item&&typeof item==='object'&&!Array.isArray(item)?Object.fromEntries(Object.entries(item).sort(([a],[b])=>a.localeCompare(b))):item)
const changed=()=>new WorkError('teloa/version-conflict','员工、团队或技能采用版本已变化，请重新发起本轮。')
const summary=(skill:SkillSummary)=>({name:skill.name,description:skill.description,invocation:skill.invocation,provider:skill.provider,source:skill.source,path:skill.path,resourceBase:skill.resourceBase})

/** 目录只读元数据；正文和附属文件仅在实际加载一个方法时验证，团队采用优先于全局默认。 */
export function createEmployeeConversationSkillSource(ports:Ports){return async(agent:Agent,signal:AbortSignal):Promise<EmployeeSkillSelection|null>=>{
 if(agent.session.header.origin==='subagent')return null
 const readIdentity=async()=>{
  const direct=await readRoleConversationIdentity(ports.identity,agent.session.id)
  if(direct)return {role:direct.role,scopeId:direct.link.scopeId,key:stable(direct)}
  const selected=await ports.mention?.(agent.session.id)
  if(!selected)return null
  await selected.assertCurrent()
  return {role:selected.role,scopeId:selected.scopeId,key:stable([selected.reference,selected.role,selected.scopeId])}
 }
 const identity=await readIdentity()
 if(!identity||identity.role.kind!=='employee')return null
 const role=identity.role,names=role.skills.filter(isSkillName),scope=identity.scopeId??(role.scopes.length===1?role.scopes[0]:undefined)
 const registry=agent.ctx.get('skills')
 if(!registry)throw new WorkError('teloa/skill-unavailable','员工方法目录尚未就绪。')
 type Slot={name:string;installation?:SkillInstallation;native?:ReturnType<typeof summary>;available:boolean;revision:unknown}
 const snapshot=async(currentSignal:AbortSignal)=>{
  currentSignal.throwIfAborted()
  if((await readIdentity())?.key!==identity.key)throw changed()
  const native=await registry.snapshot({scope:agent,cwd:agent.session.header.cwd,signal:currentSignal}),db=await ports.pool.connect()
  try{
   await db.query('begin isolation level repeatable read')
   const adopted=scope===undefined?{bindings:[],unavailable:names,revision:null,complete:false}:await readRoleIndustrySkillSelection(db,ports.identity.owner,scope,role.id,names,ports.models,false)
   const rows=(await db.query(`select n.name as requested_name,i.*,s.installation_id as selected_id,s.version as selected_version,s.updated_at as selected_updated_at,
    a.installation_id as availability_id,a.availability,a.version as availability_version,a.updated_at as availability_updated_at
    from unnest($2::text[],$3::uuid[]) as n(name,adopted_id)
    left join teloa_skill_selections s on s.owner_id=$1 and s.native_name=n.name and n.adopted_id is null and not (n.name=any($4::text[]))
    left join teloa_skill_installations i on i.owner_id=$1 and i.id=coalesce(n.adopted_id,s.installation_id)
    left join teloa_skill_install_availability a on a.owner_id=i.owner_id and a.installation_id=i.id`,[ports.identity.owner,names,names.map(name=>adopted.bindings.find(binding=>binding.name===name)?.installationId??null),adopted.unavailable])).rows
   if(rows.length!==names.length||new Set(rows.map(row=>row.requested_name)).size!==names.length)throw new WorkError('teloa/storage-corrupt','员工方法目录身份不一致。')
   const slots:Slot[]=[]
   for(const name of names){
    const row=rows.find(row=>row.requested_name===name)
    if(!row)throw new WorkError('teloa/storage-corrupt','员工方法目录缺少来源。')
    const exact=adopted.bindings.find(binding=>binding.name===name),selected=row.selected_id===null?undefined:readStoredSkillSelection({owner_id:ports.identity.owner,native_name:name,installation_id:row.selected_id,version:row.selected_version,updated_at:row.selected_updated_at},ports.identity.owner),id=exact?.installationId??selected?.installationId
    if(id){
     const installation=readStoredSkillInstallation(row,ports.identity.owner),availability=readStoredSkillAvailability({owner_id:ports.identity.owner,installation_id:row.availability_id,availability:row.availability,version:row.availability_version,updated_at:row.availability_updated_at},ports.identity.owner)
     if(installation.id!==id||installation.native.name!==name||installation.state!=='installed'||availability.installationId!==id)throw new WorkError('teloa/storage-corrupt','员工方法与采用安装身份不一致。')
     slots.push({name,installation,available:availability.availability==='enabled',revision:{selected,availability}})
    }else{
     const skill=!adopted.unavailable.includes(name)?native.skills.find(skill=>skill.name===name&&skill.provider!=='teloa-builtin'&&skill.provider!=='teloa-market'):undefined
     slots.push({name,...(skill?{native:summary(skill)}:{}),available:!!skill,revision:null})
    }
   }
   await db.query('commit');currentSignal.throwIfAborted()
   if((await readIdentity())?.key!==identity.key)throw changed()
   return {slots,revision:adopted.revision,complete:adopted.complete&&native.complete}
  }catch(error){await db.query('rollback');throw error}finally{db.release()}
 }
 const fixed=await snapshot(signal),fingerprint=stable(fixed),loaded=new Map<string,string>()
 const assertCurrent=async(currentSignal:AbortSignal)=>{if(stable(await snapshot(currentSignal))!==fingerprint)throw changed()}
 const skills=fixed.slots.map(slot=>{const native=slot.installation?.native,invocation=slot.native?.invocation;return {name:slot.name,description:native?.description??slot.native?.description??'Unavailable here (missing, disabled or not model-invocable).',invocation:{modelInvocable:slot.available&&(native?.modelInvocable??invocation?.modelInvocable??false),userInvocable:slot.available&&(native?.userInvocable??invocation?.userInvocable??false)}}})
 return {roleId:role.id,roleVersion:role.version,scopeId:identity.scopeId,complete:fixed.complete,skills,assertCurrent,
  read:async(name,currentSignal)=>{
   await assertCurrent(currentSignal)
   const slot=fixed.slots.find(slot=>slot.name===name)
   if(!slot?.available)throw new WorkError('teloa/forbidden','员工方法未绑定或已停用。')
   let body
   if(slot.installation){
    await verifySkillAdoptionTarget(ports.identity.owner,slot.installation,await ports.source(),ports.managed.managedFiles)
    body=(await resolveManagedRunSkillsByInstallation(ports.identity.owner,agent,[slot.installation.id],currentSignal,ports.managed))[0]!
   }else{
    body=(await resolveRoleSkills([name],async()=>{
     const skill=await registry.get(name,{scope:agent,cwd:agent.session.header.cwd,signal:currentSignal})
     if(!skill||stable(summary(skill))!==stable(slot.native))throw changed()
     return skill
    },currentSignal))[0]!
   }
   const hash=createHash('sha256').update(body.content).digest('hex'),prior=loaded.get(name)
   if(prior&&prior!==hash)throw changed()
   await assertCurrent(currentSignal);loaded.set(name,hash)
   return body
  },
 }
}}
