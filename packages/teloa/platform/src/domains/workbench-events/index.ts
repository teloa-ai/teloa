import type { ServerResponse } from 'node:http'
import type { Context } from 'cordis'
import {
  workbenchSubscriptionInput,
  workbenchSubscriptionId,
  type WorkbenchNotice,
} from '@teloa/protocol'
import { HttpError, jsonBody } from '../http/index.ts'
import type { Principal } from '../identity/index.ts'
import type { ExecutionUpdate } from '../executions/index.ts'
import { SubscriptionStore, cursorOf, positionOf } from './store.ts'

const maxPending = 192 * 1024
type TextNotice = Extract<WorkbenchNotice, { type: 'text' }>
function event(response: ServerResponse, notice: WorkbenchNotice) {
  if (response.destroyed || response.writableEnded) return
  // Persistent positions are scoped to this subscription. Previews never change Last-Event-ID.
  const cursor = notice.type === 'change' ? 'id: ' + notice.cursor + '\n' : ''
  response.write(cursor + 'event: ' + notice.type + '\ndata: ' + JSON.stringify(notice) + '\n\n')
}
function open(response: ServerResponse) {
  response.writeHead(200, {
    'content-type': 'text/event-stream; charset=utf-8',
    'cache-control': 'no-store, no-transform',
    'x-accel-buffering': 'no',
  })
  response.flushHeaders()
  response.write(': Teloa workbench\n\n')
}

class WorkbenchStream {
  private after: string
  private pending: TextNotice[] = []
  private pendingBytes = 0
  private timer: NodeJS.Timeout | undefined
  private interval?: NodeJS.Timeout
  private busy = false
  private again = false
  private ended = false
  private lastPulse = Date.now()
  private lastRenew = Date.now()
  private readonly updates: Context['executions']['updates']
  private readonly store: SubscriptionStore
  private readonly scope: Principal
  private readonly subscriptionId: string
  private readonly topics: Set<string>
  private readonly response: ServerResponse
  private readonly onClose: () => void
  constructor(
    updates: Context['executions']['updates'],
    store: SubscriptionStore,
    scope: Principal,
    subscriptionId: string,
    after: string,
    topics: Set<string>,
    response: ServerResponse,
    onClose: () => void,
  ) {
    this.updates = updates
    this.store = store
    this.scope = scope
    this.subscriptionId = subscriptionId
    this.topics = topics
    this.response = response
    this.onClose = onClose
    this.after = after
  }
  start() {
    open(this.response)
    this.response.once('close', this.close)
    this.updates.on('update', this.onExecution)
    this.interval = setInterval(this.schedule, 1000).unref()
    this.schedule()
  }
  private onExecution = (source: ExecutionUpdate) => {
    if (
      this.ended ||
      source.userId !== this.scope.userId ||
      source.workspaceId !== this.scope.workspace.id ||
      !this.topics.has(source.conversationId)
    )
      return
    const update = source.update
    if ('type' in update && update.type === 'messageDelta') {
      const bytes = Buffer.byteLength(update.text) + 128
      if (this.pendingBytes + bytes <= maxPending) {
        this.pending.push({
          type: 'text',
          conversationId: source.conversationId,
          executionId: source.executionId,
          messageId: update.messageId,
          text: update.text,
          ...(update.reset ? { reset: true } : {}),
        })
        this.pendingBytes += bytes
      }
    }
    this.schedule()
  }
  private schedule = () => {
    if (this.ended || this.timer) return
    if (this.busy) {
      this.again = true
      return
    }
    this.timer = setTimeout(() => {
      this.timer = undefined
      void this.flush()
    }, 12).unref()
  }
  private async flush() {
    this.busy = true
    const preview = this.pending
    this.pending = []
    this.pendingBytes = 0
    try {
      const now = Date.now()
      const renew = now - this.lastRenew > 60_000
      const batch = await this.store.read(this.scope, this.subscriptionId, this.after, renew)
      if (this.ended) return
      if (renew) this.lastRenew = now
      // Close an overfull socket. EventSource reconnects using the last event that actually reached the browser.
      if (this.response.writableLength > maxPending) {
        this.close()
        return
      }
      for (const item of preview) {
        if (this.response.writableLength > maxPending) break
        event(this.response, item)
      }
      for (const item of batch.changes) {
        if (this.response.writableLength > maxPending) {
          this.close()
          return
        }
        const previousCursor = cursorOf(this.subscriptionId, this.after)
        this.after = item.revision
        event(this.response, {
          type: 'change',
          change: item.change,
          previousCursor,
          cursor: cursorOf(this.subscriptionId, this.after),
        })
      }
      if (batch.changes.length === 128) this.again = true
      if (now - this.lastPulse > 15_000) {
        this.response.write(': keepalive\n\n')
        this.lastPulse = now
      }
    } catch (error) {
      if (error instanceof HttpError && !this.ended) {
        const reason =
          error.status === 409
            ? 'cursor_expired'
            : error.status === 404
              ? 'subscription_expired'
              : 'access_changed'
        event(this.response, { type: 'reset', reason })
      }
      this.close()
    } finally {
      this.busy = false
      if (this.again) {
        this.again = false
        this.schedule()
      }
    }
  }
  close = () => {
    if (this.ended) return
    this.ended = true
    clearTimeout(this.timer)
    clearInterval(this.interval)
    this.updates.off('update', this.onExecution)
    this.response.off('close', this.close)
    if (!this.response.writableEnded && !this.response.destroyed) this.response.end()
    this.onClose()
  }
}
export const workbenchEventsPlugin = {
  inject: ['http', 'database', 'identity', 'executions'],
  apply(ctx: Context) {
    const store = new SubscriptionStore(ctx.database)
    const active = new Set<WorkbenchStream>()
    const updates = ctx.executions.updates
    let disposed = false
    ctx.http.route(ctx, 'GET', '/workbench/attention/count', async ({ request }) => ({
      pending: await store.count(await ctx.identity.require(request)),
    }))
    ctx.http.route(ctx, 'GET', '/workbench/attention', async ({ request }) => {
      const scope = await ctx.identity.require(request)
      const result = await ctx.database.pool.query(
        `SELECT a.id,a.source_kind AS "sourceKind",a.source_id AS "sourceId",a.category,a.title,
          COALESCE(a.noticed_at,r.created_at,u.created_at,m.created_at,project.updated_at,mat.created_at,source_update.created_at,intent.created_at,changes.created_at) AS "createdAt",source_chat.id AS "conversationId",h.id AS "handoffId",r.version AS "reportVersion",
          t.task_id AS "taskId",t.team_id AS "teamId",d.name AS "teamName",f.record_id AS "recordId",f.version_id AS "recordVersionId",f.id AS "factId"
          FROM workbench_attention a
          LEFT JOIN business_changes changes ON a.source_kind='record-change' AND changes.id=a.source_id
          LEFT JOIN projects project ON a.source_kind='project-leader' AND project.id=a.source_id AND project.workspace_id=a.workspace_id
          LEFT JOIN work_handoff_material_waits mat ON a.source_kind='handoff-material' AND mat.handoff_id=a.source_id
          LEFT JOIN work_handoff_source_updates source_update ON a.source_kind='handoff-source' AND source_update.id=a.source_id
          LEFT JOIN work_handoff_intents intent ON intent.turn_id=a.source_id AND intent.workspace_id=a.workspace_id AND a.source_kind='employee-handoff'
          LEFT JOIN work_handoffs h ON h.id=COALESCE(mat.handoff_id,source_update.handoff_id) AND h.workspace_id=a.workspace_id
          LEFT JOIN work_report_versions r ON a.source_kind='work-report' AND r.id=a.source_id
          LEFT JOIN work_turns u ON a.source_kind='work-quota' AND u.id=a.source_id
          LEFT JOIN work_approvals p ON a.source_kind='tool-approval' AND p.id=a.source_id
          LEFT JOIN work_operations o ON o.id=p.operation_id LEFT JOIN executions e ON e.id=o.execution_id
          LEFT JOIN directory_conversations source_chat ON source_chat.id=e.conversation_id AND source_chat.owner_id=a.owner_id AND source_chat.workspace_id=a.workspace_id
          LEFT JOIN conversation_messages m ON m.id=e.input_id
          LEFT JOIN work_assignments t ON t.task_id=COALESCE(r.task_id,u.task_id,e.task_id,h.source_task,intent.source_task,changes.task_id,CASE WHEN a.source_kind='task-assignee' THEN a.source_id END)
          LEFT JOIN visible_teams d ON d.id=t.team_id AND d.workspace_id=a.workspace_id
          LEFT JOIN business_source_facts f ON f.id=COALESCE(r.basis,t.first_fact) AND f.team_id=d.id
          WHERE a.owner_id=$1 AND a.workspace_id=$2 AND a.resolved_at IS NULL
          ORDER BY "createdAt" DESC NULLS LAST,a.id`,
        [scope.userId, scope.workspace.id],
      )
      return { pending: result.rows.length, items: result.rows }
    })
    ctx.on('dispose', () => {
      disposed = true
      for (const stream of active) stream.close()
    })
    ctx.http.route(ctx, 'POST', '/workbench/subscriptions', async ({ request }) => {
      const scope = await ctx.identity.require(request)
      const input = workbenchSubscriptionInput.safeParse(await jsonBody(request))
      if (!input.success) throw new HttpError(400, 'invalid_subscription')
      return store.create(scope, [...new Set(input.data.conversations)])
    })
    ctx.http.route(ctx, 'DELETE', '/workbench/subscriptions/:id', async ({ request, params }) => {
      const scope = await ctx.identity.require(request)
      if (!workbenchSubscriptionId.safeParse(params.id).success)
        throw new HttpError(400, 'invalid_subscription')
      await store.drop(scope, params.id!)
      return { released: true }
    })
    ctx.http.route(ctx, 'GET', '/workbench/events', async ({ request, response, url }) => {
      const scope = await ctx.identity.require(request)
      const subscriptionId = url.searchParams.get('subscription') ?? ''
      if (!workbenchSubscriptionId.safeParse(subscriptionId).success)
        throw new HttpError(400, 'invalid_subscription')
      const resume = request.headers['last-event-id'] ?? url.searchParams.get('cursor')
      if (typeof resume !== 'string') throw new HttpError(400, 'invalid_subscription_cursor')
      const after = positionOf(subscriptionId, resume)
      let current
      try {
        current = await store.read(scope, subscriptionId, after)
      } catch (error) {
        if (!(error instanceof HttpError) || error.status !== 409) throw error
        open(response)
        event(response, { type: 'reset', reason: 'cursor_expired' })
        response.end()
        return
      }
      if (response.destroyed) return
      if (disposed) {
        response.end()
        return
      }
      const stream = new WorkbenchStream(
        updates,
        store,
        scope,
        subscriptionId,
        after,
        new Set(current.topics),
        response,
        () => active.delete(stream),
      )
      active.add(stream)
      stream.start()
    })
  },
}
