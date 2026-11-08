import type {PoolClient} from 'pg'
import {WorkError,readIndustrySkillUpgradeSnapshot,skillAdoptionKey,type SkillAdoptionReceipt,type SkillAdoptionChoice} from '@teloa/contract'
import {industrySkillUpgradeSnapshotDigest} from '../work/industry-skill-upgrade.ts'

type Restoration=SkillAdoptionChoice&{revision:string;installationId:string;scope:string}
const corrupt=()=>new WorkError('teloa/storage-corrupt','技能采用的升级历史不完整，不能恢复。')
const changed=()=>new WorkError('teloa/version-conflict','原批次之后的团队采用已被修改、移除或卸载，不能覆盖后续修改。')

/**
 * 恢复原批次先定位它现在的使用方。只跨越保存完整采用快照的 keep 边；
 * 采用修订、安装或所属业务有任一变化即停止，不能按名称或包内编号认领新采用。
 * 写事务随后锁定解析出的活跃加载；解析期间若再次升级，锁定检查拒绝旧预览。
 */
export async function resolveSkillAdoptionRestoration(db:PoolClient,owner:string,receipt:SkillAdoptionReceipt):Promise<Restoration[]>{
 const targets:Restoration[]=receipt.preview.changes.map(change=>{
  const result=receipt.results.find(row=>skillAdoptionKey(row)===skillAdoptionKey(change))
  if(!result)throw corrupt()
  return {loadId:change.loadId,itemInstanceId:change.itemInstanceId,targetInstallationId:change.current.installationId,revision:result.revision,installationId:change.target.installationId,scope:change.scope}
 })
 let pending=targets.slice()
 const visited=new Set<string>()
 for(let depth=0;pending.length&&depth<128;depth++){
  const loadIds=[...new Set(pending.map(item=>item.loadId))]
  const loads=(await db.query('select id,status,scope,template_id,space_id from teloa_industry_loads where owner_id=$1 and id=any($2::uuid[])',[owner,loadIds])).rows
  if(loads.length!==loadIds.length)throw corrupt()
  const loadById=new Map(loads.map(load=>[load.id,load]))
  const superseded=loads.filter(load=>load.status==='superseded').map(load=>load.id)
  const successors=superseded.length?(await db.query(`select l.id,l.supersedes,l.content_id,l.scope,l.template_id,l.space_id,
    p.load_id,p.skill_adoptions,p.skill_adoptions_digest,
    coalesce((select jsonb_agg(jsonb_build_object('localId',i.local_id,'instanceId',i.instance_id,'kind',i.kind)) from teloa_industry_load_items i where i.load_id=l.id),'[]'::jsonb) items
    from teloa_industry_loads l left join teloa_industry_upgrade_plans p on p.owner_id=l.owner_id and p.successor_load_id=l.id
    where l.owner_id=$1 and l.supersedes=any($2::uuid[])`,[owner,superseded])).rows:[]
  const successorByLoad=new Map<string,(typeof successors)[number]>()
  for(const successor of successors){if(successorByLoad.has(successor.supersedes))throw corrupt();successorByLoad.set(successor.supersedes,successor)}
  // 同一加载的多个资源共用一次快照校验，批量恢复不按资源重复解析整个包。
  // 团队恢复可以移出活跃加载而不建立 supersedes 继任链。此时旧批次已过期，
  // 不能误报升级历史损坏，更不能沿恢复映射认领新的采用。
  const withoutSuccessor=superseded.filter(id=>!successorByLoad.has(id))
  if(withoutSuccessor.length&&(await db.query("select to_regclass('teloa_team_configuration_restores') as present")).rows[0]?.present!=null){
   const replaced=await db.query(`select 1 from teloa_team_configuration_restores where owner_id=$1 and receipt->'packageLayout'->'plan'->'removedLoadIds' ?| $2::text[] limit 1`,[owner,withoutSuccessor])
   if(replaced.rowCount)throw changed()
  }
  const transitions=new Map(superseded.map(id=>{
   const load=loadById.get(id)!,successor=successorByLoad.get(id)
   if(!successor||successor.load_id!==load.id||successor.scope!==load.scope||successor.template_id!==load.template_id||successor.space_id!==load.space_id)throw corrupt()
   if(successor.skill_adoptions===null)throw changed()
   let snapshot:ReturnType<typeof readIndustrySkillUpgradeSnapshot>
   try{snapshot=readIndustrySkillUpgradeSnapshot(successor.skill_adoptions,{previousLoadId:load.id,contentId:successor.content_id,items:successor.items})}catch{throw corrupt()}
   if(successor.skill_adoptions_digest!==industrySkillUpgradeSnapshotDigest(owner,load.id,successor.id,snapshot))throw corrupt()
   return [id,{loadId:successor.id,previous:new Map(snapshot.preview.items.map(item=>[item.itemInstanceId,item])),carried:new Map(snapshot.carried.map(item=>[item.localId,item]))}] as const
  }))
  const next:Restoration[]=[]
  for(const item of pending){
   const currentKey=skillAdoptionKey(item)
   if(visited.has(currentKey))throw corrupt();visited.add(currentKey)
   const load=loadById.get(item.loadId)!
   if(load.scope!==item.scope)throw corrupt()
   if(load.status==='active')continue
   if(load.status!=='superseded')throw changed()
   const transition=transitions.get(load.id)!,previous=transition.previous.get(item.itemInstanceId)
   if(!previous||previous.action!=='keep'||previous.revision!==item.revision||previous.installationId!==item.installationId)throw changed()
   const carried=transition.carried.get(previous.localId)
   if(!carried)throw corrupt()
   item.loadId=transition.loadId;item.itemInstanceId=carried.itemInstanceId;item.revision=carried.revision
   next.push(item)
  }
  pending=next
 }
 if(pending.length)throw new WorkError('teloa/conflict','技能采用的升级链超过本次恢复上限，请先核对较近的历史版本。')
 if(new Set(targets.map(skillAdoptionKey)).size!==targets.length)throw corrupt()
 return targets
}
