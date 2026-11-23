import { createHmac, randomUUID } from 'node:crypto'
import type { Context } from 'cordis'
import type { TeamScope } from '../teams/index.ts'
import { HttpError } from '../http/index.ts'
import type { ExternalWorks } from './works.ts'

const retryIntervals = [1000, 5000, 30000, 120000]
export class CallerNotifications {
  private readonly stop = new AbortController()
  private active: Promise<void> | undefined
  constructor(
    private readonly ctx: Context,
    private readonly works: ExternalWorks,
  ) {}
  tick() {
    if (this.stop.signal.aborted || !this.ctx.database.ready || this.active) return
    this.active = this.deliver()
      .catch(() => {})
      .finally(() => {
        this.active = undefined
      })
  }
  async close() {
    this.stop.abort()
    await this.active
  }
  private async deliver() {
    const claim = await this.ctx.database.transaction(async (client) => {
      const row = (
        await client.query<{
          event: string
          work: string
          caller: string
          workspace: string
          owner: string
          revision: number
          attempts: number
          url: string
          credential: string
          active: boolean
        }>(`SELECT n.event_id AS event,n.attempts,e.work_id AS work,e.revision,c.id AS caller,
        c.workspace_id AS workspace,s.owner_id AS owner,c.webhook_url AS url,c.signing_credential AS credential,
        (c.revoked_at IS NULL AND c.expires_at>clock_timestamp()) AS active
        FROM employee_api_notifications n JOIN employee_api_events e ON e.id=n.event_id JOIN employee_api_works w ON w.id=e.work_id
        JOIN employee_api_callers c ON c.id=w.caller_id JOIN workspaces s ON s.id=c.workspace_id
        WHERE n.state='pending' AND n.next_at<=clock_timestamp() AND (n.lease_until IS NULL OR n.lease_until<=clock_timestamp()) ORDER BY n.next_at,n.event_id
        LIMIT 1 FOR UPDATE OF n SKIP LOCKED FOR SHARE OF c SKIP LOCKED`)
      ).rows[0]
      if (!row) return
      if (!row.active) {
        await client.query(
          "UPDATE employee_api_notifications SET state='cancelled',updated_at=clock_timestamp() WHERE event_id=$1",
          [row.event],
        )
        return
      }
      const scope = { userId: row.owner, workspace: { id: row.workspace } },
        body = JSON.stringify(
          await this.works.notification(client, row.caller, row.work, row.revision),
        ),
        timestamp = Math.floor(Date.now() / 1000).toString()
      let signature: string | null = null
      try {
        signature = await this.ctx.credentials.useWebhookKey(
          client,
          scope,
          row.credential,
          async (key) =>
            createHmac('sha256', key)
              .update(timestamp + '.' + body)
              .digest('hex'),
        )
      } catch (error) {
        if (!(error instanceof HttpError)) throw error
      }
      const lease = randomUUID()
      await client.query(
        "UPDATE employee_api_notifications SET attempts=attempts+1,lease=$2,lease_until=clock_timestamp()+interval '30 seconds',updated_at=clock_timestamp() WHERE event_id=$1",
        [row.event, lease],
      )
      return {
        event: row.event,
        url: row.url,
        attempts: row.attempts + 1,
        lease,
        body,
        timestamp,
        signature,
      }
    })
    if (!claim) return
    let status: number | null = null
    if (claim.signature && !this.stop.signal.aborted)
      try {
        // A slow receiver must never hold a database connection, a caller lock or a work lease.
        const response = await fetch(claim.url, {
          method: 'POST',
          redirect: 'manual',
          signal: AbortSignal.any([this.stop.signal, AbortSignal.timeout(10000)]),
          headers: {
            'content-type': 'application/cloudevents+json',
            'teloa-webhook-id': claim.event,
            'teloa-webhook-timestamp': claim.timestamp,
            'teloa-webhook-signature': 'v1=' + claim.signature,
          },
          body: claim.body,
        })
        status = response.status
        await response.body?.cancel()
      } catch {
        /* A receiver may have processed this event before the connection was lost. */
      }
    const success = status !== null && status >= 200 && status < 300
    await this.ctx.database.pool.query(
      `UPDATE employee_api_notifications SET state=$3,last_status=$4,lease=NULL,lease_until=NULL,
      next_at=clock_timestamp()+$5::int*interval '1 millisecond',updated_at=clock_timestamp() WHERE event_id=$1 AND lease=$2`,
      [
        claim.event,
        claim.lease,
        success
          ? 'delivered'
          : !this.stop.signal.aborted && claim.attempts > retryIntervals.length
            ? 'failed'
            : 'pending',
        status,
        retryIntervals[claim.attempts - 1] ?? 0,
      ],
    )
  }
  async list(scope: TeamScope, caller: string) {
    return (
      await this.ctx.database.pool.query(
        `SELECT n.event_id AS "eventId",n.state,n.attempts,n.updated_at AS "updatedAt",n.last_status AS "lastStatus",n.next_at AS "nextAt"
      FROM employee_api_notifications n JOIN employee_api_events e ON e.id=n.event_id JOIN employee_api_works w ON w.id=e.work_id
      JOIN employee_api_callers c ON c.id=w.caller_id WHERE c.workspace_id=$1 AND c.id::text=$2 ORDER BY n.updated_at DESC,n.event_id LIMIT 100`,
        [scope.workspace.id, caller],
      )
    ).rows
  }
  async retry(scope: TeamScope, caller: string, event: string) {
    const row = await this.ctx.database.pool.query(
      `UPDATE employee_api_notifications n SET state='pending',attempts=0,next_at=clock_timestamp(),updated_at=clock_timestamp()
      FROM employee_api_events e JOIN employee_api_works w ON w.id=e.work_id JOIN employee_api_callers c ON c.id=w.caller_id
      WHERE n.event_id=e.id AND n.state='failed' AND n.event_id::text=$1 AND c.id::text=$2 AND c.workspace_id=$3 AND c.revoked_at IS NULL AND c.expires_at>clock_timestamp()`,
      [event, caller, scope.workspace.id],
    )
    if (!row.rowCount) throw new HttpError(409, 'notification_not_retryable')
    return { retried: true }
  }
}
