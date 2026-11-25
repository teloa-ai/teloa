import { z } from 'zod'
import { marketPublication } from './market-publications.ts'

const id = z.string().min(1).max(180)
const title = z.string().min(1).max(480)
const digest = z.string().regex(/^[a-f0-9]{64}$/)
const resource = z.strictObject({
  id,
  kind: z.enum([
    'role',
    'skill',
    'knowledge',
    'application',
    'mcp',
    'data-source',
    'execution-tool',
    'object-type',
    'business-view',
    'business-configuration',
    'work-template',
    'plan',
    'business-action',
    'plugin',
  ]),
  title,
  translations: z
    .record(z.string().regex(/^[a-zA-Z]{2,3}(?:-[a-zA-Z0-9]{2,8})*$/), title)
    .optional(),
  readOnly: z.boolean().optional(),
})
/** Only the public names and declared access of this exact published edition are displayed. */
export const marketPackageContents = marketPublication
  .extend({
    packageId: id,
    manifestDigest: digest,
    treeDigest: digest,
    resources: z.array(resource).max(512),
  })
  .refine((p) => new Set(p.resources.map((r) => r.id)).size === p.resources.length)
export const marketPackageContentsIndex = z
  .strictObject({
    format: z.literal('teloa.market-package-contents/v1'),
    sourceIndexDigest: digest,
    packages: z.array(marketPackageContents).max(1000),
  })
  .refine((v) => new Set(v.packages.map((p) => p.id + '@' + p.version)).size === v.packages.length)
export type MarketPackageContents = z.infer<typeof marketPackageContents>
