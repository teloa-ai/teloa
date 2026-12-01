import type { Context } from 'cordis'
import { z } from 'zod'
import {
  conversationCapabilityObservation,
  type ConversationToolCall,
  type ConversationToolPage,
  type ProjectReceiptRef,
  type ToolActivity,
} from '@teloa/protocol'
import { HttpError } from '../http/index.ts'
import { messageRange, messageSequence } from './message-range.ts'
import { requireConversation } from './index.ts'

export function registerConversationToolActivity(ctx: Context) {
  ctx.http.route(
    ctx,
    'GET',
    '/conversations/:id/tool-activity',
    async ({ request, params, url }) => {
      const scope = await ctx.identity.require(request)
      if (url.searchParams.has('asEmployee')) throw new HttpError(403, 'owner_required')
      const id = params.id!
      await requireConversation(ctx.database.pool, scope, id)
      const { from, through } = messageRange(url)
      const after = url.searchParams.has('after')
        ? messageSequence(url.searchParams.get('after'))
        : '0'
      const { rows } = await ctx.database.pool.query<{
        cursor: string
        executionId: string
        messageId: string
        id: number
        group: number
        parent: number | null
        name: string
        category: ToolActivity['category']
        state: ToolActivity['state']
        observed: boolean | null
        projectReceipt: ProjectReceiptRef | null
      }>(
        `SELECT c.cursor::text, e.id AS "executionId",m.id AS "messageId",
          c.position AS id,c.group_start AS "group",c.parent_position AS parent,c.tool_name AS name,c.category,c.state,
          CASE WHEN c.tool_name='teloa_capabilities' AND c.category='tools' AND c.parent_position IS NULL AND EXISTS(
            SELECT 1 FROM execution_commands command WHERE command.execution_id=e.id
              AND command.first_dispatch IS NOT NULL AND command.payload @> '{"reportCapabilityObservation":true}'::jsonb
          ) THEN c.capability_observation IS NOT NULL END AS observed,
          CASE WHEN $7 AND c.project_receipt IS NOT NULL AND EXISTS(
            SELECT 1 FROM employee_dialogues ed WHERE ed.conversation_id=d.id AND ed.project_id IS NOT NULL
          ) THEN c.project_receipt END AS "projectReceipt"
       FROM directory_conversations d JOIN conversation_messages m ON m.conversation_id=d.id
       JOIN executions e ON e.input_id=m.id AND e.conversation_id=d.id AND e.id=m.execution_id
       JOIN conversation_tool_calls c ON c.execution_id=e.id
       WHERE d.id=$1 AND d.owner_id=$2 AND d.workspace_id=$3 AND e.task_id IS NULL AND m.role='user'
         AND m.sequence BETWEEN $4 AND $5 AND c.cursor>$6 ORDER BY c.cursor LIMIT 65`,
        [
          id,
          scope.userId,
          scope.workspace.id,
          from,
          through,
          after,
          url.searchParams.get('projectReceipts') === '1',
        ],
      )
      const page = rows.slice(0, 64)
      const items: ConversationToolCall[] = page.map(
        ({
          messageId,
          executionId,
          id,
          group,
          parent,
          name,
          category,
          state,
          observed,
          projectReceipt,
        }) => ({
          messageId,
          executionId,
          call: {
            id,
            group,
            ...(parent !== null && { parent }),
            name,
            category,
            state,
            ...(observed !== null && { hasCapabilityObservation: observed }),
            ...(projectReceipt !== null && { projectReceipt }),
          },
        }),
      )
      return {
        conversationId: id,
        items,
        next: page.length < rows.length ? page.at(-1)!.cursor : null,
      } satisfies ConversationToolPage
    },
  )
  ctx.http.route(
    ctx,
    'GET',
    '/conversations/:id/messages/:message/executions/:execution/tool-calls/:call/capabilities',
    async ({ request, params, url }) => {
      const scope = await ctx.identity.require(request)
      if (url.searchParams.has('asEmployee')) throw new HttpError(403, 'owner_required')
      const call = Number(params.call)
      if (
        ![params.id, params.message, params.execution].every(
          (value) => z.uuid().safeParse(value).success,
        ) ||
        !Number.isInteger(call) ||
        call < 1 ||
        call > 2147483647 ||
        String(call) !== params.call
      )
        throw new HttpError(404, 'capability_observation_unavailable')
      await requireConversation(ctx.database.pool, scope, params.id!)
      const { rows } = await ctx.database.pool.query(
        `SELECT d.id AS "conversationId",m.id AS "messageId",e.id AS "executionId",c.position AS "callId",c.capability_observation AS observation
         FROM directory_conversations d JOIN conversation_messages m ON m.conversation_id=d.id
         JOIN executions e ON e.conversation_id=d.id AND e.input_id=m.id AND e.id=m.execution_id
         JOIN conversation_tool_calls c ON c.execution_id=e.id
         WHERE d.id=$1 AND d.owner_id=$2 AND d.workspace_id=$3 AND m.role='user' AND m.id=$4 AND
           e.id=$5 AND e.task_id IS NULL AND c.position=$6 AND c.capability_observation IS NOT NULL
           AND NOT EXISTS(SELECT 1 FROM employee_dialogues ed WHERE ed.conversation_id=d.id)`,
        [params.id, scope.userId, scope.workspace.id, params.message, params.execution, call],
      )
      if (!rows.length) throw new HttpError(404, 'capability_observation_unavailable')
      return conversationCapabilityObservation.parse(rows[0])
    },
  )
}
