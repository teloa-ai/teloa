import { z } from 'zod'

const axis = z.enum(['functions', 'industries'])
export type MarketTaxonomyDimension = z.infer<typeof axis>
const segment = '[a-z][a-z0-9]*(?:-[a-z0-9]+)*'
const functionKey = z
  .string()
  .max(96)
  .regex(new RegExp('^' + segment + '$'))
const industryKey = z
  .string()
  .max(96)
  .regex(new RegExp('^' + segment + '(?:/' + segment + ')?$'))
const unique = (keys: readonly string[]) => new Set(keys).size === keys.length
export const marketTaxonomy = z.strictObject({
  functions: z.array(functionKey).max(2).refine(unique).default([]),
  industries: z.array(industryKey).max(4).refine(unique).default([]),
})
export type MarketTaxonomy = z.infer<typeof marketTaxonomy>

const name = z
  .string()
  .trim()
  .min(1)
  .max(120)
  .refine((v) => Array.from(v).every((ch) => ch >= ' ' && ch.charCodeAt(0) !== 127))
const category = z
  .strictObject({
    key: industryKey.refine((v) => v !== 'all' && v !== 'unclassified'),
    label: name,
    labels: z
      .record(z.string().regex(/^[a-z]{2,3}(?:-[A-Za-z0-9]{2,8}){0,2}$/), name)
      .refine((v) => Object.keys(v).length <= 32),
    description: z.string().max(1000),
    order: z.int().min(0).max(100000),
    enabled: z.boolean(),
  })
  .refine((v) => v.key !== 'other' || v.enabled)
export type MarketCategoryDefinition = z.infer<typeof category>
const list = z
  .array(category)
  .max(256)
  .refine((rows) => unique(rows.map((v) => v.key)) && rows.some((v) => v.key === 'other'))
  .transform((rows) =>
    rows.sort((a, b) => a.order - b.order || (a.key < b.key ? -1 : a.key > b.key ? 1 : 0)),
  )
export const marketCategoryConfiguration = z.strictObject({
  revision: z.int().nonnegative(),
  functions: list.refine((rows) => rows.every((v) => !v.key.includes('/'))),
  industries: list,
})
export type MarketCategoryConfiguration = z.infer<typeof marketCategoryConfiguration>
const change = z.discriminatedUnion('kind', [
  z.strictObject({ dimension: axis, kind: z.literal('save'), category }),
  z.strictObject({
    dimension: axis,
    kind: z.literal('remove'),
    key: industryKey.refine((v) => !['other', 'all', 'unclassified'].includes(v)),
  }),
])
export type MarketCategoryChange = z.infer<typeof change>
const changedKey = (c: MarketCategoryChange) => (c.kind === 'save' ? c.category.key : c.key)
export const marketCategoryMutation = z.strictObject({
  requestId: z.uuid(),
  expectedRevision: z.int().nonnegative(),
  changes: z
    .array(change)
    .min(1)
    .max(256)
    .refine(
      (changes) =>
        changes.every((c) => c.dimension === 'industries' || !changedKey(c).includes('/')) &&
        unique(changes.map((c) => c.dimension + ':' + changedKey(c))),
    ),
})
export type MarketCategoryMutation = z.infer<typeof marketCategoryMutation>

/** Display defaults from the original directory. Publisher keys have their own open vocabulary. */
const purposes = [
  ['office-docs', '办公文档', 'Office documents'],
  ['communication', '沟通与协作', 'Communication'],
  ['content-design', '内容与设计', 'Content and design'],
  ['data-research', '数据与研究', 'Data and research'],
  ['dev-tools', '开发工具', 'Developer tools'],
  ['cloud-ops', '云与运维', 'Cloud operations'],
  ['security', '安全', 'Security'],
  ['business-ops', '业务运营', 'Business operations'],
  ['automation', '自动化', 'Automation'],
  ['other', '其它', 'Other'],
] as const
const industries = [
  ['general', '通用', 'General'],
  ['cyber-security', '网络安全', 'Cybersecurity'],
  ['marketing', '营销', 'Marketing'],
  ['media', '媒体', 'Media'],
  ['software', '软件', 'Software'],
  ['other', '其它', 'Other'],
  ['cyber-security/soc', '安全运营', 'Security operations'],
  ['cyber-security/detection', '检测工程', 'Detection engineering'],
  ['cyber-security/appsec', '应用安全', 'Application security'],
  ['cyber-security/grc', '治理与合规', 'Governance and compliance'],
  ['marketing/new-media', '新媒体', 'New media'],
  ['marketing/e-commerce', '电商', 'E-commerce'],
  ['media/video', '视频', 'Video'],
  ['software/engineering', '软件工程', 'Software engineering'],
  ['software/product', '产品', 'Product'],
] as const
export function defaultMarketCategoryConfiguration(): MarketCategoryConfiguration {
  const seed = (rows: readonly (readonly [string, string, string])[]) =>
    rows.map(([key, label, en], order) => ({
      key,
      label,
      labels: { en },
      description: '',
      order,
      enabled: true,
    }))
  return { revision: 0, functions: seed(purposes), industries: seed(industries) }
}

/** Validate the resulting dictionary, including its bounds, before saving the whole revision. */
export function applyMarketCategoryChanges(
  current: MarketCategoryConfiguration,
  changes: MarketCategoryChange[],
) {
  const next = structuredClone(current)
  for (const change of changes) {
    const rows = next[change.dimension],
      index = rows.findIndex((v) => v.key === changedKey(change))
    if (change.kind === 'save') {
      if (index === -1) rows.push(change.category)
      else rows[index] = change.category
    } else if (index !== -1) rows.splice(index, 1)
  }
  return marketCategoryConfiguration.safeParse({ ...next, revision: current.revision + 1 })
}
