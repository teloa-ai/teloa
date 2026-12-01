import { randomUUID } from 'node:crypto'
import type { PoolClient } from 'pg'
import type {
  ProjectRetrospective,
  ProjectRetrospectiveReceipt,
  SubmitProjectRetrospective,
} from '@teloa/protocol'
import { appendWorkbenchChange } from '../events/index.ts'
import { HttpError } from '../http/index.ts'
import type { TeamScope } from '../teams/index.ts'
import { candidates, commitProjectRequest, projectRecord } from './store.ts'

const header =
  'id,project_id AS "projectId",project_revision AS "projectRevision",version,author,created_at AS "createdAt"'

export async function projectRetrospectiveHistory(
  client: PoolClient,
  owner: TeamScope,
  project: string,
  before: number | null,
) {
  await projectRecord(client, owner, project)
  const { rows } = await client.query<Omit<ProjectRetrospective, 'content'>>(
    `SELECT ${header} FROM project_retrospectives
     WHERE project_id=$1 AND ($2::integer IS NULL OR version<$2) ORDER BY version DESC LIMIT 21`,
    [project, before],
  )
  const items = rows.slice(0, 20)
  const { rows: counts } = await client.query<{ total: number }>(
    'SELECT count(*)::integer AS total FROM project_retrospectives WHERE project_id=$1',
    [project],
  )
  return {
    items,
    total: counts[0]!.total,
    next: rows.length > 20 ? String(items.at(-1)!.version) : null,
  }
}

export async function projectRetrospective(
  client: PoolClient,
  owner: TeamScope,
  project: string,
  id: string,
) {
  await projectRecord(client, owner, project)
  const { rows } = await client.query<ProjectRetrospective>(
    `SELECT ${header},content FROM project_retrospectives WHERE project_id=$1 AND id::text=$2`,
    [project, id],
  )
  if (!rows[0]) throw new HttpError(404, 'project_retrospective_not_found')
  return rows[0]
}

export async function latestProjectRetrospective(client: PoolClient, project: string) {
  const { rows } = await client.query<{ version: number }>(
    'SELECT version FROM project_retrospectives WHERE project_id=$1 ORDER BY version DESC LIMIT 1',
    [project],
  )
  return rows[0]?.version ?? 0
}

type Author = { kind: 'owner'; id: string } | { kind: 'employee'; id: string; membership: string }

export function writeProjectRetrospective(
  client: PoolClient,
  owner: TeamScope,
  projectId: string,
  actor: Author,
  { requestId, expectedRevision, baseVersion, ...content }: SubmitProjectRetrospective,
  executionId?: string,
): Promise<ProjectRetrospectiveReceipt> {
  return commitProjectRequest(
    client,
    owner,
    requestId,
    { kind: 'submit-retrospective', projectId, actor, expectedRevision, baseVersion, ...content },
    async () => {
      const employee =
        actor.kind === 'employee' ? (await candidates(client, owner, [actor.id]))[0] : null
      const project = await projectRecord(client, owner, projectId, true)
      if (actor.kind === 'employee') {
        const member = await client.query(
          'SELECT 1 FROM project_members WHERE project_id=$1 AND employee_id=$2 AND membership_id=$3',
          [project.id, actor.id, actor.membership],
        )
        if (!employee?.canReceiveWork || actor.id !== project.leaderId || !member.rowCount)
          throw new HttpError(403, 'project_retrospective_leader_required')
      } else if (actor.id !== owner.userId || project.leaderId !== null)
        throw new HttpError(403, 'project_retrospective_leader_required')
      if (project.state !== 'completed')
        throw new HttpError(409, 'project_retrospective_requires_completion')
      if (
        expectedRevision !== project.revision ||
        baseVersion !== (await latestProjectRetrospective(client, project.id))
      )
        throw new HttpError(409, 'project_retrospective_changed')

      const id = randomUUID(),
        version = baseVersion + 1
      await client.query(
        `INSERT INTO project_retrospectives(id,project_id,project_revision,version,author,content,dialogue_execution_id)
         VALUES($1,$2,$3,$4,$5,$6,$7)`,
        [
          id,
          project.id,
          project.revision,
          version,
          JSON.stringify({ kind: actor.kind, id: actor.id }),
          JSON.stringify(content),
          actor.kind === 'employee' ? (executionId ?? null) : null,
        ],
      )
      await client.query(
        `UPDATE attention_entries a SET resolved_at=clock_timestamp()
         FROM project_retrospectives r WHERE a.source_kind='project-retrospective' AND a.source_id=r.id
           AND r.project_id=$1 AND r.id<>$2 AND a.resolved_at IS NULL`,
        [project.id, id],
      )
      await client.query(
        `INSERT INTO attention_entries(id,owner_id,workspace_id,source_kind,source_id,category,title)
         VALUES($1,$2,$3,'project-retrospective',$1,'review',$4)`,
        [id, owner.userId, owner.workspace.id, project.title],
      )
      await appendWorkbenchChange(client, owner.workspace.id, { kind: 'attentionChanged' })
      await appendWorkbenchChange(client, owner.workspace.id, {
        kind: 'projectChanged',
        projectId: project.id,
      })
      return {
        projectId: project.id,
        receipt: { id: project.id, revision: project.revision, retrospectiveId: id, version },
      }
    },
  )
}
