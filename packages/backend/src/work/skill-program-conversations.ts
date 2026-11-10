import {isDeepStrictEqual} from 'node:util'
import type {Pool,PoolClient} from 'pg'
import {WorkError,applicationFields,applicationVersion,readSkillProgramExecutionPermit,readSkillProgramView,type SkillProgramExecutionPermit,type readSkillProgramCall} from '@teloa/contract'
import type {ApplicationCaller} from './application-access.ts'
import {readStoredSkillInstallation,readInstalledSkillInstallation} from '../market/skill-installations.ts'
import {readSkillSelection} from '../market/skill-selections.ts'
import {readStoredSkillProgramDefinition,skillProgramRecordHash} from '../market/skill-program-definitions.ts'
import {readStoredSkillProgramPermission,readSkillProgramViewInTransaction,skillProgramPermitFromView} from '../market/skill-program-permissions.ts'

type FixedProgram={permit:SkillProgramExecutionPermit;selectionVersion:number}
const corrupt=()=>new WorkError('teloa/storage-corrupt','本人指令固定的技能程序许可损坏或缺失。')
const denied=()=>new WorkError('teloa/forbidden','此指令未固定当前技能程序许可，请确认程序及所选版本后重新发起工作。')
export async function initializeSkillProgramConversations(pool:Pool):Promise<void>{await pool.query(`
 create table if not exists teloa_skill_program_conversation_permits(
  owner_id text not null,context_id uuid not null,value jsonb not null check(jsonb_typeof(value)='object'),record_hash text not null check(record_hash ~ '^[a-f0-9]{64}$'),
  primary key(owner_id,context_id),foreign key(owner_id,context_id) references teloa_application_conversation_contexts(owner_id,id)
 );
 drop trigger if exists teloa_skill_program_conversation_immutable on teloa_skill_program_conversation_permits;
 create trigger teloa_skill_program_conversation_immutable before update on teloa_skill_program_conversation_permits for each row execute function teloa_skill_program_immutable()
`)}
function value(caller:ApplicationCaller,programs:FixedProgram[]){
 if(caller.roleId!==null||!caller.conversation)throw corrupt()
 return {format:'teloa.skill-program-conversation/v1',sessionId:caller.sessionId,conversation:caller.conversation,programs}
}
/** 单条查询取得一致的选择、安装和许可视图；不锁全库，不读取代码或凭据。空快照也必须保存。 */
export async function prepareSkillProgramConversation(db:PoolClient,owner:string,caller:ApplicationCaller):Promise<void>{
 const rows=(await db.query(`select i.*,s.version as selection_version,d.definition,d.record_hash as definition_hash,
  a.availability,a.version as availability_version,p.value as permission,p.version as permission_version,p.record_hash as permission_hash
  from teloa_skill_selections s join teloa_skill_installations i on i.id=s.installation_id and i.owner_id=s.owner_id and i.native_name=s.native_name
  join teloa_skill_program_definitions d on d.owner_id=i.owner_id and d.installation_id=i.id
  left join teloa_skill_install_availability a on a.owner_id=i.owner_id and a.installation_id=i.id
  left join teloa_skill_program_permissions p on p.owner_id=i.owner_id and p.installation_id=i.id
  where s.owner_id=$1 order by s.native_name`,[owner])).rows
 const programs:FixedProgram[]=[]
 for(const row of rows){
  const installed=readStoredSkillInstallation(row,owner),definition=readStoredSkillProgramDefinition({owner_id:owner,installation_id:installed.id,definition:row.definition,record_hash:row.definition_hash},installed)
  const permission=row.permission===null?null:readStoredSkillProgramPermission({owner_id:owner,installation_id:installed.id,version:row.permission_version,value:row.permission,record_hash:row.permission_hash},owner)
  let view
  try{view=readSkillProgramView({installationId:installed.id,availability:row.availability,availabilityVersion:row.availability_version,definition,permission})}catch{throw corrupt()}
  if(installed.state!=='installed'||!installed.native.modelInvocable||view.availability!=='enabled'||permission?.state!=='granted')continue
  programs.push({permit:skillProgramPermitFromView(view),selectionVersion:applicationVersion(row.selection_version)})
 }
 const saved=value(caller,programs)
 await db.query('insert into teloa_skill_program_conversation_permits(owner_id,context_id,value,record_hash) values($1,$2,$3,$4)',[owner,caller.id,JSON.stringify(saved),skillProgramRecordHash([owner,caller.id,saved])])
}
/** 历史只验不可变记录；撤权不改写历史，也不能把后来授权补到旧指令。 */
export async function readSkillProgramConversation(db:PoolClient,owner:string,caller:ApplicationCaller):Promise<FixedProgram[]>{
 const row=(await db.query('select * from teloa_skill_program_conversation_permits where owner_id=$1 and context_id=$2',[owner,caller.id])).rows[0]
 try{
  if(!row||row.owner_id!==owner||row.context_id!==caller.id)throw Error()
  const data=applicationFields(row.value,['format','sessionId','conversation','programs']);if(!Array.isArray(data.programs))throw Error()
  const programs=data.programs.map(item=>{const fixed=applicationFields(item,['permit','selectionVersion']);return {permit:readSkillProgramExecutionPermit(fixed.permit),selectionVersion:applicationVersion(fixed.selectionVersion)}})
  const saved=value(caller,programs),names=programs.map(item=>item.permit.source.skill)
  if(new Set(names).size!==names.length||!isDeepStrictEqual(saved,row.value)||row.record_hash!==skillProgramRecordHash([owner,caller.id,saved]))throw Error()
  return programs
 }catch{throw corrupt()}
}
export async function authorizeSkillProgramConversation(db:PoolClient,owner:string,caller:ApplicationCaller,call:ReturnType<typeof readSkillProgramCall>){
 const fixed=(await readSkillProgramConversation(db,owner,caller)).find(item=>item.permit.source.skill===call.skill)
 if(!fixed)throw denied()
 const source=fixed.permit.source,selected=await readSkillSelection(db,owner,call.skill)
 if(selected?.installationId!==source.installationId||selected.version!==fixed.selectionVersion)throw denied()
 const installed=await readInstalledSkillInstallation(db,owner,source.installationId),view=await readSkillProgramViewInTransaction(db,owner,source.installationId)
 if(!installed.native.modelInvocable||!isDeepStrictEqual(skillProgramPermitFromView(view),fixed.permit))throw denied()
 const script=view.definition!.manifest.scripts.find(script=>script.id===call.script)
 if(!script)throw denied()
 return {permit:fixed.permit,applications:script.applications}
}
