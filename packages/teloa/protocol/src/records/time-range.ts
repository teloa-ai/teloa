import { z } from 'zod'

export const businessTimeRange = z.enum(['24h', '7d', '30d', '90d', 'all'])
export type BusinessTimeRange = z.infer<typeof businessTimeRange>

export const dashboardTimeRange = z
  .strictObject({
    options: z.array(businessTimeRange).min(1).max(businessTimeRange.options.length),
    default: businessTimeRange,
  })
  .refine(
    (range) =>
      new Set(range.options).size === range.options.length && range.options.includes(range.default),
    'The initial time range must be one of the distinct options',
  )

export interface BusinessTimeWindow {
  range: Exclude<BusinessTimeRange, 'all'>
  from: string
  to: string
}
