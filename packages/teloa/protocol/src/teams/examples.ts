import { z } from 'zod'
import { sourcePage } from '../records/facts.ts'
const id = z.string().regex(/^[a-z][a-z0-9._-]{0,95}$/)
export const examplePackageRef = z.strictObject({
  source: id,
  key: id,
  version: z.string().regex(/^\d+\.\d+\.\d+(?:-[A-Za-z0-9.-]+)?$/),
  digest: z.string().regex(/^[a-f0-9]{64}$/),
})
export const bundledExample = z.strictObject({
  format: z.literal('teloa.team-example/v1'),
  package: examplePackageRef,
  teamName: z.string().trim().min(1).max(240),
  dashboard: id,
  sources: z
    .array(
      z.strictObject({ definition: id, name: z.string().trim().min(1).max(240), page: sourcePage }),
    )
    .min(1)
    .max(32),
})
export const openExampleRequest = z.strictObject({
  requestId: z.uuid(),
  package: examplePackageRef,
})
export type ExamplePackageRef = z.infer<typeof examplePackageRef>
export type BundledExample = z.infer<typeof bundledExample>
export const teamExampleInfo = z.object({
  teamId: z.uuid(),
  dashboardId: z.uuid(),
  package: examplePackageRef,
  exampleDigest: z.string().regex(/^[a-f0-9]{64}$/),
})
export type TeamExampleInfo = z.infer<typeof teamExampleInfo>
export type ExampleEntry = { package: ExamplePackageRef; title: string }
