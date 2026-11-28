import type { Context } from 'cordis'
import {
  materialId,
  parseDialogueCardCursor,
  type DialogueMaterialEditCard,
  type DialogueMaterialEditPage,
} from '@teloa/protocol'
import { messageRange, requireConversation } from '../conversations/index.ts'
import { HttpError } from '../http/index.ts'

// A team edition records the employee and turn on the same write that saved its content.
const readableEdits = `
  SELECT c.id AS "conversationId", m.id AS "messageId", x.id AS "executionId",
         p.id AS "employeeId", t.id AS "teamId", v.document_id AS "documentId", v.version, v.title, v.digest,
         (SELECT min(tc.position) FROM conversation_tool_calls tc
           WHERE tc.execution_id=x.id AND tc.state='succeeded' AND tc.saved_material=
             jsonb_build_object('documentId',v.document_id,'version',v.version,'digest',v.digest)
           HAVING count(*)=1) AS "toolPosition"
  FROM conversations c
  JOIN employee_dialogues d ON d.conversation_id=c.id
  JOIN team_employees p ON p.id=d.employee_id AND p.status='active'
  JOIN visible_teams t ON t.id=p.team_id AND t.workspace_id=c.workspace_id AND NOT t.is_example
  JOIN conversation_messages m ON m.conversation_id=c.id AND m.role='assistant'
  JOIN executions x ON x.id=m.execution_id AND x.reply_id=m.id AND x.conversation_id=c.id AND x.task_id IS NULL
  JOIN employee_dialogue_inputs issued ON issued.execution_id=x.id AND issued.material_edit
  JOIN material_employee_grants g ON g.employee_id=p.id AND g.team_id=t.id AND g.access IN ('read','edit')
  JOIN material_team_uses u ON u.team_id=t.id AND u.document_id=g.document_id AND u.active
  JOIN material_documents doc ON doc.id=u.document_id AND doc.owner_id=c.owner_id AND doc.workspace_id=c.workspace_id
  JOIN material_versions v ON v.document_id=doc.id AND v.version=u.local_version AND v.team_id=t.id
    AND v.author->>'kind'='employee' AND v.author->>'id'=p.id::text AND v.author->>'turnId'=x.id::text
  WHERE c.id=$1 AND c.workspace_id=$2 AND c.owner_id=$3 AND NOT c.is_side
    AND (d.project_id IS NULL OR EXISTS (
      SELECT 1 FROM projects project JOIN project_members member ON member.project_id=project.id
      WHERE project.id=d.project_id AND project.workspace_id=c.workspace_id AND project.owner_id=c.owner_id
        AND project.state<>'archived' AND member.employee_id=p.id
        AND (issued.project_membership_id IS NULL OR issued.project_membership_id=member.membership_id)))`

export function registerDialogueMaterialEdits(ctx: Context) {
  ctx.http.route(
    ctx,
    'GET',
    '/conversations/:id/material-edits',
    async ({ request, params, url }): Promise<DialogueMaterialEditPage> => {
      const owner = await ctx.identity.require(request)
      if (url.searchParams.has('asEmployee')) throw new HttpError(403, 'owner_session_required')
      const id = params.id!
      const { from, through } = messageRange(url)
      const cursor = url.searchParams.get('after')
      const after = cursor === null ? null : parseDialogueCardCursor(cursor)
      if (cursor !== null && !after) throw new HttpError(400, 'invalid_material_card_cursor')
      await requireConversation(ctx.database.pool, owner, id)
      const { rows } = await ctx.database.pool.query<DialogueMaterialEditCard>(
        readableEdits +
          `
          AND m.sequence BETWEEN $4 AND $5
          AND ($6::uuid IS NULL OR (v.document_id,m.id)>($6::uuid,$7::uuid))
          ORDER BY v.document_id,m.id LIMIT 65`,
        [
          id,
          owner.workspace.id,
          owner.userId,
          from,
          through,
          after?.[0] ?? null,
          after?.[1] ?? null,
        ],
      )
      const items = rows.slice(0, 64)
      const last = items.at(-1)
      return {
        conversationId: id,
        items,
        next: rows.length > items.length && last ? last.documentId + '.' + last.messageId : null,
      }
    },
  )
  ctx.http.route(
    ctx,
    'GET',
    '/conversations/:id/messages/:message/material-edits/:document/versions/:version',
    async ({ request, params, url }) => {
      const owner = await ctx.identity.require(request)
      if (url.searchParams.has('asEmployee')) throw new HttpError(403, 'owner_session_required')
      const version = Number(params.version)
      if (
        !materialId.safeParse(params.message).success ||
        !materialId.safeParse(params.document).success ||
        !Number.isInteger(version) ||
        version < 1 ||
        version > 2147483647 ||
        String(version) !== params.version
      )
        throw new HttpError(404, 'dialogue_material_edit_unavailable')
      return ctx.database.transaction(async (client) => {
        await requireConversation(client, owner, params.id!)
        const { rows } = await client.query<DialogueMaterialEditCard>(
          readableEdits + ' AND m.id=$4 AND v.document_id=$5 AND v.version=$6',
          [params.id, owner.workspace.id, owner.userId, params.message, params.document, version],
        )
        const card = rows[0]
        if (!card) throw new HttpError(404, 'dialogue_material_edit_unavailable')
        const { body, bytes } = await ctx.materials.content(
          await ctx.materials.version(client, card.documentId, card.version),
        )
        return { card, body, bytes }
      })
    },
  )
}
