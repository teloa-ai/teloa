import { checkRequestProof, sha256, type HandoffDownload } from '@teloa/protocol/node'
import type { Context } from 'cordis'
import type { PoolClient } from 'pg'
import type { TeamScope } from '../teams/index.ts'
import {
  decideEmployeeHandoff,
  createHandoff,
  handoffChange,
  supplementHandoff,
} from '@teloa/protocol'
import { HttpError, jsonBody } from '../http/index.ts'
import { sendEvidence } from '../evidence/index.ts'
import { HandoffAccess } from './access.ts'
import { results, resultReport } from './results.ts'
import { HandoffDelegation } from './delegation.ts'
import { inspectIntent } from './delegation-views.ts'
export { employeeChoices, priorDelegations } from './delegation-views.ts'
import { options } from './options.ts'
import { create, change } from './commands.ts'
import { sourcePublished, sourceUpdates } from './source-updates.ts'
export { handoffRulesPlugin, type TeamHandoffRules } from './rule-settings.ts'

declare module 'cordis' {
  interface Events {
    'handoff-source-report-visible': (
      c: PoolClient,
      owner: TeamScope,
      team: string,
      task: string,
      sender: string,
      version: number,
    ) => Promise<boolean>
  }
  interface Context {
    handoffAccess: HandoffAccess
    handoffDelegation: HandoffDelegation
  }
}
export const handoffAccessPlugin = {
  inject: ['database', 'evidence', 'files', 'recordVisibility', 'projectAssignments'],
  apply(ctx: Context) {
    ctx.set('handoffAccess', new HandoffAccess(ctx))
  },
}
export const handoffsPlugin = {
  inject: [
    'database',
    'http',
    'identity',
    'workDeliveries',
    'assignments',
    'businessRecords',
    'teamAccess',
    'recordVisibility',
    'evidence',
    'projectAssignments',
    'handoffAccess',
    'teamHandoffRules',
  ],
  apply(ctx: Context) {
    const source = '/api/teams/:team/assignments/:task/handoffs',
      path = '/api/handoffs/:id'
    const delegation = new HandoffDelegation(ctx)
    ctx.set('handoffDelegation', delegation)
    ctx.http.route(ctx, 'GET', '/api/handoff-proposals/:id', async ({ request, params }) => {
      const owner = await ctx.identity.require(request)
      return ctx.database.transaction((c) => inspectIntent(ctx, delegation, c, owner, params.id!))
    })
    ctx.http.route(
      ctx,
      'POST',
      '/api/handoff-proposals/:id/decision',
      async ({ request, params }) => {
        const owner = await ctx.identity.require(request),
          input = decideEmployeeHandoff.safeParse(await jsonBody(request))
        if (!input.success) throw new HttpError(422, 'invalid_handoff_decision')
        return ctx.database.transaction((c) => delegation.decide(c, owner, params.id!, input.data))
      },
    )
    ctx.on('handoff-source-report-visible', async (c, owner, team, task, sender, version) => {
      try {
        const source = await ctx.workDeliveries.task(c, owner, team, task, sender)
        await ctx.workDeliveries.detail(c, owner, source, sender, version)
        return true
      } catch (error) {
        if (error instanceof HttpError && error.status === 404) return false
        throw error
      }
    })
    ctx.on('business-facts-published', sourcePublished)
    ctx.http.route(ctx, 'GET', path + '/source-changes', async ({ request, params, url }) => {
      const owner = await ctx.identity.require(request),
        before = url.searchParams.get('before')
      if (before !== null && !/^[1-9]\d{0,17}$/.test(before))
        throw new HttpError(400, 'invalid_handoff_cursor')
      return ctx.database.transaction(async (c) =>
        sourceUpdates(
          ctx,
          c,
          owner,
          await ctx.handoffAccess.record(c, owner, params.id!),
          url.searchParams.get('asEmployee'),
          before,
        ),
      )
    })
    const record = '/api/teams/:team/records/:record/handoffs'
    ctx.http.route(ctx, 'GET', record, async ({ request, params, url }) => {
      const owner = await ctx.identity.require(request),
        before = url.searchParams.get('before')
      if (
        before !== null &&
        !/^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i.test(before)
      )
        throw new HttpError(400, 'invalid_handoff_cursor')
      return ctx.database.transaction((c) =>
        results(
          ctx,
          c,
          owner,
          params.team!,
          params.record!,
          url.searchParams.get('asEmployee'),
          before,
        ),
      )
    })
    ctx.http.route(
      ctx,
      'GET',
      record + '/:id/reports/:version',
      async ({ request, params, url }) => {
        const owner = await ctx.identity.require(request)
        if (!/^[1-9]\d{0,8}$/.test(params.version!))
          throw new HttpError(400, 'invalid_report_version')
        return ctx.database.transaction((c) =>
          resultReport(
            ctx,
            c,
            owner,
            params.team!,
            params.record!,
            params.id!,
            Number(params.version),
            url.searchParams.get('asEmployee'),
          ),
        )
      },
    )
    ctx.http.route(ctx, 'GET', source, async ({ request, params, url }) => {
      const owner = await ctx.identity.require(request)
      return ctx.database.transaction(async (c) => ({
        items: await ctx.handoffAccess.list(
          c,
          owner,
          params.task!,
          params.team!,
          url.searchParams.get('asEmployee'),
        ),
      }))
    })
    ctx.http.route(ctx, 'GET', source + '/options', async ({ request, params, url }) => {
      const owner = await ctx.identity.require(request)
      return ctx.database.transaction((c) =>
        options(ctx, c, owner, params.team!, params.task!, url.searchParams),
      )
    })
    ctx.http.route(ctx, 'POST', source, async ({ request, params }) => {
      const owner = await ctx.identity.require(request),
        input = createHandoff.safeParse(await jsonBody(request))
      if (!input.success) throw new HttpError(422, 'invalid_handoff')
      return ctx.database.transaction((c) =>
        create(ctx, c, owner, params.team!, params.task!, input.data),
      )
    })
    ctx.http.route(ctx, 'GET', path, async ({ request, params, url }) => {
      const owner = await ctx.identity.require(request),
        employee = url.searchParams.get('asEmployee')
      const before = url.searchParams.get('before')
      if (before !== null && !/^[1-9]\d{0,17}$/.test(before))
        throw new HttpError(400, 'invalid_handoff_cursor')
      return ctx.database.transaction(async (c) => {
        const h = await ctx.handoffAccess.record(c, owner, params.id!),
          materials = await ctx.handoffAccess.materials(c, owner, h, employee)
        const notices = (
          await c.query(
            'SELECT e.id::text,e.kind,e.reason,e.actor,e.report_id AS "reportId",r.version,r.status,e.created_at AS "createdAt" FROM work_handoff_events e LEFT JOIN work_report_versions r ON r.id=e.report_id WHERE e.handoff_id=$1 AND ($2::bigint IS NULL OR e.id<$2) ORDER BY e.id DESC LIMIT 51',
            [h.id, before],
          )
        ).rows
        return {
          handoff: h,
          materials,
          events: notices.slice(0, 50),
          nextEvents: notices.length > 50 ? notices[49]!.id : null,
        }
      })
    })
    for (const kind of ['supplements', 'changes'] as const)
      ctx.http.route(ctx, 'POST', path + '/' + kind, async ({ request, params }) => {
        const owner = await ctx.identity.require(request),
          input = (kind === 'supplements' ? supplementHandoff : handoffChange).safeParse(
            await jsonBody(request),
          )
        if (!input.success) throw new HttpError(422, 'invalid_handoff_change')
        return ctx.database.transaction((c) => change(ctx, c, owner, params.id!, input.data))
      })
    ctx.http.route(
      ctx,
      'GET',
      '/node/turns/:turn/handoff/:edition/:kind/:file',
      async ({ request, params, response, url }) => {
        const proof = request.headers['x-teloa-proof']
        if (typeof proof !== 'string') throw new HttpError(403, 'turn_proof_required')
        const file = await ctx.database.transaction(async (c) => {
          const r = (
            await c.query<{
              handoff: string
              workspace: string
              owner: string
              employee: string
              key: string
              token: string
              files: HandoffDownload[]
            }>(
              `SELECT h.id AS handoff,u.workspace_id AS workspace,n.owner_id AS owner,u.employee_id AS employee,
           n.public_key AS key,cmd.id AS token,u.handoff_files AS files FROM work_turns u
           JOIN work_handoffs h ON h.child_task=u.task_id JOIN execution_commands cmd ON cmd.execution_id=u.execution_id
           JOIN node_bindings n ON n.node_id=u.node_id AND n.team_id=u.team_id AND n.workspace_id=u.workspace_id AND n.revoked_at IS NULL
           WHERE u.id::text=$1 AND u.issued_at IS NOT NULL AND u.status='running' FOR SHARE OF u,n`,
              [params.turn],
            )
          ).rows[0]
          if (!r || !checkRequestProof(r.key, r.token, 'GET', url.pathname, sha256(''), proof))
            throw new HttpError(403, 'turn_proof_rejected')
          const file = r.files?.find(
            (f) => f.id === params.file && f.editionId === params.edition && f.kind === params.kind,
          )
          if (!file) throw new HttpError(404, 'handoff_file_not_visible')
          return ctx.handoffAccess.download(
            c,
            { userId: r.owner, workspace: { id: r.workspace } },
            r.handoff,
            r.employee,
            file,
          )
        })
        await sendEvidence(response, file)
      },
    )
    ctx.http.route(
      ctx,
      'GET',
      path + '/editions/:edition/files/:file',
      async ({ request, params, response, url }) => {
        const owner = await ctx.identity.require(request)
        const file = await ctx.database.transaction(async (c) =>
          ctx.handoffAccess.file(
            c,
            owner,
            await ctx.handoffAccess.record(c, owner, params.id!),
            url.searchParams.get('asEmployee'),
            params.edition!,
            params.file!,
          ),
        )
        await sendEvidence(response, file)
      },
    )
  },
}
