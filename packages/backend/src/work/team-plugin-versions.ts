import type {PoolClient} from 'pg'
import {WorkError,readMarketPluginRegistrySource,type MarketPluginRegistrySource} from '@teloa/contract'
import {validateManifest,type MarketContentStore} from '../market/content-store.ts'
import {presentTables} from './industry-load-retire.ts'
import {readIndustryPluginFile} from './industry-plugin-source.ts'

type Market=Pick<MarketContentStore,'getInTransaction'>
type PluginVersion={packageName:string;version:string}
type ScopedPluginVersion=PluginVersion&{scope:string}
type PluginUse=ScopedPluginVersion&{loadId:string}
const unavailable=()=>new WorkError('teloa/source-unavailable','团队扩展的固定来源不可核对。')

/** 市场安装和团队布局变更争用同一把锁，包含尚待安装的团队采用。 */
async function lockVersions(db:PoolClient,owner:string){
 await db.query('select pg_advisory_xact_lock(hashtextextended($1,0))',[JSON.stringify(['team-plugin-versions',owner])])
}

async function activeUses(db:PoolClient,owner:string,market:Market,excludedLoads:readonly string[]){
 const tables=await presentTables(db,['teloa_industry_loads','teloa_industry_load_items','teloa_market_contents','teloa_industry_plugin_instances'])
 if(!['teloa_industry_loads','teloa_industry_load_items','teloa_market_contents'].every(table=>tables.has(table)))return []
 const registered=tables.has('teloa_industry_plugin_instances')
 // 使用当前项的实际实例，其次用沿用实例；两者都未登记时，准备入口会使用当前加载的声明。
 const instances=registered?`left join teloa_industry_plugin_instances direct on direct.owner_id=l.owner_id and direct.item_instance_id=i.instance_id
  left join teloa_industry_plugin_instances carried on carried.owner_id=l.owner_id and carried.item_instance_id=i.carried_from`:''
 const item=registered?'coalesce(direct.item_instance_id,carried.item_instance_id,i.instance_id)':'i.instance_id'
 const {rows}=await db.query<{load_id:string;scope:string;content_id:string;content_hash:string;local_id:string;version:string}>(`
  select l.id load_id,l.scope,coalesce(pinned."definitionSource"->>'contentId',s.content_id::text) content_id,
   coalesce(pinned."definitionSource"->>'contentHash',s.content_hash) content_hash,
   coalesce(pinned."definitionSource"->>'resourceId',source.local_id) local_id,source.version
  from teloa_industry_loads l join teloa_industry_load_items i on i.load_id=l.id
  join teloa_market_contents c on c.owner_id=l.owner_id and c.id=l.content_id
  ${instances}
  join teloa_industry_load_items source on source.instance_id=${item} and source.kind='plugin'
  join teloa_industry_loads s on s.id=source.load_id and s.owner_id=l.owner_id and s.scope=l.scope
  left join lateral jsonb_to_recordset(s.source_snapshot->'resources') pinned("localId" text,"definitionSource" jsonb) on pinned."localId"=source.local_id
  where l.owner_id=$1 and l.status='active' and not(l.id=any($2::uuid[])) and i.kind='plugin' and i.status='pending-adapter'
   and c.metadata->>'format'='teloa.business-package/v5'
   ${registered?"and coalesce(direct.state,carried.state,'')<>'detached'":''}
  order by l.id,i.local_id`,[owner,excludedLoads])
 const contents=new Map<string,{content:Awaited<ReturnType<Market['getInTransaction']>>;manifest:ReturnType<typeof validateManifest>}>(),uses:PluginUse[]=[]
 for(const row of rows){
  let source=contents.get(row.content_id)
  if(!source){
   const content=await market.getInTransaction(db,{ownerId:owner,kind:'human'},{contentId:row.content_id},false)
   source={content,manifest:validateManifest(content.metadata)}
   contents.set(row.content_id,source)
  }
  if(source.content.ownerId!==owner||source.content.id!==row.content_id||source.content.kind!=='industry-template'||source.content.hash!==row.content_hash)throw unavailable()
  const {definition}=readIndustryPluginFile(source.content,source.manifest,row.local_id,row.version)
  uses.push({loadId:row.load_id,scope:row.scope,packageName:definition.packageName,version:definition.version})
 }
 return uses
}

function assertCompatible(requested:PluginVersion,uses:readonly ScopedPluginVersion[],installedVersion?:string){
 const conflicts=uses.filter(use=>use.packageName===requested.packageName&&use.version!==requested.version)
 const versions=[...new Set([...conflicts.map(use=>use.version),...(installedVersion&&installedVersion!==requested.version?[installedVersion]:[])])].sort()
 if(!versions.length)return
 const scopes=[...new Set(conflicts.map(use=>use.scope))].sort()
 throw new WorkError('teloa/conflict',`当前宿主只能装配一个 ${requested.packageName} 版本。所选版本 ${requested.version} 与已采用或登记的 ${versions.join('、')} 冲突。`,{
  reason:'plugin-version-conflict',packageName:requested.packageName,requestedVersion:requested.version,versions,scopes,
 })
}

async function assertPluginTargets(db:PoolClient,owner:string,targets:readonly PluginVersion[],uses:readonly ScopedPluginVersion[]){
 if(!targets.length)return
 const installed=new Map<string,string>()
 if((await presentTables(db,['teloa_plugin_installations'])).size){
  const {rows}=await db.query('select package_name,preview from teloa_plugin_installations where owner_id=$1 and package_name=any($2::text[])',[owner,[...new Set(targets.map(use=>use.packageName))]])
  for(const row of rows){
   const source=readMarketPluginRegistrySource(row.preview?.source)
   if(source.packageName!==row.package_name)throw unavailable()
   installed.set(source.packageName,source.version)
  }
 }
 for(const target of targets)assertCompatible(target,uses,installed.get(target.packageName))
}

/** 预览核对替换整批采用后的版本，写事务再与实际布局复核。 */
export async function assertTeamPluginAdoptionVersions(db:PoolClient,owner:string,market:Market,scope:string,
 targets:readonly PluginVersion[],replacedLoads:readonly string[],lock:boolean){
 if(!targets.length)return
 if(lock)await lockVersions(db,owner)
 const uses=await activeUses(db,owner,market,replacedLoads)
 await assertPluginTargets(db,owner,targets,[...uses,...targets.map(target=>({...target,scope}))])
}

/** 用写事务里的新布局检查冲突，拒绝时团队修订和原请求一起回滚。 */
export async function assertTeamPluginVersions(db:PoolClient,owner:string,market:Market,addedLoads:readonly string[],replacedLoads:readonly string[]=[]){
 if(!addedLoads.length)return
 await lockVersions(db,owner)
 const uses=await activeUses(db,owner,market,replacedLoads),added=new Set(addedLoads)
 await assertPluginTargets(db,owner,uses.filter(use=>added.has(use.loadId)),uses)
}

/** 独立安装也须遵守当前团队选择，避免先落盘的版本使其他团队突然无法准备。 */
export async function assertTeamPluginInstallVersion(db:PoolClient,owner:string,market:Market,source:MarketPluginRegistrySource){
 await lockVersions(db,owner)
 assertCompatible(source,await activeUses(db,owner,market,[]))
}
