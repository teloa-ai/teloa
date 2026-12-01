import { z } from 'zod'
import { employeeScriptGrantRequest } from '../teams/skill-program.ts'
import { fileRefSchema } from './files.ts'

// Version 2 extends the existing team-skill-permit capability with list requests and grant revisions.
export const employeeScriptProtocolVersion = 2
const id = z.uuid()
const script = employeeScriptGrantRequest.shape.script
export const invocationKey = z.string().regex(/^[a-z0-9][a-z0-9-]{0,63}$/)
export const skillResultByteLimit = 256 * 1024
export const employeeScriptCursor = z.strictObject({ resourceId: id, script })
export const employeeScriptGrants = z.strictObject({
  installationRevision: z.int().positive(),
  employeeRevision: z.int().positive(),
})
const edition = employeeScriptCursor.extend({
  versionId: id,
  artifactDigest: fileRefSchema.shape.digest,
})
export const employeeScriptPage = z.strictObject({
  items: z
    .array(
      edition.extend({
        title: z.string().max(240),
        version: z.string().max(80),
        grants: employeeScriptGrants,
      }),
    )
    .max(8),
  next: employeeScriptCursor.nullable(),
})
export const employeeScriptQuery = z.strictObject({
  executionId: id,
  after: employeeScriptCursor.nullable(),
  applications: z.literal(true).optional(),
})
export const employeeScriptToolCall = z.discriminatedUnion('kind', [
  z.strictObject({ kind: z.literal('list'), after: employeeScriptCursor.nullable().default(null) }),
  edition.extend({
    kind: z.literal('run'),
    key: invocationKey,
    grants: employeeScriptGrants,
    input: z.record(z.string(), z.unknown()),
  }),
])
export type EmployeeScriptQuery = z.infer<typeof employeeScriptQuery>
export type EmployeeScriptPage = z.infer<typeof employeeScriptPage>
export type EmployeeScriptToolCall = z.infer<typeof employeeScriptToolCall>
export const employeeProgramOutcome = z.discriminatedUnion('state', [
  z.strictObject({
    state: z.literal('confirmed'),
    key: invocationKey,
    result: z.string().max(skillResultByteLimit),
  }),
  z.strictObject({ state: z.literal('unconfirmed'), key: invocationKey }),
])
export const employeeScriptResult = z.union([employeeScriptPage, employeeProgramOutcome])
export type EmployeeScriptResult = z.infer<typeof employeeScriptResult>
export const employeeScriptListPath = (executionId: string) =>
  '/node/turns/' + executionId + '/employee-scripts'
