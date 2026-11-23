import type { Context } from 'cordis'
import type { PoolClient } from 'pg'
import { z } from 'zod'
import {
  diagnosticCopySchema,
  diagnosticRow,
  diagnosticState,
  diagnosticEventType,
  type DiagnosticRow,
  type DiagnosticSelection,
  type DiagnosticIssue,
} from '@teloa/protocol'
import { protocolVersion } from '@teloa/protocol/node'
import { requireConversation } from '../conversations/index.ts'
import { deploymentRelease } from '../deployment/index.ts'
import { HttpError } from '../http/index.ts'
import type { TeamScope } from '../teams/index.ts'

const maxExecutions = 100,
  maxEvents = 1200
const bounds = z.strictObject({
  from: z.iso.datetime({ offset: true }).optional(),
  until: z.iso.datetime({ offset: true }).optional(),
})
type Execution = Extract<DiagnosticRow, { kind: 'execution' }>
type Event = Extract<DiagnosticRow, { kind: 'event' }>
type Run = Omit<Execution, 'kind' | 'nodeConnection' | 'requestedAt' | 'firstDispatchAt'> & {
  revoked: boolean
  requestedAt: Date
  firstDispatchAt: Date | null
}

async function conversationOf(c: PoolClient, owner: TeamScope, selection: DiagnosticSelection) {
  if ('conversationId' in selection) {
    await requireConversation(c, owner, selection.conversationId)
    return selection.conversationId
  }
  const row = (
    await c.query<{ id: string }>(
      `SELECT v.id FROM executions e JOIN main_conversations v ON v.id=e.conversation_id
    WHERE e.id=$1 AND v.workspace_id=$2 AND v.owner_id=$3`,
      [selection.executionId, owner.workspace.id, owner.userId],
    )
  ).rows[0]
  if (!row) throw new HttpError(404, 'execution_not_found')
  return row.id
}
async function report(
  c: PoolClient,
  owner: TeamScope,
  selection: DiagnosticSelection,
  range: z.infer<typeof bounds>,
  online: (id: string) => boolean,
) {
  // The watermark, execution states and rows must describe the same committed snapshot.
  await c.query('SET TRANSACTION ISOLATION LEVEL REPEATABLE READ, READ ONLY')
  const conversationId = await conversationOf(c, owner, selection),
    executionId = 'executionId' in selection ? selection.executionId : null
  const from = range.from ? new Date(range.from).toISOString() : null,
    until = range.until ? new Date(range.until).toISOString() : null
  const rows: DiagnosticRow[] = [
    {
      kind: 'manifest',
      schema: diagnosticCopySchema,
      source: 'platform-confirmed',
      generatedAt: new Date().toISOString(),
      platformVersion: deploymentRelease.version,
      protocolVersion,
      conversationId,
      executionId,
      from,
      until,
    },
  ]
  const reasons = new Set<DiagnosticIssue>()
  const runs = (
    await c.query<Run>(
      `SELECT e.id,e.task_id AS "taskId",e.node_id AS "nodeId",n.environment_id AS "environmentId",
    n.revoked_at IS NOT NULL AS revoked,m.created_at AS "requestedAt",first.sent AS "firstDispatchAt",e.through_seq::float8 AS "confirmedThrough",
    e.engine_session_id IS NOT NULL AS "hasEngineSession",
    EXISTS(SELECT 1 FROM execution_events x WHERE x.execution_id=e.id AND x.seq>e.through_seq) AS "hasLaterEvents",
    CASE WHEN e.state=ANY($5::text[]) THEN e.state ELSE 'unknown' END AS state,
    CASE WHEN e.review_reason='node_history_unavailable' THEN 'historyUnavailable'
      WHEN e.review_reason='connection_lost_after_permit' THEN 'operationUnverified'
      WHEN e.state='needs-review' THEN 'needsReview' WHEN e.state='failed' THEN 'executionFailed' END AS issue
    FROM executions e JOIN conversation_messages m ON m.id=e.input_id AND m.conversation_id=e.conversation_id
    JOIN node_bindings n ON n.node_id=e.node_id
    LEFT JOIN LATERAL(SELECT min(first_dispatch) AS sent FROM execution_commands WHERE execution_id=e.id) first ON true
    WHERE e.conversation_id=$1 AND ($2::uuid IS NULL OR e.id=$2) AND ($3::timestamptz IS NULL OR m.created_at >= $3)
      AND ($4::timestamptz IS NULL OR m.created_at < $4)
    ORDER BY m.sequence DESC LIMIT $6`,
      [conversationId, executionId, from, until, diagnosticState.options, maxExecutions + 1],
    )
  ).rows
  if (runs.length > maxExecutions) {
    runs.pop()
    reasons.add('executionLimit')
  }
  for (const { revoked, requestedAt, firstDispatchAt, ...run } of runs) {
    const nodeConnection = revoked ? 'revoked' : online(run.nodeId) ? 'online' : 'offline'
    if (run.hasLaterEvents) reasons.add('eventGap')
    if (run.state === 'needs-review') reasons.add('needsReview')
    else if (run.state === 'unknown') reasons.add('unknownRecord')
    else if (!['completed', 'failed', 'cancelled'].includes(run.state))
      reasons.add(nodeConnection === 'online' ? 'inFlight' : 'awaitingNode')
    rows.push({
      kind: 'execution',
      ...run,
      nodeConnection,
      requestedAt: requestedAt.toISOString(),
      firstDispatchAt: firstDispatchAt?.toISOString() ?? null,
    })
  }
  // Project only allowlisted metadata. In particular, never read referenced files to describe their events.
  const events = (
    await c.query<Omit<Event, 'kind'>>(
      `SELECT x.execution_id AS "executionId",x.id,x.seq::float8 AS sequence,
    CASE WHEN x.payload#>>'{data,kind}'=ANY($2::text[]) THEN x.payload#>>'{data,kind}' ELSE 'unknown' END AS type
    FROM unnest($1::uuid[]) WITH ORDINALITY chosen(id,pos) JOIN executions e ON e.id=chosen.id
    JOIN execution_events x ON x.execution_id=e.id AND x.seq<=e.through_seq ORDER BY chosen.pos,x.seq LIMIT $3`,
      [runs.map((r) => r.id), diagnosticEventType.options, maxEvents + 1],
    )
  ).rows
  if (events.length > maxEvents) {
    events.pop()
    reasons.add('eventLimit')
  }
  for (const event of events) {
    if (event.type === 'unknown') reasons.add('unknownRecord')
    rows.push({ kind: 'event', ...event })
  }
  rows.push({
    kind: 'summary',
    schema: diagnosticCopySchema,
    executions: runs.length,
    events: events.length,
    complete: reasons.size === 0,
    truncated: reasons.has('eventLimit') || reasons.has('executionLimit'),
    reasons: [...reasons],
  })
  return rows.map((row) => JSON.stringify(diagnosticRow.parse(row))).join('\n') + '\n'
}

export const diagnosticCopiesPlugin = {
  inject: {
    http: { required: true },
    database: { required: true },
    identity: { required: true },
    nodes: { required: false },
  },
  apply(ctx: Context) {
    for (const subject of ['conversations', 'executions'] as const) {
      ctx.http.route(
        ctx,
        'GET',
        '/' + subject + '/:id/diagnostic',
        async ({ request, response, url, params }) => {
          const owner = await ctx.identity.require(request)
          if (url.searchParams.has('asEmployee')) throw new HttpError(403, 'owner_session_required')
          if (!z.uuid().safeParse(params.id).success) throw new HttpError(404, 'diagnostic_missing')
          const range = bounds.safeParse(Object.fromEntries(url.searchParams))
          if (
            !range.success ||
            [...url.searchParams.keys()].some((k) => url.searchParams.getAll(k).length !== 1) ||
            (range.data.from &&
              range.data.until &&
              Date.parse(range.data.from) >= Date.parse(range.data.until))
          )
            throw new HttpError(422, 'invalid_diagnostic_range')
          if (subject === 'executions' && (range.data.from || range.data.until))
            throw new HttpError(422, 'invalid_diagnostic_range')
          const selection =
            subject === 'executions' ? { executionId: params.id! } : { conversationId: params.id! }
          const body = await ctx.database.transaction((c) =>
            report(c, owner, selection, range.data, (id) => ctx.nodes?.online(id) ?? false),
          )
          response.writeHead(200, {
            'content-type': 'application/x-ndjson; charset=utf-8',
            'content-length': Buffer.byteLength(body),
            'cache-control': 'no-store',
            'x-content-type-options': 'nosniff',
            'content-disposition':
              'attachment; filename="teloa-diagnostic-' + params.id + '.ndjson"',
          })
          response.end(body)
        },
      )
    }
  },
}
