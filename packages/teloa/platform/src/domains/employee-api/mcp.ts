import type { Context } from 'cordis'
import { Server } from '@modelcontextprotocol/sdk/server/index.js'
import { StreamableHTTPServerTransport } from '@modelcontextprotocol/sdk/server/streamableHttp.js'
import {
  CallToolRequestSchema,
  ListToolsRequestSchema,
  type Tool,
} from '@modelcontextprotocol/sdk/types.js'
import { EmployeeApiError, employeeApiOperations, employeeApiSchemas } from '@teloa/sdk/contract'
import { HttpError, jsonBody, type RequestContext } from '../http/index.ts'
import type { EmployeeCallers } from './callers.ts'
import type { PublicEmployeeOperations, Operation } from './operations.ts'

const names: Record<string, string> = {
  listEmployees: 'teloa_list_employees',
  startWork: 'teloa_start_work',
  getWork: 'teloa_get_work',
  continueWork: 'teloa_continue_work',
  cancelWork: 'teloa_cancel_work',
  getResult: 'teloa_get_result',
  listEvents: 'teloa_list_work_events',
}
function tool(op: Operation): Tool {
  const base = op.body ? (employeeApiSchemas[op.body] as Tool['inputSchema']) : undefined
  const properties = { ...base?.properties },
    required = [...(base?.required ?? [])]
  for (const key of [
    ...(op.path.includes('{workId}') ? ['workId'] : []),
    ...(op.idempotent ? ['requestId'] : []),
  ]) {
    properties[key] = { type: 'string', format: 'uuid' }
    required.push(key)
  }
  if (op.events) properties.after = { type: 'integer', minimum: 0 }
  if (op.resultVersion) properties.version = { type: 'integer', minimum: 1 }
  return {
    name: names[op.id]!,
    description: op.idempotent
      ? 'Submit with a saved requestId. A retry with the same input returns the original receipt.'
      : op.id,
    inputSchema: { type: 'object', properties, required, additionalProperties: false },
    annotations: {
      readOnlyHint: op.permission === 'read',
      idempotentHint: true,
      destructiveHint: op.permission === 'cancel',
    },
  }
}
function counter(value: unknown, min: number) {
  if (value === undefined) return undefined
  if (
    typeof value !== 'number' ||
    !Number.isSafeInteger(value) ||
    value < min ||
    value > 2147483647
  )
    throw new HttpError(400, 'invalid_cursor_or_version')
  return value
}
export async function serveEmployeeMcp(
  ctx: Context,
  callers: EmployeeCallers,
  api: PublicEmployeeOperations,
  { request, response }: RequestContext,
) {
  if (
    request.headers.origin &&
    (!URL.canParse(request.headers.origin) ||
      new URL(request.headers.origin).host !== request.headers.host)
  )
    throw new HttpError(403, 'origin_rejected')
  const current = () => ctx.database.transaction((c) => callers.authenticate(c, request, 'read'))
  await current()
  const body = await jsonBody(request, 65536)
  const server = new Server(
    { name: 'teloa-employees', version: '1.0.0' },
    { capabilities: { tools: {} } },
  )
  server.setRequestHandler(ListToolsRequestSchema, async () => {
    const identity = await current()
    return {
      tools: employeeApiOperations
        .filter((op) => identity.permissions.includes(op.permission))
        .map(tool),
    }
  })
  server.setRequestHandler(CallToolRequestSchema, async ({ params }) => {
    try {
      const op = employeeApiOperations.find((op) => names[op.id] === params.name)
      if (!op) throw new HttpError(404, 'unknown_employee_tool')
      const args = params.arguments ?? {},
        schema = tool(op).inputSchema
      if (
        Object.keys(args).some((k) => !Object.hasOwn(schema.properties ?? {}, k)) ||
        schema.required?.some((k) => !Object.hasOwn(args, k))
      )
        throw new HttpError(400, 'invalid_request')
      const { workId, requestId, version, after, ...payload } = args
      const result = await api.call(request, op, {
        workId,
        requestId,
        version: counter(version, 1),
        after: counter(after, 0),
        body: payload,
      })
      return { content: [{ type: 'text', text: JSON.stringify(result) }] }
    } catch (error) {
      const code =
        error instanceof EmployeeApiError
          ? error.code
          : error instanceof HttpError
            ? error.message
            : 'internal_error'
      return {
        isError: true,
        content: [{ type: 'text', text: JSON.stringify({ error: { code } }) }],
      }
    }
  })
  response.setHeader('cache-control', 'no-store')
  const transport = new StreamableHTTPServerTransport({ enableJsonResponse: true })
  response.once('close', () => void server.close().catch(() => {}))
  // The pinned upstream transport allows undefined callbacks under exactOptionalPropertyTypes.
  await server.connect(transport as Parameters<typeof server.connect>[0])
  await transport.handleRequest(request, response, body)
}
