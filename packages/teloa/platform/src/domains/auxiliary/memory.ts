import type { Context } from 'cordis'
import type { PoolClient } from 'pg'
import { z } from 'zod'
import { memoryScope, memorySource } from '@teloa/protocol'
import { HttpError, jsonBody } from '../http/index.ts'
import { readGenerated } from './conversation.ts'
import type { AuxiliaryUse } from './types.ts'
import { registerMemoryHistory } from './memory-history.ts'
import { registerDailyMemorySettings } from './daily-memory-settings.ts'
import { nextDailyMemory, requireDailyConsent } from './daily-memory-extraction.ts'

const selection = z.strictObject({
  scope: memoryScope,
  contributorId: z.uuid().nullable(),
  sources: z.array(memorySource).min(1).max(4),
  trigger: z.enum(['owner', 'accepted-report', 'daily']),
  grantId: z.uuid().optional(),
})
const extraction = z.strictObject({
  requestId: z.uuid(),
  contributorId: z.uuid().optional(),
  sources: z.array(memorySource).min(1).max(4),
})
const output = z
  .strictObject({
    title: z.string().trim().min(1).max(240),
    body: z.string().trim().min(1).max(8192),
  })
  .nullable()
function memoryUse(ctx: Context): AuxiliaryUse {
  return {
    async prepare(c, owner, subject, mode) {
      const s = selection.parse(subject)
      if (s.trigger === 'daily' && mode === 'write') {
        if (!s.grantId || s.scope.kind !== 'private' || s.contributorId !== null)
          throw new HttpError(409, 'daily_memory_consent_changed')
        await requireDailyConsent(c, owner, s.grantId, s.sources)
      }
      const result = await ctx.memories.extractionSources(
        c,
        owner,
        s.scope,
        s.contributorId,
        s.sources,
        mode,
      )
      const ref = s.sources[0]!,
        detail: { taskId?: string; planId?: string; conversationId?: string } = {}
      if (s.trigger === 'accepted-report') {
        if (s.sources.length !== 1 || ref.kind !== 'report' || s.scope.kind !== 'employee')
          throw new HttpError(422, 'invalid_report_memory')
        const task = (
          await c.query<{ task: string; plan: string | null; conversation: string }>(
            `SELECT a.task_id AS task,a.plan_id AS plan,t.conversation_id AS conversation FROM work_assignments a JOIN work_tasks t ON t.id=a.task_id
           JOIN teams d ON d.id=a.team_id WHERE a.team_id=$1 AND a.employee_id=$2 AND a.task_id=$3 AND d.workspace_id=$4`,
            [ref.teamId, s.scope.id, ref.taskId, owner.workspace.id],
          )
        ).rows[0]
        if (!task) throw new HttpError(404, 'memory_source_unavailable')
        detail.taskId = task.task
        detail.conversationId = task.conversation
        if (task.plan) detail.planId = task.plan
      } else if (
        s.sources.every(
          (r) =>
            ref.kind === 'message' &&
            r.kind === 'message' &&
            r.conversationId === ref.conversationId,
        ) &&
        ref.kind === 'message'
      )
        detail.conversationId = ref.conversationId
      return {
        ...detail,
        ...(s.trigger === 'daily' ? { scheduledPrivateMemory: true as const } : {}),
        ...(result.teamId ? { teamId: result.teamId } : {}),
        text: JSON.stringify(result.fragments),
      }
    },
    async publish(c, owner, subject, job, answer) {
      const note = readGenerated(answer, output)
      if (!note) return
      const s = selection.parse(subject)
      await ctx.memories.create(
        c,
        owner,
        s.scope,
        {
          requestId: job,
          ...note,
          evidence: [s.sources],
          ...(s.contributorId ? { contributorId: s.contributorId } : {}),
        },
        'extracted',
      )
    },
  }
}
export const memoryAuxiliaryPlugin = {
  inject: ['auxiliaryModels', 'memories', 'http', 'identity', 'database', 'profiles'],
  apply(ctx: Context) {
    registerMemoryHistory(ctx)
    registerDailyMemorySettings(ctx)
    ctx.on('dispose', ctx.auxiliaryModels.register('memory', memoryUse(ctx)))
    ctx.http.route(
      ctx,
      'POST',
      '/api/memories/:kind/:subject/extractions',
      async ({ request, params, url }) => {
        const owner = await ctx.identity.require(request)
        if (url.searchParams.has('asEmployee')) throw new HttpError(403, 'memory_owner_required')
        const scope = memoryScope.safeParse(
            params.kind === 'private' && params.subject === 'self'
              ? { kind: 'private' }
              : { kind: params.kind, id: params.subject },
          ),
          input = extraction.safeParse(await jsonBody(request))
        if (!scope.success || !input.success) throw new HttpError(422, 'invalid_memory_extraction')
        const contributorId =
          scope.data.kind === 'employee' ? scope.data.id : (input.data.contributorId ?? null)
        if (input.data.contributorId && input.data.contributorId !== contributorId)
          throw new HttpError(422, 'memory_contributor_changed')
        return ctx.database.transaction((c) =>
          ctx.auxiliaryModels.submit(
            c,
            owner,
            'memory',
            { scope: scope.data, contributorId, sources: input.data.sources, trigger: 'owner' },
            input.data.requestId,
          ),
        )
      },
    )
    ctx.http.route(
      ctx,
      'GET',
      '/api/memories/:kind/:subject/extractions/:job',
      async ({ request, params, url }) => {
        const owner = await ctx.identity.require(request)
        if (url.searchParams.has('asEmployee')) throw new HttpError(403, 'memory_owner_required')
        return ctx.database.transaction((c) =>
          ctx.auxiliaryModels.state(c, owner, params.job!, 'memory', (raw) => {
            const value = selection.safeParse(raw)
            return (
              value.success &&
              value.data.scope.kind === params.kind &&
              (value.data.scope.kind === 'private'
                ? params.subject === 'self'
                : value.data.scope.id === params.subject)
            )
          }),
        )
      },
    )
    let pending: Promise<void> | undefined
    const timer = setInterval(() => {
      if (!ctx.database.ready || pending) return
      pending = ctx.database
        .transaction((c) => nextReportMemory(ctx, c))
        .then(() => ctx.database.transaction((c) => nextDailyMemory(ctx, c)))
        .catch((e: unknown) =>
          console.error(
            'Memory extraction scheduling failed',
            (e as { code?: string }).code ?? 'internal_error',
          ),
        )
        .finally(() => {
          pending = undefined
        })
    }, 700).unref()
    const stop = async () => {
      clearInterval(timer)
      await pending
    }
    ctx.on('platform-stopping', stop)
    ctx.on('dispose', stop)
  },
}
async function nextReportMemory(ctx: Context, c: PoolClient) {
  const row = (
    await c.query<{
      id: string
      version: number
      task: string
      team: string
      employee: string
      workspace: string
      owner: string
    }>(`SELECT r.id,r.version,r.task_id AS task,a.team_id AS team,a.employee_id AS employee,w.id AS workspace,w.owner_id AS owner
    FROM report_memory_triggers q JOIN work_report_versions r ON r.id=q.report_id JOIN work_assignments a ON a.task_id=r.task_id JOIN teams t ON t.id=a.team_id JOIN workspaces w ON w.id=t.workspace_id
    ORDER BY q.position LIMIT 1 FOR UPDATE OF q SKIP LOCKED`)
  ).rows[0]
  if (!row) return
  const owner = { userId: row.owner, workspace: { id: row.workspace } }
  await c.query('DELETE FROM report_memory_triggers WHERE report_id=$1', [row.id])
  const source = {
    kind: 'report',
    teamId: row.team,
    taskId: row.task,
    reportId: row.id,
    version: row.version,
  }
  try {
    await ctx.auxiliaryModels.submit(
      c,
      owner,
      'memory',
      {
        scope: { kind: 'employee', id: row.employee },
        contributorId: row.employee,
        sources: [source],
        trigger: 'accepted-report',
      },
      row.id,
    )
  } catch (e) {
    if (!(e instanceof HttpError && [403, 404, 409].includes(e.status))) throw e
  }
}
