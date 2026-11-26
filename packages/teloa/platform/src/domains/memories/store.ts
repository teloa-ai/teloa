import { randomUUID } from 'node:crypto'
import type { Context } from 'cordis'
import type { PoolClient } from 'pg'
import type {
  MemoryScope,
  MemorySource,
  MemoryVersion,
  MemoryWriteReceipt,
  CreateMemory,
  ChangeMemory,
} from '@teloa/protocol'
import { canonicalJson, sha256 } from '@teloa/protocol/node'
import { HttpError } from '../http/index.ts'
import { appendWorkbenchChange } from '../events/index.ts'
import type { TeamScope } from '../teams/index.ts'
import { ProjectMemoryShares } from './project-shares.ts'
import {
  subjectId,
  scopeReader,
  requireWritableMemoryScope,
  visibleEvidence,
  sourceText,
  type Reader,
} from './sources.ts'

type Entry = { id: string; head: number; withdrawn: boolean; contributor: string | null }
type Edition = Omit<MemoryVersion, 'scope'> & { contributor: string | null }
const projection =
  'e.id,e.contributor_id AS contributor,v.version,v.title,v.body,v.evidence,v.origin,v.created_at AS "updatedAt"'
const from = 'memory_entries e JOIN memory_versions v ON v.entry_id=e.id'
export class MemoryStore {
  readonly projectShares: ProjectMemoryShares
  constructor(private readonly ctx: Context) {
    this.projectShares = new ProjectMemoryShares(ctx, this)
  }
  async canReadEvidence(
    c: PoolClient,
    owner: TeamScope,
    scope: MemoryScope,
    contributor: string | null,
    evidence: MemorySource[][],
  ) {
    const visible = await visibleEvidence(this.ctx, c, owner, scope, evidence, contributor, null)
    return visible.length > 0
  }
  async extractedCount(c: PoolClient, owner: TeamScope, teams: string[], until: Date) {
    let after = '0',
      visible = 0
    for (;;) {
      const { rows } = await c.query<{
        id: string
        position: string
        employee: string
        evidence: MemorySource[][]
      }>(
        `SELECT e.id,e.position::text,e.subject_id AS employee,v.evidence
        FROM memory_entries e JOIN memory_versions v ON v.entry_id=e.id AND v.version=e.head JOIN memory_versions original ON original.entry_id=e.id AND original.version=1
        JOIN team_employees emp ON emp.id=e.subject_id JOIN visible_teams t ON t.id=emp.team_id
        WHERE e.workspace_id=$1 AND e.owner_id=$2 AND e.kind='employee' AND t.id=ANY($3) AND original.origin='extracted' AND NOT e.withdrawn
        AND original.created_at BETWEEN $4::timestamptz-interval '1 day' AND $4 AND e.position>$5 ORDER BY e.position LIMIT 48`,
        [owner.workspace.id, owner.userId, teams, until, after],
      )
      for (const row of rows)
        if (
          (
            await visibleEvidence(
              this.ctx,
              c,
              owner,
              { kind: 'employee', id: row.employee },
              row.evidence,
              row.employee,
              null,
            )
          ).length
        )
          visible++
      if (rows.length < 48) return visible
      after = rows.at(-1)!.position
    }
  }
  async extractionSources(
    c: PoolClient,
    owner: TeamScope,
    scope: MemoryScope,
    contributor: string | null,
    sources: MemorySource[],
    mode: 'read' | 'write',
  ) {
    if (mode === 'write') await requireWritableMemoryScope(c, owner, scope)
    if (
      sources.some((s) => s.kind === 'owner') ||
      (scope.kind === 'private' && contributor !== null) ||
      (scope.kind === 'employee' && contributor !== scope.id)
    )
      throw new HttpError(422, 'invalid_memory_source')
    const reader = await scopeReader(this.ctx, c, owner, scope, contributor)
    const fragments = []
    for (const source of sources) {
      const body = await sourceText(this.ctx, c, owner, scope, reader, source, true)
      fragments.push({ source, text: Array.from(body).slice(0, 3600).join('') })
    }
    return { fragments, teamId: reader?.team }
  }
  async request(
    c: PoolClient,
    owner: TeamScope,
    id: string,
    operation: object,
    work: () => Promise<MemoryWriteReceipt>,
  ) {
    const hash = sha256(canonicalJson(operation))
    await c.query('SELECT pg_advisory_xact_lock(hashtextextended($1,907))', [
      owner.workspace.id + ':' + id,
    ])
    const prior = (
      await c.query<{ digest: string; receipt: MemoryWriteReceipt }>(
        'SELECT digest,receipt FROM memory_requests WHERE workspace_id=$1 AND id=$2',
        [owner.workspace.id, id],
      )
    ).rows[0]
    if (prior) {
      if (prior.digest !== hash) throw new HttpError(409, 'memory_request_changed')
      return prior.receipt
    }
    const result = await work()
    await c.query(
      'INSERT INTO memory_requests(workspace_id,id,digest,receipt)VALUES($1,$2,$3,$4)',
      [owner.workspace.id, id, hash, result],
    )
    await appendWorkbenchChange(c, owner.workspace.id, { kind: 'workChanged' })
    return result
  }
  async privateReceipt(c: PoolClient, owner: TeamScope, requestId: string) {
    const { rows } = await c.query<{ receipt: MemoryWriteReceipt }>(
      `SELECT r.receipt FROM memory_requests r
       JOIN memory_entries e ON e.id=(r.receipt->>'id')::uuid AND e.workspace_id=r.workspace_id
       WHERE r.workspace_id=$1 AND r.id=$2 AND e.owner_id=$3 AND e.kind='private' AND e.subject_id=$3`,
      [owner.workspace.id, requestId, owner.userId],
    )
    if (!rows[0]) throw new HttpError(404, 'memory_receipt_missing')
    return rows[0].receipt
  }
  private async save(
    c: PoolClient,
    id: string,
    version: number,
    title: string,
    body: string,
    evidence: MemorySource[][],
    origin: MemoryVersion['origin'],
  ) {
    await c.query(
      'INSERT INTO memory_versions(entry_id,version,title,body,evidence,origin)VALUES($1,$2,$3,$4,$5,$6)',
      [id, version, title, body, JSON.stringify(evidence), origin],
    )
  }
  async create(
    c: PoolClient,
    owner: TeamScope,
    scope: MemoryScope,
    input: CreateMemory,
    origin: MemoryVersion['origin'] = 'owner',
  ) {
    await scopeReader(this.ctx, c, owner, scope, null)
    const contributor = scope.kind === 'employee' ? scope.id : (input.contributorId ?? null)
    const declared = input.evidence.flat().some((s) => s.kind === 'owner')
    if (
      (declared && (origin !== 'owner' || input.evidence.flat().length !== 1)) ||
      (scope.kind === 'private' && contributor) ||
      (scope.kind === 'employee' && input.contributorId && input.contributorId !== scope.id)
    )
      throw new HttpError(422, 'invalid_memory_source')
    return this.request(c, owner, input.requestId, { scope, input, origin }, async () => {
      await requireWritableMemoryScope(c, owner, scope)
      await visibleEvidence(this.ctx, c, owner, scope, input.evidence, contributor, null, true)
      const id = randomUUID()
      await c.query(
        'INSERT INTO memory_entries(id,workspace_id,owner_id,kind,subject_id,contributor_id,head)VALUES($1,$2,$3,$4,$5,$6,1)',
        [id, owner.workspace.id, owner.userId, scope.kind, subjectId(owner, scope), contributor],
      )
      await this.save(c, id, 1, input.title, input.body, input.evidence, origin)
      return { id, version: 1, withdrawn: false }
    })
  }
  async change(
    c: PoolClient,
    owner: TeamScope,
    scope: MemoryScope,
    id: string,
    input: ChangeMemory,
  ) {
    await scopeReader(this.ctx, c, owner, scope, null)
    return this.request(c, owner, input.requestId, { scope, id, input }, async () => {
      if (input.action === 'correct') await requireWritableMemoryScope(c, owner, scope)
      const e = (
        await c.query<Entry>(
          'SELECT id,head,withdrawn,contributor_id AS contributor FROM memory_entries WHERE id=$1 AND workspace_id=$2 AND owner_id=$3 AND kind=$4 AND subject_id=$5 FOR UPDATE',
          [id, owner.workspace.id, owner.userId, scope.kind, subjectId(owner, scope)],
        )
      ).rows[0]
      if (!e) throw new HttpError(404, 'memory_not_found')
      if (e.withdrawn || e.head !== input.expectedVersion)
        throw new HttpError(409, 'memory_version_changed')
      if (input.action === 'withdraw') {
        await c.query('UPDATE memory_entries SET withdrawn=true WHERE id=$1', [id])
        return { id, version: e.head, withdrawn: true }
      }
      const existing = (
        await c.query<{ evidence: MemorySource[][] }>(
          'SELECT evidence FROM memory_versions WHERE entry_id=$1 AND version=$2',
          [id, e.head],
        )
      ).rows[0]!
      const next = input.evidence ?? existing.evidence
      if (
        next.flat().some((s) => s.kind === 'owner') &&
        (next.flat().length !== 1 || !existing.evidence.flat().some((s) => s.kind === 'owner'))
      )
        throw new HttpError(422, 'invalid_memory_source')
      const available = await visibleEvidence(
        this.ctx,
        c,
        owner,
        scope,
        next,
        e.contributor,
        null,
        !!input.evidence,
      )
      if (!available.length) throw new HttpError(409, 'memory_source_unavailable')
      await this.save(c, id, e.head + 1, input.title, input.body, next, 'owner')
      await c.query('UPDATE memory_entries SET head=head+1 WHERE id=$1', [id])
      return { id, version: e.head + 1, withdrawn: false }
    })
  }
  private async visible(
    c: PoolClient,
    owner: TeamScope,
    scope: MemoryScope,
    row: Edition,
    reader: Reader | null,
  ): Promise<MemoryVersion | null> {
    const { id, title, body, version, origin, updatedAt } = row
    const allowed = await visibleEvidence(
      this.ctx,
      c,
      owner,
      scope,
      row.evidence,
      row.contributor,
      reader,
    )
    return allowed.length
      ? { id, title, body, version, origin, updatedAt, evidence: allowed, scope }
      : null
  }
  async list(
    c: PoolClient,
    owner: TeamScope,
    scope: MemoryScope,
    actor: string | null,
    query = '',
    after: string | null = null,
    limit = 25,
  ) {
    const reader = await scopeReader(this.ctx, c, owner, scope, actor),
      items: MemoryVersion[] = []
    let cursor: string | null = null
    if (after) {
      const anchor = (
        await c.query<Edition & { position: string }>(
          'SELECT e.position::text,' +
            projection +
            ' FROM ' +
            from +
            ' WHERE v.version=e.head AND e.id=$1 AND e.workspace_id=$2 AND e.owner_id=$3 AND e.kind=$4 AND e.subject_id=$5 AND NOT e.withdrawn',
          [after, owner.workspace.id, owner.userId, scope.kind, subjectId(owner, scope)],
        )
      ).rows[0]
      if (!anchor || !(await this.visible(c, owner, scope, anchor, reader)))
        throw new HttpError(404, 'memory_cursor_unavailable')
      cursor = anchor.position
    }
    const needle = query.toLocaleLowerCase()
    for (;;) {
      const { rows } = await c.query<Edition & { position: string }>(
        'SELECT e.position::text,' +
          projection +
          ' FROM ' +
          from +
          ' WHERE v.version=e.head AND e.workspace_id=$1 AND e.owner_id=$2 AND e.kind=$3 AND e.subject_id=$4 AND NOT e.withdrawn AND ($5::bigint IS NULL OR e.position<$5) ORDER BY e.position DESC LIMIT 48',
        [owner.workspace.id, owner.userId, scope.kind, subjectId(owner, scope), cursor],
      )
      for (const row of rows) {
        const entry = await this.visible(c, owner, scope, row, reader)
        if (!entry || !(entry.title + ' ' + entry.body).toLocaleLowerCase().includes(needle))
          continue
        if (items.length === limit) return { items, next: items.at(-1)!.id }
        items.push(entry)
      }
      if (rows.length < 48) return { items, next: null }
      cursor = rows.at(-1)!.position
    }
  }
  async version(
    c: PoolClient,
    owner: TeamScope,
    scope: MemoryScope,
    id: string,
    version: number | null,
    actor: string | null,
  ) {
    const reader = await scopeReader(this.ctx, c, owner, scope, actor)
    const row = (
      await c.query<Edition>(
        'SELECT ' +
          projection +
          ' FROM ' +
          from +
          ' WHERE e.id=$1 AND v.version=COALESCE($2::int,e.head) AND e.workspace_id=$3 AND e.owner_id=$4 AND e.kind=$5 AND e.subject_id=$6 AND NOT e.withdrawn FOR SHARE OF e',
        [id, version, owner.workspace.id, owner.userId, scope.kind, subjectId(owner, scope)],
      )
    ).rows[0]
    const visible = row && (await this.visible(c, owner, scope, row, reader))
    if (!visible) throw new HttpError(404, 'memory_not_found')
    return visible
  }
  async inspectSource(
    c: PoolClient,
    owner: TeamScope,
    scope: MemoryScope,
    id: string,
    version: number,
    actor: string | null,
    source: MemorySource,
  ) {
    const entry = await this.version(c, owner, scope, id, version, actor)
    if (!entry.evidence.flat().some((s) => canonicalJson(s) === canonicalJson(source)))
      throw new HttpError(404, 'memory_source_unavailable')
    const reader = await scopeReader(this.ctx, c, owner, scope, actor)
    const origin = (
      await c.query<{ contributor: string | null }>(
        'SELECT contributor_id AS contributor FROM memory_entries WHERE id=$1',
        [id],
      )
    ).rows[0]!
    const effective =
      reader ??
      (origin.contributor ? await scopeReader(this.ctx, c, owner, scope, origin.contributor) : null)
    const body =
      source.kind === 'owner'
        ? entry.body
        : await sourceText(this.ctx, c, owner, scope, effective, source, true)
    return { source, body }
  }
  async context(c: PoolClient, owner: TeamScope, scope: MemoryScope, actor: string | null) {
    const { items } = await this.list(c, owner, scope, actor, '', null, 8)
    const incoming =
      scope.kind === 'project' ? await this.projectShares.context(c, owner, scope.id, actor) : []
    const selected = incoming.length
      ? [...items, ...incoming]
          .sort(
            (a, b) =>
              new Date(b.updatedAt).getTime() - new Date(a.updatedAt).getTime() ||
              a.id.localeCompare(b.id),
          )
          .slice(0, 8)
      : items
    return selected.map(({ id, version, title, body, evidence }) => ({
      id,
      version,
      title,
      body: Array.from(body).slice(0, 1800).join(''),
      evidence: evidence[0]!,
    }))
  }
}
