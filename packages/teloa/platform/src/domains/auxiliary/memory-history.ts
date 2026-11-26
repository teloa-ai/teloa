import type { Context } from 'cordis'
import type { PoolClient } from 'pg'
import { z } from 'zod'
import type {
  AuxiliaryStatus,
  MemoryExtractionDay,
  MemoryExtractionHistory,
  MemoryScope,
  MemorySource,
} from '@teloa/protocol'
import { HttpError } from '../http/index.ts'
import type { TeamScope } from '../teams/index.ts'

type Subject = {
  rank: number
  id: string
  name: string | null
  team_id: string | null
  team_name: string | null
}
type Job = {
  id: string
  created_at: Date
  subject: { scope: MemoryScope; sources: MemorySource[]; contributorId: string | null }
  status: AuxiliaryStatus
  reason: string | null
  saved: boolean
  withdrawn: boolean
  current_evidence: MemorySource[][] | null
}
const rosterPageSize = 12
const jobPageSize = 48
const oneDay = 86400000

function readCursor(raw: string | null): [number, string | null] {
  if (raw === null) return [-1, null]
  const [rank, id, ...extra] = raw.split('/')
  if (!/^[012]$/.test(rank ?? '') || !z.uuid().safeParse(id).success || extra.length)
    throw new HttpError(422, 'invalid_memory_history_cursor')
  return [Number(rank), id!]
}
function emptyDay(day: string): MemoryExtractionDay {
  return { day, saved: 0, withoutMemory: 0, pending: 0, failed: 0, review: 0, reasons: [] }
}
function record(day: MemoryExtractionDay, job: Job) {
  if (job.status === 'completed') {
    if (job.saved) day.saved++
    else day.withoutMemory++
  } else if (job.status === 'failed') day.failed++
  else if (job.status === 'needs-review') day.review++
  else day.pending++
  if (job.reason && !day.reasons.includes(job.reason)) day.reasons.push(job.reason)
}

async function recentHistory(
  ctx: Context,
  c: PoolClient,
  owner: TeamScope,
  cursor: [number, string | null],
): Promise<MemoryExtractionHistory> {
  const { basics } = await ctx.profiles.read(c, owner)
  const timezone = basics.timeZone ?? 'UTC'
  const clock = new Intl.DateTimeFormat('en-CA', {
    timeZone: timezone,
    year: 'numeric',
    month: '2-digit',
    day: '2-digit',
  })
  function localDate(stamp: Date) {
    const parts = Object.fromEntries(
      clock.formatToParts(stamp).map((part) => [part.type, part.value]),
    )
    return parts.year + '-' + parts.month + '-' + parts.day
  }
  const now = (await c.query<{ now: Date }>('SELECT CURRENT_TIMESTAMP AS now')).rows[0]!.now
  const today = Date.parse(localDate(now) + 'T00:00:00Z')
  const days = Array.from({ length: 7 }, (_, index) =>
    new Date(today - (6 - index) * oneDay).toISOString().slice(0, 10),
  )
  const subjects = (
    await c.query<Subject>(
      `WITH subjects AS (
       SELECT 0 AS rank,owner_id AS id,NULL::text AS name,NULL::uuid AS team_id,NULL::text AS team_name
         FROM workspaces WHERE id=$1 AND owner_id=$2
       UNION ALL
       SELECT 1,e.id,e.name,t.id,t.name FROM team_employees e JOIN visible_teams t ON t.id=e.team_id
         JOIN workspaces w ON w.id=t.workspace_id
         WHERE w.id=$1 AND w.owner_id=$2 AND NOT t.is_example AND e.status<>'retired'
       UNION ALL
       SELECT 2,id,title,NULL,NULL FROM projects WHERE workspace_id=$1 AND owner_id=$2
     ) SELECT * FROM subjects WHERE rank>$3 OR (rank=$3 AND id>$4::uuid)
       ORDER BY rank,id LIMIT $5`,
      [owner.workspace.id, owner.userId, ...cursor, rosterPageSize + 1],
    )
  ).rows
  const page = subjects.slice(0, rosterPageSize)
  const rows: MemoryExtractionHistory['rows'] = page.map((s) => ({
    scope:
      s.rank === 0
        ? { kind: 'private' }
        : { kind: s.rank === 1 ? 'employee' : 'project', id: s.id },
    name: s.name,
    team: s.team_id ? { id: s.team_id, name: s.team_name! } : null,
    days: days.map(emptyDay),
  }))
  const lookup = new Map(
    rows.map((row) => [
      row.scope.kind === 'private' ? 'private' : row.scope.kind + '/' + row.scope.id,
      row,
    ]),
  )
  let after: string | null = null
  // The wider UTC bound also covers local midnight on daylight-saving and date-line transitions.
  const earliest = new Date(today - 7 * oneDay)
  while (page.length) {
    const { rows: jobs }: { rows: Job[] } = await c.query<Job>(
      `SELECT j.id,j.created_at,j.subject,j.status,j.reason,e.id IS NOT NULL AS saved,
              coalesce(e.withdrawn,false) AS withdrawn,CASE WHEN e.head>1 THEN v.evidence END AS current_evidence
         FROM auxiliary_jobs j LEFT JOIN memory_requests r ON r.workspace_id=j.workspace_id AND r.id=j.id
         LEFT JOIN memory_entries e ON e.id=(r.receipt->>'id')::uuid AND e.workspace_id=j.workspace_id
           AND e.owner_id=j.owner_id AND e.kind=j.subject->'scope'->>'kind'
           AND e.subject_id=coalesce((j.subject->'scope'->>'id')::uuid,j.owner_id)
         LEFT JOIN memory_versions v ON v.entry_id=e.id AND v.version=e.head
        WHERE j.workspace_id=$1 AND j.owner_id=$2 AND j.purpose='memory' AND j.created_at BETWEEN $3 AND $4
          AND coalesce((j.subject->'scope'->>'id')::uuid,j.owner_id)=ANY($5::uuid[])
          AND ($6::uuid IS NULL OR j.id>$6) ORDER BY j.id LIMIT $7`,
      [owner.workspace.id, owner.userId, earliest, now, page.map((s) => s.id), after, jobPageSize],
    )
    for (const job of jobs) {
      const { scope, sources, contributorId } = job.subject
      const row = lookup.get(scope.kind === 'private' ? 'private' : scope.kind + '/' + scope.id)
      const localDay = localDate(job.created_at)
      const day = row?.days.find((d) => d.day === localDay)
      if (!day || job.withdrawn) continue
      if (!(await ctx.memories.canReadEvidence(c, owner, scope, contributorId, [sources]))) continue
      if (
        job.current_evidence &&
        !(await ctx.memories.canReadEvidence(c, owner, scope, contributorId, job.current_evidence))
      )
        continue
      record(day, job)
    }
    if (jobs.length < jobPageSize) break
    after = jobs.at(-1)!.id
  }
  const last = page.at(-1)
  return {
    timezone,
    rows,
    next: subjects.length > rosterPageSize && last ? last.rank + '/' + last.id : null,
  }
}

export function registerMemoryHistory(ctx: Context) {
  ctx.http.route(ctx, 'GET', '/api/memory-extractions/recent', async ({ request, url }) => {
    const owner = await ctx.identity.require(request)
    if (url.searchParams.has('asEmployee')) throw new HttpError(403, 'memory_owner_required')
    const cursor = readCursor(url.searchParams.get('after'))
    return ctx.database.transaction((c) => recentHistory(ctx, c, owner, cursor))
  })
}
