/**
 * 市场分类词表两排筛选纯函数：不依赖 React / CSS，可在 node --test 中直接 import。
 * 界面文案统一经 translateMessage 取当前语言（11 列），不在这里分语言。
 */
import {
  marketIndustryKeys,
  marketFunctionKeys,
  marketIndustryParent,
  isMarketIndustryRoot,
  defaultMarketCategoryConfiguration,projectMarketTaxonomy,projectMarketCategoryKeys,marketCategoryLabel,type MarketCategoryConfiguration,
  type MarketFunctionKey,
  type MarketIndustryKey,
} from '@teloa/contract'
import type {MarketCatalogItem} from './market-catalog-api.ts'
import type {MarketItem} from './market-preview.ts'
import type {MarketResourceEntry} from './market-resource-index.ts'
import {isIndustryManifest} from './industry-manifest.ts'
import {builtinItemFunctions,builtinPackageFunctions} from './builtin-market-taxonomy.ts'
import {MARKET_TAXONOMY_MESSAGE_ROWS} from './i18n/locales/market-taxonomy.ts'
import {translateMessage,type MessageKey} from './i18n/messages.ts'

/** 旧未分类入口归入同一“其它”集合；原始声明保持不变。 */
export const UNCLASSIFIED='other' as const
const defaults=defaultMarketCategoryConfiguration()
export type FunctionFilter=MarketFunctionKey|typeof UNCLASSIFIED
export type TaxonomyFilter={industry:MarketIndustryKey|null;fn:FunctionFilter|null}

export type TaxonomyAxis='function'|'industry'

/**
 * 词表键对应的界面词条键；必须带维度：`security`、`other` 同时是功能键和行业键，文案不同（安全 / 网络安全）。
 * 二级行业键里的 / 写成 .（如 security/soc → market.taxonomy.industry.security.soc）。
 */
export function taxonomyMessageKey(axis:TaxonomyAxis,key:string):MessageKey|undefined{
 if(axis==='function')return (marketFunctionKeys as readonly string[]).includes(key)?`market.taxonomy.function.${key}` as MessageKey:undefined
 return (marketIndustryKeys as readonly string[]).includes(key)?`market.taxonomy.industry.${key.replace('/','.')}` as MessageKey:undefined
}

const searchTerms=new Map(MARKET_TAXONOMY_MESSAGE_ROWS.map(([messageKey,...labels])=>[messageKey as string,[...new Set(labels)]]))

/** 词表键在全部界面语言下的文案，用于搜索：任何语言输入分类名都能命中。 */
export function taxonomySearchTerms(axis:TaxonomyAxis,key:string,configuration:MarketCategoryConfiguration=defaults):string[]{
 const messageKey=taxonomyMessageKey(axis,key)
 const category=configuration[axis==='function'?'functions':'industries'].find(item=>item.enabled&&item.key===key)
 const seed=defaults[axis==='function'?'functions':'industries'].find(item=>item.key===key)
 const original=category&&seed&&seed.label===category.label&&JSON.stringify(seed.labels)===JSON.stringify(category.labels)
 const own=[...(original&&messageKey?searchTerms.get(messageKey)??[]:[]),...(category?[category.label,...Object.values(category.labels)]:[])]
 // 二级行业同时收录上一级名称：挂在 cyber-security/soc 的条目，搜「网络安全」也能命中
 const parent=axis==='industry'&&key.includes('/')?key.split('/')[0]:undefined
 return parent?[...own,...taxonomySearchTerms('industry',parent,configuration)]:own
}

/** 词表键在指定界面语言下的显示文案；不在词表则返回 undefined。 */
export function getTaxonomyLabel(axis:TaxonomyAxis,key:string,locale:string,configuration:MarketCategoryConfiguration=defaults):string|undefined{
 const dimension=axis==='function'?'functions':'industries',category=configuration[dimension].find(item=>item.key===key)
 if(!category)return undefined
 const seed=defaults[dimension].find(item=>item.key===key)
 if(!seed||seed.label!==category.label||JSON.stringify(seed.labels)!==JSON.stringify(category.labels))return marketCategoryLabel(category,locale)
 const messageKey=taxonomyMessageKey(axis,key)
 return messageKey?translateMessage(locale,messageKey):marketCategoryLabel(category,locale)
}

// ── 行业匹配逻辑 ───────────────────────────────────────────────────────────────

function matchesIndustry(industries:readonly string[],key:MarketIndustryKey):boolean{
 if(!key.includes('/')){
  // 根键：匹配本键 + 该根键的所有二级键
  return industries.some(ind=>ind===key||ind.split('/')[0]===key)
 }
 // 二级键：精确匹配
 return industries.includes(key)
}

// ── 主筛选函数 ────────────────────────────────────────────────────────────────

/**
 * 按行业 + 功能筛选市场目录条目。
 * - industry/fn 为 null 表示不限该维度。
 * - industry 为根键时包含其所有二级键的条目。
 * - industry 为二级键时仅精确匹配。
 * - industry='other' 时匹配含 'other' 或未知行业键的条目。
 */
export function filterByTaxonomy(
 entries:readonly MarketCatalogItem[],
 filter:TaxonomyFilter,
 configuration:MarketCategoryConfiguration=defaults,
):MarketCatalogItem[]{
 return filterTaxonomyRows(entries,item=>item.entry.taxonomy,filter,configuration)
}

/** 任何带行业 / 功能标签的行都能套同一套筛选：官方条目、本机条目、本机资源行共用一个判据。 */
export type TaxonomyTags={industries:readonly string[];functions:readonly string[]}
export function projectTaxonomyFilter(filter:TaxonomyFilter,configuration:MarketCategoryConfiguration):TaxonomyFilter{
 return {industry:filter.industry===null?null:projectMarketCategoryKeys([filter.industry],configuration.industries)[0]!,fn:filter.fn===null?null:projectMarketCategoryKeys([filter.fn==='unclassified'?'other':filter.fn],configuration.functions)[0]!}
}
export function matchesTaxonomy(tags:TaxonomyTags,filter:TaxonomyFilter,configuration:MarketCategoryConfiguration=defaults):boolean{
 const projected=projectMarketTaxonomy(tags,configuration)
 const selected=projectTaxonomyFilter(filter,configuration)
 if(selected.industry!==null&&!matchesIndustry(projected.industries,selected.industry))return false
 if(selected.fn!==null&&!projected.functions.includes(selected.fn))return false
 return true
}
export function filterTaxonomyRows<T>(rows:readonly T[],tags:(row:T)=>TaxonomyTags,filter:TaxonomyFilter,configuration:MarketCategoryConfiguration=defaults):T[]{
 return rows.filter(row=>matchesTaxonomy(tags(row),filter,configuration))
}

// ── 本机条目的行业 / 功能 ─────────────────────────────────────────────────────

/** 旧版方案清单与本机条目的业务范围写法（security、SOC、AppSec…）映射到行业词表键；其余不在词表的值原样保留，筛选时按「其他」处理。 */
const legacyIndustry:Record<string,MarketIndustryKey>={
 security:'cyber-security',soc:'cyber-security/soc',appsec:'cyber-security/appsec',grc:'cyber-security/grc',detection:'cyber-security/detection',cloudsec:'cyber-security',datasec:'cyber-security',
}
export function industryKeyOf(value:string):string{
 if((marketIndustryKeys as readonly string[]).includes(value))return value
 return Object.hasOwn(legacyIndustry,value.toLowerCase())?legacyIndustry[value.toLowerCase()]!:value
}
const unique=<T>(values:readonly T[]):T[]=>[...new Set(values)]
/**
 * 条目自身的功能分类，只取真实数据：本人创建时选的分类；Teloa 内置示例与内置行业模板查 `builtin-market-taxonomy.ts`。
 * 都没有就是空数组（界面上归「其它」），不按行业或引用方推断。
 */
export function marketItemFunctions(item:Pick<MarketItem,'id'|'source'|'manifest'|'functions'|'taxonomy'>):MarketFunctionKey[]{
 if(item.taxonomy)return [...item.taxonomy.functions]
 if(isIndustryManifest(item.manifest)&&item.manifest.taxonomy)return [...item.manifest.taxonomy.functions]
 if(item.functions?.length)return [...item.functions]
 if(item.source.kind==='builtin'&&builtinItemFunctions[item.id])return [...builtinItemFunctions[item.id]!]
 const packageId=isIndustryManifest(item.manifest)?item.manifest.id:undefined
 return packageId&&builtinPackageFunctions[packageId]?[...builtinPackageFunctions[packageId]!.functions]:[]
}
/** 本机条目：行业取方案清单的 domain，没有清单时取业务范围（空则「通用」）；功能见 marketItemFunctions。 */
export function marketItemTaxonomy(item:Pick<MarketItem,'id'|'source'|'scope'|'manifest'|'functions'|'taxonomy'>):TaxonomyTags{
 if(item.taxonomy)return item.taxonomy
 if(isIndustryManifest(item.manifest)&&item.manifest.taxonomy)return item.manifest.taxonomy
 const domain=isIndustryManifest(item.manifest)?item.manifest.domain:item.scope
 return {industries:[domain?industryKeyOf(domain):'general'],functions:marketItemFunctions(item)}
}
/**
 * 本机资源行。行业：被方案引用时只用引用方的行业，不再并上条目默认的「通用」；没有引用方时用条目自身的，再没有才落到「通用」。
 * 功能：条目自身的分类，加上它在 Teloa 内置包里登记的分类（按包编号 + 包内资源编号查）；不按引用方的功能推断。
 */
export function resourceEntryTaxonomy(entry:Pick<MarketResourceEntry,'uses'>,item?:Pick<MarketItem,'id'|'source'|'scope'|'manifest'|'functions'|'taxonomy'>,lookup?:(itemId:string)=>Pick<MarketItem,'manifest'>|undefined):TaxonomyTags{
 const declarations=entry.uses.flatMap(use=>{const manifest=lookup?.(use.templateId)?.manifest;const resource=isIndustryManifest(manifest)?manifest.resources.find(row=>row.id===use.resourceId):undefined;return resource?.taxonomy?[resource.taxonomy]:[]})
 if(declarations.length)return {industries:unique(declarations.flatMap(row=>row.industries)),functions:unique(declarations.flatMap(row=>row.functions))}
 const referenced=unique(entry.uses.map(use=>industryKeyOf(use.industry)))
 const industries=referenced.length?referenced:item?marketItemTaxonomy(item).industries:['general']
 const registered=entry.uses.flatMap(use=>{const manifest=lookup?.(use.templateId)?.manifest;return isIndustryManifest(manifest)?builtinPackageFunctions[manifest.id]?.resources[use.resourceId]??[]:[]})
 return {industries,functions:unique([...(item?marketItemFunctions(item):[]),...registered])}
}

// ── 根键的二级子列表 ──────────────────────────────────────────────────────────

/** 返回指定根行业键下的所有二级键（词表顺序）。 */
export function getIndustrySubKeys(root:MarketIndustryKey,configuration:MarketCategoryConfiguration=defaults):MarketIndustryKey[]{
 return configuration.industries.filter(item=>item.enabled&&item.key.startsWith(root+'/')).map(item=>item.key)
}

// 导出词表键列表供 UI 使用
export {marketIndustryKeys,marketFunctionKeys,isMarketIndustryRoot,marketIndustryParent}
export type {MarketFunctionKey,MarketIndustryKey}
