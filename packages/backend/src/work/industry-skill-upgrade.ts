import {createHash,randomUUID} from 'node:crypto'
import type {PoolClient} from 'pg'
import {WorkError,readIndustrySkillUpgradePreview,readIndustrySkillUpgradeSnapshot,industryUpdateCanonical,type IndustrySkillUpgradePreview,type IndustrySkillUpgradeSnapshot,type IndustryUpdateChoices} from '@teloa/contract'
import {readIndustrySkillUsageInstallation,readStoredSkillInstallation} from '../market/skill-installations.ts'
import {readStoredSkillAvailability} from '../market/skill-availability.ts'
import type {IndustryLoadRecord} from './industry-loads.ts'
import {previewIndustryRoleSkillUpgrade,type IndustrySkillUpgradeTarget} from './industry-role-skill-upgrade.ts'

const sha=(value:unknown)=>createHash('sha256').update(industryUpdateCanonical(value)).digest('hex')
const corrupt=()=>new WorkError('teloa/storage-corrupt','包升级的技能采用记录不一致。')
export async function previewIndustrySkillUpgrade(db:PoolClient,owner:string,current:IndustryLoadRecord,candidate:{id:string;hash:string},choices:IndustryUpdateChoices,lock=false,target?:IndustrySkillUpgradeTarget):Promise<IndustrySkillUpgradePreview>{
 const present=(await db.query("select to_regclass('teloa_skill_install_usages') as usages")).rows[0]?.usages
 const rows=present?(await db.query(`select u.*,to_jsonb(s) installation,to_jsonb(a) availability from teloa_skill_install_usages u
  join teloa_skill_installations s on s.owner_id=u.owner_id and s.id=u.installation_id
  join teloa_skill_install_availability a on a.owner_id=u.owner_id and a.installation_id=s.id
  where u.owner_id=$1 and u.load_id=$2 order by u.item_instance_id ${lock?'for share of u,s,a':''}`,[owner,current.id])).rows:[]
 if(present&&(await db.query('select count(*)::int n from teloa_skill_install_usages where owner_id=$1 and load_id=$2',[owner,current.id])).rows[0].n!==rows.length)throw corrupt()
 const items=rows.map(row=>{
  const item=current.items.find(i=>i.instanceId===row.item_instance_id&&i.kind==='skill'&&i.status!=='skipped');if(!item)throw corrupt()
  const installationId=readIndustrySkillUsageInstallation(row,owner,current.id,item.instanceId)
  const saved=readStoredSkillInstallation({...row.installation,created_at:new Date(row.installation.created_at),updated_at:new Date(row.installation.updated_at)},owner)
  const availability=readStoredSkillAvailability({...row.availability,updated_at:new Date(row.availability.updated_at)},owner)
  if(saved.id!==installationId)throw corrupt()
  if(saved.state!=='installed')throw new WorkError('teloa/conflict','当前包的技能尚未准备完成，请先完成准备后再升级。')
  const choice=choices.resources[item.localId]??'keep'
  return {localId:item.localId,itemInstanceId:item.instanceId,title:item.title,packageVersion:item.version,installationId,installationVersion:saved.version,resourceVersion:saved.source.resourceVersion,bundleHash:saved.bundleHash,nativeName:saved.native.name,revision:row.adoption_revision,availability:availability.availability,availabilityVersion:availability.version,action:choice==='detach'?'skip' as const:choice}
 }).sort((a,b)=>a.localId.localeCompare(b.localId))
 const changes=target?await previewIndustryRoleSkillUpgrade(db,owner,current,items,choices,target,lock):[],roleChanges=changes.length?{roleChanges:changes}:{}
 try{return readIndustrySkillUpgradePreview({loadId:current.id,candidateContentId:candidate.id,items,...roleChanges,digest:sha({owner,loadId:current.id,mappingHash:current.mappingHash,candidate,choices,items,...roleChanges})})}catch{throw corrupt()}
}
/** 新旧采用关系和固定升级记录在一个事务内提交；停用状态保留，绝不重新启用安装。 */
export async function carryIndustrySkillUpgrade(db:PoolClient,owner:string,nextLoadId:string,preview:IndustrySkillUpgradePreview):Promise<IndustrySkillUpgradeSnapshot>{
 const carried:IndustrySkillUpgradeSnapshot['carried']=[]
 for(const item of preview.items.filter(item=>item.action==='keep')){
  const target=(await db.query("select instance_id from teloa_industry_load_items where load_id=$1 and local_id=$2 and kind='skill' and status='pending-adapter'",[nextLoadId,item.localId])).rows[0]
  if(!target)throw new WorkError('teloa/conflict','保留的技能未包含在候选包中。')
  const revision=randomUUID()
  await db.query('insert into teloa_skill_install_usages(owner_id,load_id,item_instance_id,installation_id,usage_hash,adoption_revision) values($1,$2,$3,$4,$5,$6)',[owner,nextLoadId,target.instance_id,item.installationId,sha([owner,nextLoadId,target.instance_id,item.installationId]),revision])
  carried.push({localId:item.localId,itemInstanceId:target.instance_id,revision})
 }
 const snapshot=readIndustrySkillUpgradeSnapshot({preview,carried})
 // 旧采用已冻结到升级历史，不再作为活跃使用方出现在独立切换/停用影响清单中。
 if(preview.items.length)await db.query('delete from teloa_skill_install_usages where owner_id=$1 and load_id=$2',[owner,preview.loadId])
 return snapshot
}
export const industrySkillUpgradeSnapshotDigest=(owner:string,loadId:string,successorId:string,snapshot:IndustrySkillUpgradeSnapshot)=>sha({owner,loadId,successorId,snapshot})
