import type { Context } from 'cordis'
import {
  parseTaskCardCursor,
  type DialogueTaskCard,
  type DialogueTaskCardPage,
  type WorkQuotaWait,
} from '@teloa/protocol'
import { messageRange, requireConversation } from '../conversations/index.ts'
import { HttpError } from '../http/index.ts'
import { unsettledIssuedTurns } from '../work-queue/index.ts'
import { waitingWorkQuotas } from '../work-quotas/index.ts'

function assignmentAction(
  state: string,
  unresolved: string | null,
): NonNullable<DialogueTaskCard['assignmentAction']> {
  if (unresolved) return { kind: 'reconcile', executionId: unresolved }
  if (state === 'paused' || state === 'blocked') return { kind: 'resume' }
  if (['pending', 'queued', 'running'].includes(state)) return { kind: 'pause' }
  return { kind: 'none' }
}

/** Only persisted assignment links and accepted operations can attach a task card to a message. */
export function registerMessageTaskCards(ctx: Context) {
  ctx.http.route(
    ctx,
    'GET',
    '/conversations/:id/task-cards',
    async ({ request, params, url }): Promise<DialogueTaskCardPage> => {
      const owner = await ctx.identity.require(request)
      if (url.searchParams.has('asEmployee')) throw new HttpError(403, 'owner_required')
      const scope = url.searchParams.get('scope')
      if (
        scope !== null &&
        (scope !== 'conversation' ||
          url.searchParams.has('from') ||
          url.searchParams.has('through'))
      )
        throw new HttpError(400, 'invalid_conversation_task_scope')
      const range = scope === 'conversation' ? null : messageRange(url)
      const token = url.searchParams.get('after'),
        after = token === null ? null : parseTaskCardCursor(token)
      if (token !== null && !after) throw new HttpError(400, 'invalid_conversation_task_cursor')
      const id = params.id!
      await requireConversation(ctx.database.pool, owner, id)
      const { rows } = await ctx.database.pool.query<
        Omit<DialogueTaskCard, 'quotaWait' | 'assignmentAction' | 'latestReport'> & {
          quotaWait: WorkQuotaWait | null
          isAssignment: boolean
          unresolved: string | null
          latestReport: NonNullable<DialogueTaskCard['latestReport']> | null
        }
      >(
        `WITH messages AS (
          SELECT m.id FROM conversation_messages m JOIN conversations c ON c.id=m.conversation_id
          WHERE c.id=$1 AND c.owner_id=$2 AND c.workspace_id=$3
          AND ($4::bigint IS NULL OR m.sequence BETWEEN $4 AND $5)
        ), links AS (
          SELECT m.id AS message_id,s.task_id FROM messages m JOIN conversation_task_sources s ON s.message_id=m.id AND s.workspace_id=$3
          UNION
          SELECT m.id,e.task_id FROM messages m JOIN executions e ON e.input_id=m.id AND e.conversation_id=$1 AND e.continuation_of IS NULL
          JOIN work_operations o ON o.execution_id=e.id WHERE e.task_id IS NOT NULL
        )
        SELECT t.id,l.message_id AS "messageId",t.team_id AS "teamId",d.name AS "teamName",t.title,t.state,
          p.name AS "employeeName",COALESCE(a.owner_handles,false) AS "ownerHandles",left(b.goal,320) AS goal,t.created_at AS "createdAt",
          a.task_id IS NOT NULL AS "isAssignment",
          CASE WHEN edition.id IS NOT NULL THEN jsonb_build_object(
            'id',edition.id,'version',edition.version,'status',edition.status) END AS "latestReport",
          (SELECT u.id FROM (${unsettledIssuedTurns}) u WHERE u.task_id=t.id
            AND t.state IN ('paused','blocked') AND NOT a.owner_handles
            AND u.purpose=CASE WHEN edition.status='submitted' THEN 'review' ELSE 'submit' END
            AND u.base_version=COALESCE(edition.version,0)
            ORDER BY u.issued_at DESC,u.id DESC LIMIT 1) AS unresolved,
          (SELECT q.notice FROM (${waitingWorkQuotas}) q WHERE q.task_id=t.id AND q.workspace_id=d.workspace_id
           ORDER BY q.created_at DESC,q.id DESC LIMIT 1) AS "quotaWait"
        FROM links l JOIN work_tasks t ON t.id=l.task_id
        JOIN visible_teams d ON d.id=t.team_id AND d.workspace_id=$3
        LEFT JOIN work_assignments a ON a.task_id=t.id LEFT JOIN work_briefs b ON b.id=a.brief_id AND b.team_id=d.id
        LEFT JOIN LATERAL (SELECT r.id,r.status,r.version FROM work_report_versions r
          WHERE r.task_id=a.task_id ORDER BY r.version DESC LIMIT 1) edition ON true
        LEFT JOIN team_employees p ON p.id=a.employee_id AND p.team_id=d.id
        WHERE ($6::uuid IS NULL OR (t.id,l.message_id)>($6::uuid,$7::uuid))
        ORDER BY t.id,l.message_id LIMIT 65`,
        [
          id,
          owner.userId,
          owner.workspace.id,
          range?.from ?? null,
          range?.through ?? null,
          after?.[0] ?? null,
          after?.[1] ?? null,
        ],
      )
      const items = rows
        .slice(0, 64)
        .map(({ quotaWait, isAssignment, unresolved, latestReport, ...card }) => ({
          ...card,
          ...(quotaWait && { quotaWait }),
          ...(latestReport && { latestReport }),
          ...(isAssignment && { assignmentAction: assignmentAction(card.state, unresolved) }),
        }))
      const last = items.at(-1)
      return {
        conversationId: id,
        items,
        next: rows.length > 64 && last ? last.id + '.' + last.messageId : null,
      }
    },
  )
}
