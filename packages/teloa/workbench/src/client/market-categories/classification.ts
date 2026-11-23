import {
  defaultMarketCategoryConfiguration,
  type MarketCategoryConfiguration,
  type MarketCategoryDefinition,
  type MarketTaxonomy,
  type MarketTaxonomyDimension,
} from '@teloa/protocol'
import { translateMessage, type MessageKey } from '../i18n/messages.ts'
import { MARKET_TAXONOMY_MESSAGE_ROWS } from '../i18n/locales/market-taxonomy.ts'

const defaults = defaultMarketCategoryConfiguration()
const translations = new Map(MARKET_TAXONOMY_MESSAGE_ROWS.map(([key, ...names]) => [key, names]))
function seedMessage(dimension: MarketTaxonomyDimension, row: MarketCategoryDefinition) {
  const seed = defaults[dimension].find((item) => item.key === row.key)
  if (
    !seed ||
    seed.label !== row.label ||
    Object.keys(row.labels).length !== 1 ||
    seed.labels.en !== row.labels.en
  )
    return
  return ('market.taxonomy.' +
    (dimension === 'functions' ? 'function.' : 'industry.') +
    row.key.replace('/', '.')) as MessageKey
}
export function categoryLabel(
  dimension: MarketTaxonomyDimension,
  row: MarketCategoryDefinition,
  locale: string,
) {
  const key = seedMessage(dimension, row)
  return key
    ? translateMessage(locale, key)
    : (row.labels[locale] ?? row.labels[locale.split('-')[0]!] ?? row.label)
}
export interface CategoryFilter {
  industry: string | null
  fn: string | null
}
export interface ClassifiedRow {
  functions: string[]
  industries: string[]
  terms: string
}
export function createClassification(config: MarketCategoryConfiguration) {
  const dictionary = (dimension: MarketTaxonomyDimension) =>
    new Map(
      config[dimension]
        .filter((r) => r.enabled)
        .map((r) => {
          const key = seedMessage(dimension, r)
          return [
            r.key,
            [r.label, ...Object.values(r.labels), ...(key ? (translations.get(key) ?? []) : [])],
          ]
        }),
    )
  const functions = dictionary('functions'),
    industries = dictionary('industries')
  const project = (key: string, words: Map<string, string[]>) => (words.has(key) ? key : 'other')
  return {
    filter: ({ industry, fn }: CategoryFilter): CategoryFilter => ({
      industry: industry && project(industry, industries),
      fn: fn && project(fn, functions),
    }),
    classify: (raw?: MarketTaxonomy): ClassifiedRow => {
      const purposes = [
        ...new Set(
          (raw?.functions.length ? raw.functions : ['other']).map((key) => project(key, functions)),
        ),
      ]
      const sectors = new Set<string>()
      for (const key of raw?.industries.length ? raw.industries : ['other']) {
        const sector = project(key, industries)
        sectors.add(sector)
        const parent = sector.split('/')[0]!
        if (industries.has(parent)) sectors.add(parent)
      }
      const terms = [
        ...purposes.flatMap((k) => functions.get(k) ?? []),
        ...[...sectors].flatMap((k) => industries.get(k) ?? []),
      ]
      return {
        functions: purposes,
        industries: [...sectors],
        terms: terms.join(' ').toLocaleLowerCase(),
      }
    },
  }
}
export function matchesCategory(row: ClassifiedRow, filter: CategoryFilter) {
  return (
    (!filter.fn || row.functions.includes(filter.fn)) &&
    (!filter.industry || row.industries.includes(filter.industry))
  )
}
