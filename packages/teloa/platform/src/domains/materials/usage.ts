import type { PoolClient } from 'pg'
import { z } from 'zod'
import type { MaterialUsage, WorkDirectoryPage } from '@teloa/protocol'
import { HttpError } from '../http/index.ts'
import type { TeamScope } from '../teams/index.ts'
import type { MaterialStore } from './store.ts'

const query = z.strictObject({
  section: z.enum(['conversations', 'work']),
  cursor: z.string().max(220).optional(),
  limit: z.coerce.number().int().min(1).max(100).default(20),
})

// One original reply per conversation and edition. Multiple delivered passages in one reply
// lead to the same source drawer, which independently checks whether they are still readable.
const conversationUses = `
  SELECT DISTINCT ON (s.conversation_id,s.version) 'conversation' AS kind,s.conversation_id AS target,
         c.title,s.version,jsonb_build_object('messageId',s.message_id,'sourceId',s.id) AS details
  FROM visible_dialogue_material_sources s JOIN original v ON v.version=s.version
  JOIN conversation_directory_titles c ON c.id=s.conversation_id AND c.owner_id=s.owner_id AND c.workspace_id=s.workspace_id
  WHERE s.document_id=$3 AND s.owner_id=$2 AND s.workspace_id=$1
  ORDER BY s.conversation_id,s.version,s.sequence DESC,s.position`

// A task attachment, an employee's current grant and an explicit group share mean different
// things. Only confirmed message sources above are evidence of a model receiving a passage.
const relatedWork = `
  SELECT 'task' AS kind,t.id AS target,t.title,r.version,jsonb_build_object('teamId',t.team_id) AS details
  FROM work_material_references r JOIN original v ON v.version=r.version
  JOIN work_tasks t ON t.id=r.task_id JOIN visible_teams team ON team.id=t.team_id AND team.workspace_id=$1 AND NOT team.is_example
  JOIN conversations c ON c.id=t.conversation_id AND c.workspace_id=team.workspace_id AND c.owner_id=$2
  JOIN material_team_uses u ON u.team_id=t.team_id AND u.document_id=r.document_id AND u.active
  WHERE r.document_id=$3 AND r.active
  UNION ALL
  SELECT 'project',p.id,p.title,r.version,jsonb_build_object('shareId',r.id)
  FROM project_material_shares r JOIN original v ON v.version=r.version
  JOIN projects p ON p.id=r.project_id AND p.workspace_id=$1 AND p.owner_id=$2
  WHERE r.document_id=$3 AND r.removed_at IS NULL
  UNION ALL
  SELECT 'employee',p.id,p.name,v.version,jsonb_build_object('teamId',p.team_id)
  FROM material_employee_grants g JOIN team_employees p ON p.id=g.employee_id AND p.team_id=g.team_id AND p.status='active'
  JOIN visible_teams team ON team.id=p.team_id AND team.workspace_id=$1 AND NOT team.is_example
  JOIN material_documents d ON d.id=g.document_id AND d.owner_id=$2 AND d.workspace_id=$1
  JOIN material_team_uses u ON u.document_id=d.id AND u.team_id=g.team_id AND u.active
  JOIN original v ON v.version=coalesce(u.local_version,u.version,d.head)
  WHERE g.document_id=$3 AND g.access IN ('read','edit')
  UNION ALL
  SELECT 'group',g.id,g.name,a.version,jsonb_build_object('messageId',(array_agg(m.id ORDER BY m.position DESC))[1],'count',count(*)::int)
  FROM discussion_attachments a JOIN original v ON v.version=a.version
  JOIN discussion_messages m ON m.id=a.message_id JOIN discussion_groups g ON g.id=m.group_id AND g.owner_id=$2 AND g.workspace_id=$1
  WHERE a.document_id=$3 AND a.active GROUP BY g.id,g.name,a.version`

export async function materialUsage(
  c: PoolClient,
  store: MaterialStore,
  owner: TeamScope,
  document: string,
  params: URLSearchParams,
): Promise<WorkDirectoryPage<MaterialUsage>> {
  const parsed = query.safeParse(Object.fromEntries(params))
  if (!parsed.success) throw new HttpError(400, 'invalid_material_usage')
  const { id } = await store.document(c, owner, document)
  const { section, limit, cursor } = parsed.data
  const prefix = id + '/' + section + '/'
  if (
    cursor &&
    (!cursor.startsWith(prefix) ||
      !/^(conversation|group|task|employee|project):[0-9a-f-]{36}:[0-9]{10}$/.test(
        cursor.slice(prefix.length),
      ))
  )
    throw new HttpError(400, 'invalid_material_usage_cursor')
  const { rows } = await c.query<{ total: number; items: MaterialUsage[] }>(
    `WITH original AS (SELECT version FROM material_versions WHERE document_id=$3 AND team_id IS NULL),
    uses AS (` +
      (section === 'conversations' ? conversationUses : relatedWork) +
      `),
    entries AS (SELECT kind,target,title,version,details,kind||':'||target::text||':'||lpad(version::text,10,'0') AS id FROM uses),
    page AS (SELECT * FROM entries WHERE $4::text IS NULL OR id>$4 ORDER BY id LIMIT $5)
    SELECT (SELECT count(*)::int FROM entries) AS total,coalesce((SELECT jsonb_agg(jsonb_build_object(
      'id',id,'targetId',target,'kind',kind,'title',title,'version',version)||details ORDER BY id) FROM page),'[]'::jsonb) AS items`,
    [owner.workspace.id, owner.userId, id, cursor?.slice(prefix.length) ?? null, limit + 1],
  )
  const { items, total } = rows[0]!
  return {
    items: items.slice(0, limit),
    total,
    next: items.length > limit ? prefix + items[limit - 1]!.id : null,
  }
}
