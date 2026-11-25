import type { Context } from 'cordis'
import type { PoolClient } from 'pg'
import { z } from 'zod'
import {
  defaultPresentation,
  type PresentationSettings,
  type TeamConfigurationEntry,
  type TeamConfigurationPage,
  type TeamConfigurationRecord,
  type TeamResource,
} from '@teloa/protocol'
import { canonicalJson } from '@teloa/protocol/node'
import { HttpError, type RequestContext } from '../http/index.ts'
import { requireFormalTeam } from './index.ts'

function entryKey(value: string) {
  const [kind, id, revision, ...extra] = value.split('.')
  if (!extra.length && z.uuid().safeParse(id).success) {
    if (kind === 'adoption' && revision === undefined) return { kind, id: id! } as const
    if (
      kind === 'presentation' &&
      revision &&
      /^[1-9]\d{0,9}$/.test(revision) &&
      Number(revision) <= 2147483647
    )
      return { kind, id: id!, revision: Number(revision) } as const
  }
  throw new HttpError(400, 'invalid_configuration_entry')
}

async function list(
  c: PoolClient,
  team: string,
  before: string | null,
): Promise<TeamConfigurationPage> {
  if (before !== null) entryKey(before)
  // Seek to the original database timestamp and unique entry, preserving sub-millisecond ties.
  const { rows } = await c.query<{
    valid: boolean
    entries: TeamConfigurationEntry[]
    total: number
  }>(
    `WITH entries AS NOT MATERIALIZED (
       SELECT 'adoption.'||p.id AS id,'adoption' AS kind,p.package_key AS title,p.version,
         NULL::int AS revision,p.created_at AS "createdAt"
       FROM team_preparations p WHERE p.team_id=$1
       UNION ALL
       SELECT 'presentation.'||r.id||'.'||s.revision,'presentation',v.definition->>'title',v.version,s.revision,s.created_at
       FROM team_resources r JOIN team_versions v ON v.id=r.version_id
       JOIN team_resource_presentations s ON s.resource_id=r.id WHERE r.team_id=$1
     ), boundary AS (SELECT "createdAt",id FROM entries WHERE id=$2),
     page AS (SELECT e.* FROM entries e WHERE $2::text IS NULL OR
       (e."createdAt",e.id)<(SELECT "createdAt",id FROM boundary)
       ORDER BY e."createdAt" DESC,e.id DESC LIMIT 21)
     SELECT ($2::text IS NULL OR EXISTS(SELECT 1 FROM boundary)) AS valid,
       (SELECT count(*)::int FROM entries) AS total,
       COALESCE((SELECT jsonb_agg(p ORDER BY p."createdAt" DESC,p.id DESC) FROM page p),'[]') AS entries`,
    [team, before],
  )
  const page = rows[0]!
  if (!page.valid) throw new HttpError(404, 'configuration_entry_not_found')
  const entries = page.entries.slice(0, 20)
  return {
    items: entries,
    next: page.entries.length > entries.length ? entries.at(-1)!.id : null,
    total: page.total,
  }
}

async function record(c: PoolClient, team: string, key: string): Promise<TeamConfigurationRecord> {
  const entry = entryKey(key)
  if (entry.kind === 'adoption') {
    type Adoption = Extract<TeamConfigurationRecord, { kind: 'adoption' }>
    const receipt = (
      await c.query<Pick<Adoption, 'source' | 'key' | 'version' | 'digest' | 'complete'>>(
        `SELECT source,package_key AS key,version,digest,
       (resource_receipt IS NOT NULL OR mode='new-team') AS complete
       FROM team_preparations WHERE team_id=$1 AND id=$2`,
        [team, entry.id],
      )
    ).rows[0]
    if (!receipt) throw new HttpError(404, 'configuration_entry_not_found')
    const { rows: resources } = await c.query<Adoption['resources'][number]>(
      `WITH receipt AS (SELECT id,resource_receipt FROM team_preparations WHERE team_id=$1 AND id=$2),
       selected AS (
         SELECT s.version,s.added FROM receipt p
         CROSS JOIN LATERAL jsonb_to_recordset(p.resource_receipt) s(version uuid,added boolean)
         UNION ALL
         SELECT r.version_id,true FROM receipt p JOIN team_resources r ON r.preparation_id=p.id
         WHERE p.resource_receipt IS NULL AND r.team_id=$1
       )
       SELECT v.source,v.kind,v.resource_key AS key,v.version,v.digest,v.definition->>'title' AS title,
         v.definition->'dependencies' AS dependencies,s.added FROM selected s JOIN team_versions v ON v.id=s.version
       ORDER BY v.source,v.kind,v.resource_key`,
      [team, entry.id],
    )
    return { kind: 'adoption', ...receipt, resources }
  }
  const saved = (
    await c.query<{
      resource: TeamResource
      digest: string
      selected: PresentationSettings | null
      current: PresentationSettings | null
      currentRevision: number
    }>(
      `SELECT v.definition AS resource,v.digest,s.settings AS selected,latest.settings AS current,
       latest.revision AS "currentRevision" FROM team_resources r JOIN team_versions v ON v.id=r.version_id
       JOIN team_resource_presentations s ON s.resource_id=r.id AND s.revision=$3
       CROSS JOIN LATERAL (SELECT revision,settings FROM team_resource_presentations x
         WHERE x.resource_id=r.id ORDER BY x.revision DESC LIMIT 1) latest
       WHERE r.team_id=$1 AND r.id=$2`,
      [team, entry.id, entry.revision],
    )
  ).rows[0]
  if (!saved) throw new HttpError(404, 'configuration_entry_not_found')
  const { title, source, key: resourceKey, version } = saved.resource
  const original = defaultPresentation(saved.resource)!
  const selected = saved.selected ?? original,
    current = saved.current ?? original
  return {
    kind: 'presentation',
    title,
    source,
    key: resourceKey,
    version,
    digest: saved.digest,
    selected: { revision: entry.revision, settings: selected },
    current: { revision: saved.currentRevision, settings: current },
    matches: canonicalJson(selected) === canonicalJson(current),
  }
}

export function mountTeamConfigurationHistory(ctx: Context) {
  const path = '/api/teams/:id/configuration-history'
  async function read<T>(input: RequestContext, get: (c: PoolClient, team: string) => Promise<T>) {
    const owner = await ctx.identity.require(input.request)
    if (input.url.searchParams.has('asEmployee')) throw new HttpError(403, 'team_owner_required')
    input.response.setHeader('cache-control', 'no-store')
    return ctx.database.transaction(async (c) => {
      await c.query('SET TRANSACTION ISOLATION LEVEL REPEATABLE READ, READ ONLY')
      const team = await requireFormalTeam(c, owner, input.params.id!)
      return get(c, team.id)
    })
  }
  ctx.http.route(ctx, 'GET', path, (input) =>
    read(input, (c, team) => list(c, team, input.url.searchParams.get('before'))),
  )
  ctx.http.route(ctx, 'GET', path + '/:entry', (input) =>
    read(input, (c, team) => record(c, team, input.params.entry!)),
  )
}
