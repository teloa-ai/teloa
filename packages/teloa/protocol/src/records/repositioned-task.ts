import { z } from 'zod'
import { environmentPath } from '../workbench/environments.ts'

export const taskEnvironmentCopy = z.strictObject({
  requestId: z.uuid(),
  environmentId: z.uuid(),
  directory: environmentPath.nullable(),
})
export const taskEnvironmentCopyReceipt = z.strictObject({
  requestId: z.uuid(),
  sourceTaskId: z.uuid(),
  taskId: z.uuid(),
  environmentId: z.uuid(),
  directory: environmentPath,
  proof: z.string().regex(/^[0-9a-f]{64}$/),
})
export type TaskEnvironmentCopy = z.infer<typeof taskEnvironmentCopy>
export type TaskEnvironmentCopyReceipt = z.infer<typeof taskEnvironmentCopyReceipt>
