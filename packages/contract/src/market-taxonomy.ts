import {WorkError} from './work-error.ts'
import {isRecord} from './resources.ts'

/**
 * 兼容旧目录的初始化分类，不是资源导入的封闭词表。
 * 发布者声明保留原始键；是否展示为“其它”由当前工作空间字典决定。
 */

export const marketFunctionKeys=[
 'office-docs',
 'communication',
 'content-design',
 'data-research',
 'dev-tools',
 'cloud-ops',
 'security',
 'business-ops',
 'automation',
 'other',
] as const
export type MarketFunctionKey=string

export const marketIndustryKeys=[
 'general',
 'cyber-security',
 'marketing',
 'media',
 'software',
 'other',
 'cyber-security/soc',
 'cyber-security/detection',
 'cyber-security/appsec',
 'cyber-security/grc',
 'marketing/new-media',
 'marketing/e-commerce',
 'media/video',
 'software/engineering',
 'software/product',
] as const
export type MarketIndustryKey=string

const industryParentMap:Partial<Record<MarketIndustryKey,MarketIndustryKey>>={
 'cyber-security/soc':'cyber-security',
 'cyber-security/detection':'cyber-security',
 'cyber-security/appsec':'cyber-security',
 'cyber-security/grc':'cyber-security',
 'marketing/new-media':'marketing',
 'marketing/e-commerce':'marketing',
 'media/video':'media',
 'software/engineering':'software',
 'software/product':'software',
}

/** 二级键返回它的一级键；一级键返回 undefined。 */
export function marketIndustryParent(key:MarketIndustryKey):MarketIndustryKey|undefined{
 return industryParentMap[key]
}

/** 只对一级行业键返回 true。 */
export function isMarketIndustryRoot(value:unknown):value is MarketIndustryKey{
 if(typeof value!=='string')return false
 return (marketIndustryKeys as readonly string[]).includes(value)&&!value.includes('/')
}

export type MarketTaxonomy={functions:MarketFunctionKey[];industries:MarketIndustryKey[]}

const bad=(message:string)=>new WorkError('teloa/invalid-input',message)

/**
 * 读取并校验 taxonomy 对象。
 * - 只接受 functions、industries 两个键。
 * - 允许旧资源缺少分类，空值在展示时归“其它”。
 * - 未知但格式合法的键原样保留，不自动创建工作空间分类。
 * - 数量、格式、重复键和多余属性仍严格校验。
 */
export function readMarketTaxonomy(value:unknown):MarketTaxonomy{
 if(value===undefined)return {functions:[],industries:[]}
 if(!isRecord(value))throw bad('taxonomy 格式不正确。')
 const keys=Object.keys(value)
 if(keys.some(key=>key!=='functions'&&key!=='industries'))
  throw bad('taxonomy 只能包含 functions 与 industries 两个键。')
 const rawFn=value.functions===undefined?[]:value.functions
 const rawInd=value.industries===undefined?[]:value.industries
 if(!Array.isArray(rawFn)||rawFn.length>2)throw bad('taxonomy.functions 最多包含 2 个用途分类。')
 if(!Array.isArray(rawInd)||rawInd.length>4)throw bad('taxonomy.industries 最多包含 4 个行业分类。')
 const fnKeys=rawFn as unknown[]
 for(const k of fnKeys){
  if(!isMarketCategoryKey(k,'functions'))throw bad('taxonomy.functions 包含格式不正确的分类标识。')
 }
 if(new Set(fnKeys).size!==fnKeys.length)throw bad('taxonomy.functions 不能有重复键。')
 const indKeys=rawInd as unknown[]
 for(const k of indKeys){
  if(!isMarketCategoryKey(k,'industries'))throw bad('taxonomy.industries 包含格式不正确的分类标识。')
 }
 if(new Set(indKeys).size!==indKeys.length)throw bad('taxonomy.industries 不能有重复键。')
 return {functions:[...fnKeys] as MarketFunctionKey[],industries:[...indKeys] as MarketIndustryKey[]}
}

export type MarketTaxonomyDimension='functions'|'industries'
export function isMarketCategoryKey(value:unknown,dimension:MarketTaxonomyDimension):value is string{
 return typeof value==='string'&&value.length<=96&&(dimension==='functions'?/^[a-z][a-z0-9]*(?:-[a-z0-9]+)*$/:/^[a-z][a-z0-9]*(?:-[a-z0-9]+)*(?:\/[a-z][a-z0-9]*(?:-[a-z0-9]+)*)?$/).test(value)
}

/** 目录条目类型第一层（规格 §4）：应用 MARKET_CATEGORIES 与网站 kindLabel 的相对顺序都以此为准。 */
export const marketEntryKinds=['solution','dashboard','role','skill','connector','model'] as const
export type MarketEntryKind=typeof marketEntryKinds[number]
