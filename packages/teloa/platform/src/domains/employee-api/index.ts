import { randomUUID } from 'node:crypto'
import type { Context } from 'cordis'
import {
  EmployeeApiError,
  employeeApiId,
  readEmployeeApiRequest,
  employeeApiOperations,
} from '@teloa/sdk/contract'
import openapi from '@teloa/sdk/openapi.json' with { type: 'json' }
import { createCaller, changeCaller } from '@teloa/protocol'
import { HttpError, jsonBody, type RequestContext } from '../http/index.ts'
import { EmployeeCallers } from './callers.ts'
import { ExternalWorks } from './works.ts'
import { CallerNotifications } from './notifications.ts'
import { PublicEmployeeOperations, integer } from './operations.ts'
export { requireExternalDispatch } from './works.ts'

export const employeeApiPlugin = {
  inject: ['database', 'http', 'identity', 'assignments', 'credentials', 'handoffDelegation'],
  apply(ctx: Context) {
    const callers = new EmployeeCallers(ctx),
      works = new ExternalWorks(ctx),
      notifications = new CallerNotifications(ctx, works)
    const api = new PublicEmployeeOperations(ctx, callers, works)
    const timer = setInterval(() => notifications.tick(), 400).unref()
    ctx.on('platform-stopping', () => notifications.close())
    ctx.on('dispose', () => {
      clearInterval(timer)
      void notifications.close()
    })
    const admin = '/api/employee-integrations'
    ctx.http.route(ctx, 'GET', admin, async ({ request }) =>
      callers.directory(await ctx.identity.require(request)),
    )
    ctx.http.route(ctx, 'POST', admin, async ({ request }) => {
      const owner = await ctx.identity.require(request),
        input = createCaller.safeParse(await jsonBody(request))
      if (!input.success) throw new HttpError(422, 'invalid_caller_configuration')
      return callers.create(owner, input.data)
    })
    for (const action of ['rotate', 'revoke'] as const)
      ctx.http.route(ctx, 'POST', admin + '/:id/' + action, async ({ request, params }) => {
        const owner = await ctx.identity.require(request),
          input = changeCaller.safeParse(await jsonBody(request))
        if (!input.success) throw new HttpError(422, 'invalid_caller_revision')
        return callers.change(owner, params.id!, input.data.expectedRevision, action)
      })
    ctx.http.route(ctx, 'GET', admin + '/:id/deliveries', async ({ request, params }) => ({
      items: await notifications.list(await ctx.identity.require(request), params.id!),
    }))
    ctx.http.route(
      ctx,
      'POST',
      admin + '/:id/deliveries/:event/retry',
      async ({ request, params }) =>
        notifications.retry(await ctx.identity.require(request), params.id!, params.event!),
    )
    const taskRoute = '/api/work/tasks/:id/external'
    ctx.http.route(ctx, 'GET', taskRoute, async ({ request, params }) => {
      const owner = await ctx.identity.require(request)
      return ctx.database.transaction((c) => works.ownerView(c, owner, params.id!))
    })
    ctx.http.route(ctx, 'POST', taskRoute + '/inputs', async ({ request, params }) => {
      const owner = await ctx.identity.require(request),
        { requestId, ...input } = await jsonBody(request, 32768)
      try {
        const id = employeeApiId(requestId),
          body = readEmployeeApiRequest('ContinueWork', input)
        return await ctx.database.transaction((c) =>
          works.ownerContinue(c, owner, params.id!, id, body),
        )
      } catch (e) {
        if (e instanceof EmployeeApiError) throw new HttpError(e.status, e.code)
        throw e
      }
    })
    ctx.http.route(ctx, 'GET', '/api/v1/openapi.json', () => openapi)
    ctx.http.route(ctx, 'POST', '/mcp', async (args) =>
      (await import('./mcp.ts')).serveEmployeeMcp(ctx, callers, api, args),
    )
    for (const op of employeeApiOperations) {
      ctx.http.route(
        ctx,
        op.method.toUpperCase(),
        op.path.replace('{workId}', ':workId'),
        async ({ request, response, url, params }: RequestContext) => {
          const trace = randomUUID()
          try {
            if (!request.headers.authorization?.startsWith('Bearer '))
              throw new HttpError(401, 'invalid_caller')
            const result = await api.call(request, op, {
              workId: params.workId,
              requestId: request.headers['idempotency-key'],
              body: op.body ? await jsonBody(request, 65536) : undefined,
              version: op.resultVersion ? integer(url.searchParams.get('version'), 1) : undefined,
              after: op.events ? integer(url.searchParams.get('after'), 0) : undefined,
            })
            response.statusCode = op.status ?? 200
            return result
          } catch (error) {
            const known = error instanceof HttpError || error instanceof EmployeeApiError
            response.statusCode = known ? error.status : 500
            const code =
              error instanceof EmployeeApiError
                ? error.code
                : error instanceof HttpError
                  ? error.message
                  : 'internal_error'
            return { error: { code, message: code, requestId: trace } }
          }
        },
      )
    }
  },
}
