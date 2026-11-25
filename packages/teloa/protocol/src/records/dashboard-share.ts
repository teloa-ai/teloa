import { z } from 'zod'
import { businessValue } from './facts.ts'
import { businessDashboardPage } from './workbench.ts'

export const dashboardShareLimits = { sections: 12, rows: 5000, bytes: 8 * 1024 * 1024 } as const
const digest = z.string().regex(/^[a-f0-9]{64}$/)
const section = z.object({
  widget: z.int().nonnegative(),
  viewId: z.uuid(),
  typeId: z.uuid(),
  columns: z.array(z.string()),
  rows: z
    .array(
      z.object({
        recordId: z.uuid(),
        versionId: z.uuid(),
        factId: z.uuid(),
        fields: z.record(z.string(), businessValue),
      }),
    )
    .max(dashboardShareLimits.rows),
})
export const dashboardShareSnapshot = z.object({
  teamId: z.uuid(),
  employee: z.uuid().nullable(),
  capturedAt: z.iso.datetime({ offset: true }),
  board: businessDashboardPage,
  boardDigest: digest,
  digest,
  raw: z.discriminatedUnion('state', [
    z.object({
      state: z.literal('ready'),
      sections: z.array(section).max(dashboardShareLimits.sections),
    }),
    z.object({ state: z.literal('limit') }),
  ]),
})
export type DashboardShareSnapshot = z.infer<typeof dashboardShareSnapshot>
