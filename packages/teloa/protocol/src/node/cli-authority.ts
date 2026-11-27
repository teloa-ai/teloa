import { z } from 'zod'
import { fileRefSchema } from './files.ts'
import { employeeProgramOutcome, invocationKey } from './employee-scripts.ts'

export const applicationCliProtocolVersion = 4
export const cliEnvironmentProtocolVersion = 6
const id = z.uuid()
const grant = z.strictObject({
  resourceId: id,
  versionId: id,
  definitionDigest: fileRefSchema.shape.digest,
  accountId: id,
  grantId: id,
  operation: z.string().regex(/^[a-z][a-z0-9._-]{0,95}$/),
  installationRevision: z.int().positive(),
})
export const cliGrantQuery = z.strictObject({ executionId: id, after: id.nullable() })
export type CliGrantQuery = z.infer<typeof cliGrantQuery>
export const cliGrantPage = z.strictObject({
  items: z
    .array(
      grant.extend({
        title: z.string().max(240),
        operationTitle: z.string().max(240),
        accountName: z.string().max(240),
        parameters: z
          .array(
            z.strictObject({
              name: z.string().regex(/^[A-Za-z][A-Za-z0-9_-]{0,63}$/),
              type: z.enum(['string', 'number', 'integer', 'boolean']),
              required: z.boolean(),
            }),
          )
          .max(50),
      }),
    )
    .max(4),
  next: id.nullable(),
})
export type CliGrantPage = z.infer<typeof cliGrantPage>
export const cliPermitRequest = grant.extend({
  executionId: id,
  invocationId: id,
  inputDigest: fileRefSchema.shape.digest,
})
export type CliPermitRequest = z.infer<typeof cliPermitRequest>
export const cliGrantListPath = (execution: string) =>
  '/node/turns/' + execution + '/cli-operations'
export const cliGrantPermitPath = (execution: string) => cliGrantListPath(execution) + '/permits'
export const employeeCliCall = z.discriminatedUnion('kind', [
  z.strictObject({ kind: z.literal('list'), after: id.nullable().default(null) }),
  grant.extend({
    kind: z.literal('run'),
    key: invocationKey,
    input: z.record(z.string(), z.unknown()),
  }),
])
export type EmployeeCliCall = z.infer<typeof employeeCliCall>
export const employeeCliResult = z.union([
  cliGrantPage,
  employeeProgramOutcome,
  z.strictObject({
    state: z.literal('not-started'),
    key: invocationKey,
    reason: z.literal('runtime_credential_missing'),
  }),
])
export type EmployeeCliResult = z.infer<typeof employeeCliResult>
