import {applicationSelections} from './application-selections.ts'
import {readApplicationSelection} from '@teloa/contract'
import {queueApplicationTransaction} from './application-transactions.ts'
import {createHash} from 'node:crypto'
import type {PoolClient} from 'pg'
import {WorkError,isBusinessScopeKey,applicationFields,applicationId,applicationKey,applicationText,applicationSubjectKey,applicationOperationGrants,applicationGrantRule,applicationCallToolName,readApplicationConnection,readApplicationCredential,readApplicationBinding,readApplicationDefault,readApplicationOperationGrant,industryUpdateCanonical,type DigitalRole,type ApplicationOperationGrant} from '@teloa/contract'
import {ApplicationAccessService,applicationGrantCandidates} from './application-access.ts'
import {RoleToolGrantService,readRoleToolGrant} from './role-tool-grants.ts'
import {readStoredRole} from './roles.ts'
import {beginTeamConfigurationChange,finishTeamConfigurationChange,type TeamConfigurationChangeSet} from './team-configuration-revisions.ts'

/** 范围与来源由真实平台会话签发，模型正文只能选择业务内的目标员工。 */
export type ApplicationManagement={scope:string;sessionId:string;instructionId?:string;assertCurrent:()=>Promise<void>}
const denied=()=>new WorkError('teloa/forbidden','只能在当前业务的平台会话配置该业务独立使用的员工应用。')
const changed=()=>new WorkError('teloa/version-conflict','员工、连接、账号或操作授权已变化，请重新读取应用配置。')
const digest=(value:unknown)=>createHash('sha256').update(industryUpdateCanonical(value)).digest('hex')
const subject=(roleId:string)=>({kind:'employee' as const,id:roleId})
async function authorize(management:ApplicationManagement,write=false){
 if(!management||!isBusinessScopeKey(management.scope)||management.scope==='general'||typeof management.assertCurrent!=='function')throw denied()
 applicationText(management.sessionId,512);if(write)applicationText(management.instructionId,512)
 await management.assertCurrent()
}

export class ApplicationManagementService{
 readonly applications:ApplicationAccessService;readonly grants:RoleToolGrantService
 constructor(applications:ApplicationAccessService,grants:RoleToolGrantService){if(applications.pool!==grants.pool)throw denied();this.applications=applications;this.grants=grants}
 private async tx<T>(owner:string,management:ApplicationManagement,write:boolean,run:(db:PoolClient,configurationChange:TeamConfigurationChangeSet)=>Promise<T>,configurationRequestId?:string):Promise<T>{
  applicationText(owner,128);await authorize(management,write)
  return queueApplicationTransaction(this.applications.pool,owner,async()=>{
  await authorize(management,write);const db=await this.applications.pool.connect()
  try{
   await db.query('begin')
   const configurationChange=configurationRequestId?await beginTeamConfigurationChange(db,owner,[management.scope]):[]
   if(write)await db.query('select pg_advisory_xact_lock(hashtextextended($1,0))',['applications:'+owner])
   const result=await run(db,configurationChange)
   if(configurationRequestId)await finishTeamConfigurationChange(db,configurationChange,{kind:'application-configuration',requestId:configurationRequestId},this.applications.identity.now())
   await authorize(management,write);await db.query('commit');return result
  }catch(error){await db.query('rollback').catch(()=>{});throw error}finally{db.release()}
  })
 }
 private async role(db:PoolClient,owner:string,id:string,management:ApplicationManagement,write=false):Promise<DigitalRole>{
  const row=(await db.query(`select * from teloa_roles where owner_id=$1 and id=$2 and definition->>'kind'='employee' and definition->'scopes'=$3::jsonb for ${write?'update':'share'}`,[owner,id,JSON.stringify([management.scope])])).rows[0]
  if(!row)throw denied();const role=readStoredRole(row);if(role.kind!=='employee'||role.scopes.length!==1||role.scopes[0]!==management.scope)throw denied();return role
 }
 /** 工作空间连接是可显式选用的候选；此目录不包含其他员工的绑定、授权、账号或工具目录。 */
 async connections(owner:string,input:unknown,management:ApplicationManagement){
  const row=applicationFields(input,['roleId','after']),roleId=applicationId(row.roleId),after=row.after===undefined?null:applicationId(row.after)
  return this.tx(owner,management,false,async db=>{
   await this.role(db,owner,roleId,management)
   const rows=(await db.query('select id,version,value from teloa_application_connections where owner_id=$1 and ($2::uuid is null or id>$2) order by id limit 51',[owner,after])).rows
   const items=rows.slice(0,50).map(row=>{const c=readApplicationConnection(row.value);if(c.id!==row.id||c.version!==row.version)throw denied();return {id:c.id,version:c.version,name:c.name,application:applicationKey(c.definition),title:c.definition.title,environment:c.environment,state:c.state,authentication:c.definition.authentication.kind}})
   return {items,nextCursor:rows.length>50?items.at(-1)!.id:null}
  })
 }
 private async snapshot(db:PoolClient,owner:string,role:DigitalRole,connectionId:string){
  const raw=(await db.query('select * from teloa_application_connections where owner_id=$1 and id=$2 for share',[owner,connectionId])).rows[0]
  if(!raw)throw denied();const connection=readApplicationConnection(raw.value);if(connection.id!==raw.id||connection.version!==raw.version)throw denied()
  const subjectKey=applicationSubjectKey(subject(role.id))
  // SQL 仅取已选连接的凭据元数据；材料引用也不进入管理服务。
  const credentials=(await db.query("select id,version,value->'credential' credential from teloa_application_credentials where owner_id=$1 and connection_id=$2 order by id limit 257 for share",[owner,connectionId])).rows.map(row=>{const credential=readApplicationCredential(row.credential);if(credential.id!==row.id||credential.version!==row.version||credential.connectionId!==connectionId)throw denied();return credential})
  if(credentials.length>256)throw new WorkError('teloa/conflict','此连接账号数量过多，请在应用页面整理后重试。')
  const bindingRow=(await db.query('select id,version,value from teloa_application_bindings where owner_id=$1 and subject_key=$2 and connection_id=$3 for share',[owner,subjectKey,connectionId])).rows[0]
  const binding=bindingRow?readApplicationBinding(bindingRow.value):null
  if(binding&&(binding.id!==bindingRow.id||binding.version!==bindingRow.version||binding.connectionId!==connectionId||applicationSubjectKey(binding.subject)!==subjectKey||binding.credentialId!==null&&!credentials.some(c=>c.id===binding.credentialId)))throw denied()
  const grantRow=(await db.query('select * from teloa_role_tool_grants where role_id=$1 order by role_version desc limit 1',[role.id])).rows[0],grant=grantRow?readRoleToolGrant(grantRow):null
  const defaultRow=(await db.query('select value from teloa_application_defaults where owner_id=$1 and subject_key=$2 and application=$3 for share',[owner,subjectKey,applicationKey(connection.definition)])).rows[0]
  const defaultConnection=defaultRow?readApplicationDefault(defaultRow.value):null
  if(defaultConnection&&(applicationSubjectKey(defaultConnection.subject)!==subjectKey||defaultConnection.application!==applicationKey(connection.definition))||grant&&(grant.roleId!==role.id||grant.roleVersion>role.version))throw denied()
  const permissions=applicationOperationGrants(grant?.state==='active'?grant.rules:[]).filter(value=>value.connectionId===connectionId)
  const candidates=await applicationGrantCandidates(db,owner,subject(role.id),connectionId)
  const selection=(await applicationSelections(db,owner,[role.id]))[0]!
  const value={selection,role:{id:role.id,name:role.name,version:role.version,state:role.state},connection,credentials,binding,default:defaultConnection,permissions,candidates}
  return {value,grant,digest:digest({...value,grant})}
 }
 async get(owner:string,input:unknown,management:ApplicationManagement){
  const row=applicationFields(input,['roleId','connectionId']),roleId=applicationId(row.roleId),connectionId=applicationId(row.connectionId)
  return this.tx(owner,management,false,async db=>{const role=await this.role(db,owner,roleId,management),snapshot=await this.snapshot(db,owner,role,connectionId);return {...snapshot.value,digest:snapshot.digest}})
 }
 async discoveryGuard(owner:string,input:unknown,management:ApplicationManagement):Promise<(db?:PoolClient)=>Promise<void>>{
  await authorize(management,true)
  const row=applicationFields(input,['roleId','connectionId','expectedDigest']),target={roleId:applicationId(row.roleId),connectionId:applicationId(row.connectionId)},current=await this.get(owner,target,management)
  if(current.digest!==row.expectedDigest)throw changed()
  const identity=(value:Pick<typeof current,'role'|'connection'|'binding'|'credentials'>)=>digest({role:value.role,connection:value.connection,binding:value.binding,credentials:value.credentials})
  const baseline=identity(current)
  return async db=>{
   await authorize(management,true)
   // MCP 目录提交时沿现有事务读取，避免递归排队或另占连接。
   const actual=db?(await this.snapshot(db,owner,await this.role(db,owner,target.roleId,management),target.connectionId)).value:await this.get(owner,target,management)
   if(identity(actual)!==baseline)throw changed();await authorize(management,true)
  }
 }
 async change(owner:string,input:unknown,management:ApplicationManagement){
  const row=applicationFields(input,['requestId','roleId','connectionId','expectedDigest','operation','credentialId','permissions']),requestId=applicationId(row.requestId),roleId=applicationId(row.roleId),connectionId=applicationId(row.connectionId)
  if(!['bind','unbind','permissions','default','select','unselect'].includes(String(row.operation))||typeof row.expectedDigest!=='string'||!/^[a-f0-9]{64}$/.test(row.expectedDigest))throw denied()
  if(row.operation!=='bind'&&row.credentialId!==undefined||row.operation!=='permissions'&&row.permissions!==undefined)throw denied()
  await authorize(management,true)
  const specHash=digest({scope:management.scope,sessionId:management.sessionId,instructionId:management.instructionId,...row})
  return this.tx(owner,management,true,async(db,configurationChange)=>{
   const role=await this.role(db,owner,roleId,management,true),prior=(await db.query('select * from teloa_application_management_changes where owner_id=$1 and request_id=$2',[owner,requestId])).rows[0]
   if(prior){
    if(prior.spec_hash!==specHash||prior.scope!==management.scope||prior.role_id!==roleId||prior.connection_id!==connectionId||prior.operation!==row.operation)throw changed()
    let result:unknown
    if(prior.operation==='permissions'){
     const value=applicationFields(prior.result,['roleId','roleVersion','state','rules','createdAt'])
     const saved=readRoleToolGrant({role_id:value.roleId,role_version:value.roleVersion,base_version:Number(value.roleVersion)-1,state:value.state,rules:value.rules,request_spec:{action:value.state==='active'?'save':'revoke',rules:value.rules},created_at:new Date(String(value.createdAt))})
     if(saved.roleId!==roleId||saved.roleVersion>role.version)throw denied();result=saved
    }else if(prior.operation==='select'||prior.operation==='unselect'){const saved=readApplicationSelection(prior.result);if(saved.roleId!==roleId||saved.connectionIds.includes(connectionId)!==(prior.operation==='select'))throw denied();result=saved
    }else{
     const saved=prior.operation==='default'?readApplicationDefault(prior.result):readApplicationBinding(prior.result)
     if(applicationSubjectKey(saved.subject)!==applicationSubjectKey(subject(roleId))||saved.connectionId!==connectionId||'state'in saved&&saved.state!==(prior.operation==='bind'?'active':'revoked'))throw denied();result=saved
    }
    return {requestId,operation:prior.operation as string,result,replayed:true}
   }
   const current=await this.snapshot(db,owner,role,connectionId);if(current.digest!==row.expectedDigest)throw changed()
   let result:unknown
   if(row.operation==='bind'||row.operation==='unbind'){
    if(row.operation==='unbind'&&!current.value.binding)throw changed()
    const credentialId=row.operation==='unbind'?current.value.binding!.credentialId:row.credentialId===null||row.credentialId===undefined?null:applicationId(row.credentialId)
    result=await this.applications.saveBindingInTransaction(db,owner,{requestId,subject:subject(roleId),connectionId,expectedVersion:current.value.binding?.version??0,credentialId,state:row.operation==='bind'?'active':'revoked'},configurationChange)
   }else if(row.operation==='select'||row.operation==='unselect'){
    const selection=current.value.selection,ids=selection.connectionIds.filter(id=>id!==connectionId);if(row.operation==='select')ids.push(connectionId)
    result=(await this.applications.saveSelectionsInTransaction(db,owner,{requestId,changes:[{roleId,expectedVersion:selection.version,connectionIds:ids}]},configurationChange))[0]!
   }else if(row.operation==='default'){
    result=await this.applications.saveDefaultInTransaction(db,owner,{requestId,subject:subject(roleId),connectionId,expectedVersion:current.value.default?.version??0},configurationChange)
   }else{
    if(!Array.isArray(row.permissions)||row.permissions.length>128)throw denied()
    const permissions:ApplicationOperationGrant[]=row.permissions.map(input=>{
     const selected=applicationFields(input,['operation','parameterLimits','confirmation','httpScope']),offered=current.value.candidates.find(value=>value.operation===selected.operation)
     if(!offered)throw denied()
     if(selected.operation==='@http'&&selected.httpScope===undefined)throw new WorkError('teloa/invalid-input','受限 HTTP 需要明确选择路径、方法及参数范围。')
     return readApplicationOperationGrant({...offered,parameterLimits:selected.parameterLimits??'{}',confirmation:selected.confirmation??'always',...(selected.httpScope===undefined?{}:{httpScope:selected.httpScope})})
    })
    const previous=current.grant?.state==='active'?current.grant.rules:[],others=applicationOperationGrants(previous).filter(value=>value.connectionId!==connectionId),all=[...others,...permissions]
    const rules=[...previous.filter(rule=>rule.name!==applicationCallToolName),...(all.length?[applicationGrantRule(all)]:[])]
    result=await this.grants.changeInTransaction(db,owner,{roleId,expectedRoleVersion:role.version,action:rules.length?'save':'revoke',rules},{allowActiveReduction:true})
   }
   const source={kind:'platform-conversation',ownerId:owner,sessionId:management.sessionId,instructionId:management.instructionId,scope:management.scope}
   await db.query('insert into teloa_application_management_changes values($1,$2,$3,$4,$5,$6,$7,$8,$9,$10)',[owner,requestId,management.scope,roleId,connectionId,row.operation,specHash,JSON.stringify(source),JSON.stringify(result),this.applications.identity.now()])
   return {requestId,operation:row.operation as string,result,replayed:false}
  },['bind','default','select','unselect'].includes(String(row.operation))?requestId:undefined)
 }
}
