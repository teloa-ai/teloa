import type { Context } from 'cordis'
import type { IncomingMessage } from 'node:http'
import { employeeApiId, employeeApiOperations, readEmployeeApiRequest } from '@teloa/sdk/contract'
import { HttpError } from '../http/index.ts'
import type { EmployeeCallers } from './callers.ts'
import type { ExternalWorks } from './works.ts'

export type Operation = (typeof employeeApiOperations)[number]
export function integer(value: string | null, minimum: number) {
  if (value === null) return undefined
  if (!/^(0|[1-9]\d{0,9})$/.test(value) || Number(value) < minimum || Number(value) > 2147483647)
    throw new HttpError(400, 'invalid_cursor_or_version')
  return Number(value)
}
export class PublicEmployeeOperations {
  constructor(
    private readonly ctx: Context,
    private readonly callers: EmployeeCallers,
    private readonly works: ExternalWorks,
  ) {}
  call(
    request: IncomingMessage,
    op: Operation,
    input: {
      workId?: unknown
      requestId?: unknown
      body?: unknown
      version?: number | undefined
      after?: number | undefined
    },
  ) {
    return this.ctx.database.transaction(async (client) => {
      const identity = await this.callers.authenticate(
        client,
        request,
        op.permission,
        !!op.idempotent,
      )
      if (op.id === 'listEmployees')
        return {
          items: (await this.callers.employees(client, identity.workspace.id, identity.id)).map(
            (e) => ({
              id: e.id,
              name: e.name,
              version: e.version,
              versionId: e.versionId,
              scope: e.teamId,
              state: e.active ? 'active' : 'unavailable',
            }),
          ),
        }
      const id = op.path.includes('{workId}') ? employeeApiId(input.workId) : ''
      if (op.id === 'getWork') return this.works.get(client, identity.id, id)
      if (op.id === 'getResult') return this.works.result(client, identity.id, id, input.version)
      if (op.id === 'listEvents')
        return this.works.events(client, identity.id, id, input.after ?? 0)
      const key = employeeApiId(input.requestId)
      if (op.id === 'startWork')
        return this.works.command(client, identity, key, {
          action: 'start',
          body: readEmployeeApiRequest('StartWork', input.body),
        })
      if (op.id === 'continueWork')
        return this.works.command(client, identity, key, {
          action: 'continue',
          id,
          body: readEmployeeApiRequest('ContinueWork', input.body),
        })
      return this.works.command(client, identity, key, {
        action: 'cancel',
        id,
        body: readEmployeeApiRequest('CancelWork', input.body),
      })
    })
  }
}
