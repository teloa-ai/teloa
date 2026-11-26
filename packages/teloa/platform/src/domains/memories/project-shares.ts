import { randomUUID } from 'node:crypto'
import type { Context } from 'cordis'
import type { PoolClient } from 'pg'
import type {
  ChangeProjectMemoryShare,
  MemoryVersion,
  ProjectMemoryShare,
  ShareProjectMemory,
} from '@teloa/protocol'
import { HttpError } from '../http/index.ts'
import type { TeamScope } from '../teams/index.ts'
import {
  receivedEvidence,
  requireWritableMemoryScope,
  scopeReader,
  unavailable,
  type Reader,
} from './sources.ts'
import type { MemoryStore } from './store.ts'

type Row = {
  id: string
  position: string
  entry: string
  version: number
  head: number
  revoked: boolean
  origin: string
  target: string
  sourceTitle: string
  targetTitle: string
}
const project = (id: string) => ({ kind: 'project' as const, id })
const select = `SELECT s.id,s.position::text AS position,e.id AS entry,s.version,e.head,
  s.revoked_at IS NOT NULL AS revoked,p.id AS origin,t.id AS target,p.title AS "sourceTitle",t.title AS "targetTitle"
  FROM project_memory_shares s JOIN memory_entries e ON e.id=s.entry_id AND e.kind='project'
  JOIN projects p ON p.id=e.subject_id AND p.workspace_id=e.workspace_id AND p.owner_id=e.owner_id
  JOIN projects t ON t.id=s.target_id AND t.workspace_id=e.workspace_id AND t.owner_id=e.owner_id
  WHERE e.workspace_id=$1 AND e.owner_id=$2`

export class ProjectMemoryShares {
  constructor(
    private readonly ctx: Context,
    private readonly memories: MemoryStore,
  ) {}

  async create(
    c: PoolClient,
    owner: TeamScope,
    origin: string,
    entry: string,
    input: ShareProjectMemory,
  ) {
    await scopeReader(this.ctx, c, owner, project(origin), null)
    return this.memories.request(c, owner, input.requestId, { origin, entry, input }, async () => {
      if (origin === input.targetProjectId) throw new HttpError(422, 'memory_share_same_project')
      await requireWritableMemoryScope(c, owner, project(origin))
      await requireWritableMemoryScope(c, owner, project(input.targetProjectId))
      await this.memories.version(c, owner, project(origin), entry, input.version, null)
      const inserted = await c.query<{ id: string }>(
        `INSERT INTO project_memory_shares(id,entry_id,version,target_id)VALUES($1,$2,$3,$4)
         ON CONFLICT(entry_id,target_id) WHERE revoked_at IS NULL DO NOTHING RETURNING id`,
        [randomUUID(), entry, input.version, input.targetProjectId],
      )
      const existing =
        inserted.rows[0] ??
        (
          await c.query<{ id: string }>(
            'SELECT id FROM project_memory_shares WHERE entry_id=$1 AND version=$2 AND target_id=$3 AND revoked_at IS NULL FOR SHARE',
            [entry, input.version, input.targetProjectId],
          )
        ).rows[0]
      if (!existing) throw new HttpError(409, 'memory_share_changed')
      return { id: existing.id, version: input.version, withdrawn: false }
    })
  }

  async change(
    c: PoolClient,
    owner: TeamScope,
    scope: string,
    share: string,
    input: ChangeProjectMemoryShare,
  ) {
    await scopeReader(this.ctx, c, owner, project(scope), null)
    return this.memories.request(c, owner, input.requestId, { scope, share, input }, async () => {
      const {
        rows: [row],
      } = await c.query<Row>(
        select + ' AND (p.id=$3 OR t.id=$3) AND s.id=$4 FOR UPDATE OF s FOR SHARE OF e',
        [owner.workspace.id, owner.userId, scope, share],
      )
      if (!row) throw new HttpError(404, 'memory_share_not_found')
      if (row.revoked || row.version !== input.expectedVersion)
        throw new HttpError(409, 'memory_share_changed')
      if (input.action === 'withdraw') {
        await c.query('UPDATE project_memory_shares SET revoked_at=clock_timestamp() WHERE id=$1', [
          share,
        ])
        return { id: share, version: row.version, withdrawn: true }
      }
      if (scope !== row.target) throw new HttpError(403, 'memory_share_target_required')
      await requireWritableMemoryScope(c, owner, project(row.origin))
      await requireWritableMemoryScope(c, owner, project(row.target))
      if (input.version !== row.head || input.version <= row.version)
        throw new HttpError(409, 'memory_share_changed')
      await this.memories.version(c, owner, project(row.origin), row.entry, input.version, null)
      await c.query(
        'UPDATE project_memory_shares SET version=$2,updated_at=clock_timestamp() WHERE id=$1',
        [share, input.version],
      )
      return { id: share, version: input.version, withdrawn: false }
    })
  }

  private async edition(c: PoolClient, owner: TeamScope, row: Row, version: number) {
    try {
      return await this.memories.version(c, owner, project(row.origin), row.entry, version, null)
    } catch (e) {
      if (!unavailable(e)) throw e
      return null
    }
  }

  private async read(
    c: PoolClient,
    owner: TeamScope,
    scope: string,
    row: Row,
    reader: Reader | null,
  ): Promise<ProjectMemoryShare | null> {
    const outgoing = row.origin === scope
    let entry = row.revoked ? null : await this.edition(c, owner, row, row.version)
    if (reader) {
      if (outgoing || !entry) return null
      const evidence = await receivedEvidence(
        this.ctx,
        c,
        owner,
        row.origin,
        row.target,
        reader,
        entry.evidence,
      )
      if (!evidence.length) return null
      entry = { ...entry, scope: project(scope), evidence }
    }
    const latestVersion =
      !reader && entry && row.head > row.version && (await this.edition(c, owner, row, row.head))
        ? row.head
        : null
    return {
      id: row.id,
      direction: outgoing ? 'outgoing' : 'incoming',
      relatedProject: reader
        ? null
        : outgoing
          ? { id: row.target, title: row.targetTitle }
          : { id: row.origin, title: row.sourceTitle },
      status: row.revoked ? 'withdrawn' : entry ? 'active' : 'unavailable',
      version: row.version,
      latestVersion,
      entry,
    }
  }

  async list(
    c: PoolClient,
    owner: TeamScope,
    scope: string,
    actor: string | null,
    after: string | null = null,
    limit = 25,
    onlyIncoming = false,
  ) {
    const reader = await scopeReader(this.ctx, c, owner, project(scope), actor)
    const base =
      select +
      (onlyIncoming || reader
        ? ' AND t.id=$3 AND s.revoked_at IS NULL'
        : ' AND (p.id=$3 OR t.id=$3)')
    const params = [owner.workspace.id, owner.userId, scope]
    let cursor: string | null = null
    if (after) {
      const anchor = (await c.query<Row>(base + ' AND s.id=$4', [...params, after])).rows[0]
      if (!anchor || !(await this.read(c, owner, scope, anchor, reader)))
        throw new HttpError(404, 'memory_share_cursor_unavailable')
      cursor = anchor.position
    }
    const items: ProjectMemoryShare[] = []
    for (;;) {
      const batch = await c.query<Row>(
        base +
          ' AND ($4::bigint IS NULL OR s.position<$4) ORDER BY s.position DESC LIMIT 32 FOR SHARE OF s',
        [...params, cursor],
      )
      for (const row of batch.rows) {
        const item = await this.read(c, owner, scope, row, reader)
        if (!item || (onlyIncoming && !item.entry)) continue
        if (items.length === limit) return { items, next: items.at(-1)!.id }
        items.push(item)
      }
      if (batch.rows.length < 32) return { items, next: null }
      cursor = batch.rows.at(-1)!.position
    }
  }

  async context(
    c: PoolClient,
    owner: TeamScope,
    scope: string,
    actor: string | null,
  ): Promise<MemoryVersion[]> {
    const incoming = await this.list(c, owner, scope, actor, null, 8, true)
    return incoming.items.flatMap((item) => (item.entry ? [item.entry] : []))
  }
}
