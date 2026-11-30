import type { Context } from 'cordis'
import type { IncomingMessage } from 'node:http'
import { z } from 'zod'
import type { AttentionEntry } from '@teloa/protocol'
import { HttpError } from '../http/index.ts'
import type { Principal } from '../identity/index.ts'
import type { SubscriptionStore } from './store.ts'

/** A settled entry remains readable at its own address; dynamically computed handovers exist only while pending. */
async function readAttention(ctx: Context, owner: Principal, id?: string) {
  const source = id
    ? `(SELECT id,owner_id,workspace_id,source_kind,source_id,category,title,resolved_at,noticed_at
        FROM workbench_attention WHERE id=$3 AND owner_id=$1 AND workspace_id=$2
        UNION ALL SELECT id,owner_id,workspace_id,source_kind,source_id,category,title,resolved_at,NULL::timestamptz
        FROM attention_entries WHERE id=$3 AND owner_id=$1 AND workspace_id=$2
        AND source_kind IN ('tool-approval','work-report','project-milestone','project-adjustment','project-retrospective') AND resolved_at IS NOT NULL)`
    : 'workbench_attention'
  const { rows } = await ctx.database.pool.query<AttentionEntry>(
    `SELECT a.id,a.resolved_at AS "resolvedAt",a.source_kind AS "sourceKind",a.source_id AS "sourceId",a.category,a.title,
          COALESCE(a.noticed_at,r.created_at,u.created_at,m.created_at,project.updated_at,md.created_at,pa.created_at,pr.created_at,mat.created_at,source_update.created_at,intent.created_at,changes.created_at) AS "createdAt",source_chat.id AS "conversationId",h.id AS "handoffId",r.version AS "reportVersion",
          review_project.id AS "projectId",
          t.task_id AS "taskId",t.team_id AS "teamId",d.name AS "teamName",f.record_id AS "recordId",f.version_id AS "recordVersionId",f.id AS "factId"
          FROM ${source} a
          LEFT JOIN business_changes changes ON a.source_kind='record-change' AND changes.id=a.source_id
          LEFT JOIN projects project ON a.source_kind='project-leader' AND project.id=a.source_id AND project.workspace_id=a.workspace_id
          LEFT JOIN project_milestone_deliveries md ON a.source_kind='project-milestone' AND md.id=a.source_id
          LEFT JOIN project_adjustments pa ON a.source_kind='project-adjustment' AND pa.id=a.source_id
          LEFT JOIN project_retrospectives pr ON a.source_kind='project-retrospective' AND pr.id=a.source_id
          LEFT JOIN projects review_project ON review_project.id=COALESCE(md.project_id,pa.project_id,pr.project_id) AND review_project.workspace_id=a.workspace_id AND review_project.owner_id=a.owner_id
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
          WHERE a.owner_id=$1 AND a.workspace_id=$2
          ORDER BY "createdAt" DESC NULLS LAST,a.id`,
    id ? [owner.userId, owner.workspace.id, id] : [owner.userId, owner.workspace.id],
  )
  return rows
}

export function mountAttention(ctx: Context, store: SubscriptionStore) {
  async function ownerOf(request: IncomingMessage, url: URL) {
    const owner = await ctx.identity.require(request)
    if (url.searchParams.has('asEmployee')) throw new HttpError(403, 'owner_required')
    return owner
  }
  ctx.http.route(ctx, 'GET', '/workbench/attention/count', async ({ request, url }) => ({
    pending: await store.count(await ownerOf(request, url)),
  }))
  ctx.http.route(ctx, 'GET', '/workbench/attention', async ({ request, url }) => {
    const items = await readAttention(ctx, await ownerOf(request, url))
    return { pending: items.length, items }
  })
  ctx.http.route(ctx, 'GET', '/workbench/attention/:id', async ({ request, params, url }) => {
    const owner = await ownerOf(request, url)
    if (!z.uuid().safeParse(params.id).success) throw new HttpError(404, 'attention_missing')
    const [item] = await readAttention(ctx, owner, params.id!)
    if (!item) throw new HttpError(404, 'attention_missing')
    return item
  })
}
