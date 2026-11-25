import { z } from 'zod'
import { marketTaxonomy } from './market-categories.ts'

const digest = z.string().regex(/^[a-f0-9]{64}$/)
export const marketPublication = z.strictObject({
  id: z.string().regex(/^[a-z0-9][a-z0-9._-]{0,159}$/),
  version: z.string().regex(/^[0-9a-zA-Z][0-9a-zA-Z.+-]{0,79}$/),
  digest,
})
export type MarketPublication = z.infer<typeof marketPublication>
export function publicationText(text: Record<string, string>, locale: string): string {
  return (
    text[locale] ??
    (locale.startsWith('zh')
      ? (text[locale === 'zh-CN' ? 'zh-CN' : 'zh-TW'] ?? text['zh-CN'])
      : undefined) ??
    text.en ??
    Object.values(text)[0] ??
    ''
  )
}
const translations = (limit: number) =>
  z
    .record(
      z.string().regex(/^[a-zA-Z]{2,3}(?:-[a-zA-Z0-9]{2,8})*$/),
      z.string().trim().min(1).max(limit),
    )
    .refine((v) => Object.keys(v).length > 0 && Object.keys(v).length <= 32)
export const marketPublicationDetails = marketPublication.extend({
  taxonomy: marketTaxonomy.optional(),
  kind: z.string().regex(/^[a-z][a-z0-9-]{0,47}$/),
  title: translations(240),
  summary: translations(4000),
  license: z.string().trim().min(1).max(180).optional(),
  capabilities: z
    .strictObject({
      now: z.array(translations(1400)).max(64),
      needs: z.array(translations(1400)).max(64),
      permissions: z.array(translations(1400)).max(64),
    })
    .optional(),
  review: z.strictObject({
    status: z.string().min(1).max(64),
    reviewer: z.string().max(240).optional(),
    reviewedAt: z.string().max(32).optional(),
  }),
})
export const marketDirectorySnapshot = z
  .strictObject({
    catalogVersion: z.string().regex(/^[0-9A-Za-z][0-9A-Za-z.-]{0,39}$/),
    digest,
    entries: z.array(marketPublicationDetails).max(5000),
  })
  .refine((s) => new Set(s.entries.map((e) => e.id + '@' + e.version)).size === s.entries.length)
export type MarketDirectorySnapshot = z.infer<typeof marketDirectorySnapshot>
export type MarketListing = z.infer<typeof marketPublicationDetails> & {
  compatibility: 'adapted' | 'browse-only'
}
export interface MarketDirectory {
  catalogVersion: string
  entries: MarketListing[]
}
