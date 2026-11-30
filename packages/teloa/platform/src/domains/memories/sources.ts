import type { Context } from 'cordis'
import type { PoolClient } from 'pg'
import type { MemoryScope, MemorySource } from '@teloa/protocol'
import { HttpError } from '../http/index.ts'
import type { TeamScope } from '../teams/index.ts'
import { readableProjectShare, teamMaterialVersion } from '../materials/index.ts'
import { readGroupMemorySource } from '../groups/index.ts'

export type Reader = { employee: string; team: string }
export function subjectId(owner: TeamScope, scope: MemoryScope) {
  return scope.kind === 'private' ? owner.userId : scope.id
}
async function projectScope(c: PoolClient, owner: TeamScope, project: string, writing: boolean) {
  const row = (
    await c.query<{ state: string }>(
      'SELECT state FROM projects WHERE id=$1 AND workspace_id=$2 AND owner_id=$3 FOR SHARE',
      [project, owner.workspace.id, owner.userId],
    )
  ).rows[0]
  if (!row) throw new HttpError(404, 'memory_scope_unavailable')
  if (writing && row.state === 'archived') throw new HttpError(409, 'project_archived')
}
export async function requireWritableMemoryScope(
  c: PoolClient,
  owner: TeamScope,
  scope: MemoryScope,
) {
  if (scope.kind === 'project') await projectScope(c, owner, scope.id, true)
}
export async function employeeReader(c: PoolClient, owner: TeamScope, id: string): Promise<Reader> {
  const { rows } = await c.query<Reader>(
    `SELECT e.id AS employee,e.team_id AS team FROM team_employees e JOIN visible_teams t ON e.team_id=t.id AND NOT t.is_example
    JOIN workspaces w ON w.id=t.workspace_id WHERE e.id=$1 AND w.id=$2 AND w.owner_id=$3 AND e.status='active' FOR SHARE OF e`,
    [id, owner.workspace.id, owner.userId],
  )
  if (!rows[0]) throw new HttpError(404, 'memory_reader_unavailable')
  return rows[0]
}
/** The owner can withdraw a paused employee's entries. No agent inherits that management view. */
export async function scopeReader(
  ctx: Context,
  c: PoolClient,
  owner: TeamScope,
  scope: MemoryScope,
  employee: string | null,
) {
  if (scope.kind === 'private') {
    if (employee !== null) throw new HttpError(404, 'memory_scope_unavailable')
    return null
  }
  if (employee !== null) {
    if (scope.kind === 'employee' && scope.id !== employee)
      throw new HttpError(404, 'memory_scope_unavailable')
    if (scope.kind === 'project')
      await ctx.projectAssignments.requireMember(c, owner, scope.id, employee)
    return employeeReader(c, owner, employee)
  }
  if (scope.kind === 'project') {
    await projectScope(c, owner, scope.id, false)
    return null
  }
  const query =
    'SELECT e.id FROM team_employees e JOIN visible_teams t ON t.id=e.team_id JOIN workspaces w ON w.id=t.workspace_id WHERE e.id=$1 AND w.id=$2 AND w.owner_id=$3 AND NOT t.is_example FOR SHARE OF e'
  if (!(await c.query(query, [scope.id, owner.workspace.id, owner.userId])).rowCount)
    throw new HttpError(404, 'memory_scope_unavailable')
  return null
}
export async function sourceText(
  ctx: Context,
  c: PoolClient,
  owner: TeamScope,
  scope: MemoryScope,
  reader: Reader | null,
  source: MemorySource,
  withBody = false,
): Promise<string> {
  switch (source.kind) {
    case 'owner':
      return ''
    case 'project-retrospective': {
      if (scope.kind !== 'employee' || reader?.employee !== scope.id)
        throw new HttpError(404, 'memory_source_unavailable')
      const { rows } = await c.query<{ body: string }>(
        `SELECT r.content->>a.section AS body
         FROM project_retrospective_adoptions a JOIN project_retrospectives r ON r.id=a.retrospective_id
         JOIN projects p ON p.id=r.project_id
         WHERE a.id=$1 AND a.destination_kind='employee' AND a.destination_id=$2
           AND p.workspace_id=$3 AND p.owner_id=$4`,
        [source.adoptionId, scope.id, owner.workspace.id, owner.userId],
      )
      if (!rows[0]) throw new HttpError(404, 'memory_source_unavailable')
      return withBody ? rows[0].body : ''
    }
    case 'message': {
      if (scope.kind !== 'private' || reader) throw new HttpError(404, 'memory_source_unavailable')
      const { rows } = await c.query<{ body: string }>(
        `SELECT m.body FROM conversation_messages m JOIN directory_conversations v ON v.id=m.conversation_id
        WHERE v.workspace_id=$1 AND v.owner_id=$2 AND v.id=$3 AND m.id=$4 AND NOT EXISTS(SELECT 1 FROM employee_conversation_targets t WHERE t.conversation_id=v.id) AND NOT EXISTS(SELECT 1 FROM executions x WHERE x.id=m.execution_id AND x.task_id IS NOT NULL) FOR SHARE OF m`,
        [owner.workspace.id, owner.userId, source.conversationId, source.messageId],
      )
      if (!rows[0]) throw new HttpError(404, 'memory_source_unavailable')
      return withBody ? rows[0].body : ''
    }
    case 'group': {
      if (scope.kind !== 'private' && !reader) throw new HttpError(404, 'memory_source_unavailable')
      const body = await readGroupMemorySource(
        c,
        owner,
        source.groupId,
        source.messageId,
        reader?.employee ?? null,
      )
      return withBody ? body : ''
    }
    case 'material': {
      let edition
      if (reader) {
        const share =
          scope.kind === 'project'
            ? await readableProjectShare(
                c,
                owner,
                scope.id,
                reader.team,
                reader.employee,
                source.documentId,
                source.version,
              )
            : null
        edition = share
          ? await ctx.materials.version(c, source.documentId, source.version)
          : await teamMaterialVersion(
              ctx.materials,
              c,
              owner,
              reader.team,
              source.documentId,
              source.version,
              reader.employee,
            )
      } else {
        if (scope.kind !== 'private') throw new HttpError(404, 'memory_source_unavailable')
        await ctx.materials.document(c, owner, source.documentId)
        edition = await ctx.materials.version(c, source.documentId, source.version)
        if (edition.teamId) throw new HttpError(404, 'memory_source_unavailable')
      }
      if (source.digest !== edition.digest) throw new HttpError(404, 'memory_source_unavailable')
      return withBody ? (await ctx.materials.content(edition)).body : ''
    }
    case 'report': {
      const task = await ctx.workDeliveries.task(
        c,
        owner,
        source.teamId,
        source.taskId,
        reader?.employee ?? null,
      )
      if (scope.kind === 'project' && task.brief?.projectId !== scope.id)
        throw new HttpError(404, 'memory_source_unavailable')
      const report = await ctx.workDeliveries.detail(
        c,
        owner,
        task,
        reader?.employee ?? null,
        source.version,
      )
      if (report.id !== source.reportId || report.status !== 'accepted')
        throw new HttpError(404, 'memory_source_unavailable')
      return withBody ? report.report.body : ''
    }
  }
}
export function unavailable(error: unknown) {
  return error instanceof HttpError && [403, 404, 409].includes(error.status)
}

async function completeEvidence(
  evidence: MemorySource[][],
  check: (source: MemorySource) => Promise<unknown>,
  requireAll = false,
) {
  const visible: MemorySource[][] = []
  for (const set of evidence) {
    try {
      for (const source of set) await check(source)
      visible.push(set)
    } catch (e) {
      if (requireAll || !unavailable(e)) throw e
    }
  }
  return visible
}

/** Receiving a conclusion never grants the recipient permission to its original evidence. */
export async function receivedEvidence(
  ctx: Context,
  c: PoolClient,
  owner: TeamScope,
  origin: string,
  target: string,
  recipient: Reader,
  evidence: MemorySource[][],
) {
  return completeEvidence(evidence, (source) => {
    // A report stays with its original task. Documents can also be shared into the receiving project.
    const scope = { kind: 'project' as const, id: source.kind === 'report' ? origin : target }
    return sourceText(ctx, c, owner, scope, recipient, source)
  })
}
/** Omit the whole dependent statement unless one independently sufficient set is still available. */
export async function visibleEvidence(
  ctx: Context,
  c: PoolClient,
  owner: TeamScope,
  scope: MemoryScope,
  evidence: MemorySource[][],
  contributor: string | null,
  viewer: Reader | null,
  requireAll = false,
) {
  let author: Reader | null = null
  if (contributor) {
    try {
      author = await scopeReader(ctx, c, owner, scope, contributor)
    } catch (e) {
      if (!requireAll && unavailable(e)) return []
      throw e
    }
  }
  return completeEvidence(
    evidence,
    async (source) => {
      await sourceText(ctx, c, owner, scope, author, source)
      if (viewer && viewer.employee !== author?.employee)
        await sourceText(ctx, c, owner, scope, viewer, source)
    },
    requireAll,
  )
}
