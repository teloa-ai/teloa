import { z } from 'zod'

export const environmentProgramPermissionRequest = z.strictObject({
  requestId: z.uuid(),
  versionId: z.uuid(),
  digest: z.string().regex(/^[a-f0-9]{64}$/),
  environmentId: z.uuid(),
  nodeId: z.uuid(),
  previousRevision: z.number().int().nonnegative().max(2147483646),
  level: z.enum(['none', 'prepare', 'run']),
})

export type EnvironmentProgramPermissionRequest = z.infer<
  typeof environmentProgramPermissionRequest
>
export type EnvironmentProgramPermission = Omit<
  EnvironmentProgramPermissionRequest,
  'previousRevision'
> & {
  revision: number
}

export const applicationProgramPermissionRequest = environmentProgramPermissionRequest.extend({
  level: z.enum(['none', 'run']),
})

export type ProgramExecutionHost =
  | { registration: 'unpaired' | 'unregistered'; lastVerifiedReceiptAt: null }
  | {
      registration: 'registered'
      nodeId: string
      revision: number
      lastVerifiedReceiptAt: string | null
    }

export interface ApplicationProgramPermissionDetail {
  versionId: string
  digest: string
  environmentId: string | null
  nodeId: string | null
  current: EnvironmentProgramPermission | null
  executionHost: ProgramExecutionHost
}
