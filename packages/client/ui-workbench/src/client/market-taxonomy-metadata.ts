import {marketIndustryKeys,type MarketFunctionKey,type MarketIndustryKey} from '@teloa/contract'
import type {MarketItem} from './market-preview.ts'
import {isIndustryManifest} from './industry-manifest.ts'
import {builtinItemFunctions,builtinPackageFunctions} from './builtin-market-taxonomy.ts'

export type TaxonomyTags={industries:readonly string[];functions:readonly string[]}
/** 历史范围别名只用于分类，不改变资源或业务身份；未认识的原始键保留。 */
const legacyIndustry:Record<string,MarketIndustryKey>={security:'cyber-security',soc:'cyber-security/soc',appsec:'cyber-security/appsec',grc:'cyber-security/grc',detection:'cyber-security/detection',cloudsec:'cyber-security',datasec:'cyber-security'}
export function industryKeyOf(value:string):string{
 if((marketIndustryKeys as readonly string[]).includes(value))return value
 return Object.hasOwn(legacyIndustry,value.toLowerCase())?legacyIndustry[value.toLowerCase()]!:value
}
/** 只取真实声明或原有内置资源元数据，不根据引用方推断用途。 */
export function marketItemFunctions(item:Pick<MarketItem,'id'|'source'|'manifest'|'functions'|'taxonomy'>):MarketFunctionKey[]{
 if(item.taxonomy)return [...item.taxonomy.functions]
 if(isIndustryManifest(item.manifest)&&item.manifest.taxonomy)return [...item.manifest.taxonomy.functions]
 if(item.functions?.length)return [...item.functions]
 if(item.source.kind==='builtin'&&builtinItemFunctions[item.id])return [...builtinItemFunctions[item.id]!]
 const packageId=isIndustryManifest(item.manifest)?item.manifest.id:undefined
 return packageId&&builtinPackageFunctions[packageId]?[...builtinPackageFunctions[packageId]!.functions]:[]
}
export function marketItemTaxonomy(item:Pick<MarketItem,'id'|'source'|'scope'|'manifest'|'functions'|'taxonomy'>):TaxonomyTags{
 if(item.taxonomy)return item.taxonomy
 if(isIndustryManifest(item.manifest)&&item.manifest.taxonomy)return item.manifest.taxonomy
 const domain=isIndustryManifest(item.manifest)?item.manifest.domain:item.scope
 return {industries:[domain?industryKeyOf(domain):'general'],functions:marketItemFunctions(item)}
}
