import { z } from 'zod'
import { mcpToolName } from '../teams/mcp.ts'
import { fileRefSchema } from './files.ts'
import { employeeProgramOutcome, invocationKey } from './employee-scripts.ts'

export const employeeLocalMcpProtocolVersion = 9
export const localMcpGrantQuery = z.strictObject({
  executionId: z.uuid(),
  after: z.uuid().nullable(),
})
const hash = fileRefSchema.shape.digest
const schema = z.record(z.string(), z.unknown())
const item = z.strictObject({
  grantId: z.uuid(),
  toolDigest: hash,
  operation: mcpToolName,
  resourceId: z.uuid(),
  versionId: z.uuid(),
  accountId: z.uuid(),
  title: z.string().max(240),
  operationTitle: z.string().max(240),
  accountName: z.string().max(240),
})
export const smallMcpSchemaBytes = 4096
const schemaInput = z.discriminatedUnion('kind', [
  z.strictObject({ kind: z.literal('inline'), value: schema }),
  z.strictObject({ kind: z.literal('file'), file: fileRefSchema }),
])
export const localMcpGrantPage = z.strictObject({
  items: z.array(item.extend({ input: schemaInput })).max(4),
  next: z.uuid().nullable(),
})
export type LocalMcpGrantPage = z.infer<typeof localMcpGrantPage>
export const localMcpPermitRequest = z.strictObject({
  executionId: z.uuid(),
  invocationId: z.uuid(),
  grantId: z.uuid(),
  toolDigest: hash,
  inputDigest: hash,
})
export type LocalMcpPermitRequest = z.infer<typeof localMcpPermitRequest>
export const localMcpEmployeeCall = z.discriminatedUnion('kind', [
  z.strictObject({ kind: z.literal('list'), after: z.uuid().nullable().default(null) }),
  z.strictObject({
    kind: z.literal('run'),
    grantId: z.uuid(),
    toolDigest: hash,
    key: invocationKey,
    input: schema,
  }),
])
export type LocalMcpEmployeeCall = z.infer<typeof localMcpEmployeeCall>
export const localMcpEmployeeResult = z.union([
  employeeProgramOutcome,
  z.strictObject({
    items: z.array(item.extend({ inputSchema: schema })).max(4),
    next: z.uuid().nullable(),
  }),
])
export type LocalMcpEmployeeResult = z.infer<typeof localMcpEmployeeResult>
export const localMcpGrantPath = (execution: string) => '/node/turns/' + execution + '/local-mcp'
