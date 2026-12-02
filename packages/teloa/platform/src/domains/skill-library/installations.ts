import type { Context } from 'cordis'
import { z } from 'zod'
import type { SkillEditionUsagePage, TeamSkillInstallation } from '@teloa/protocol'
import { HttpError } from '../http/index.ts'

export async function teamsUsingEdition(
  ctx: Context,
  workspace: string,
  edition: string,
  after: string | null,
): Promise<SkillEditionUsagePage> {
  if (!z.uuid().safeParse(edition).success) throw new HttpError(404, 'local_skill_missing')
  if (after !== null && !z.uuid().safeParse(after).success)
    throw new HttpError(400, 'invalid_skill_installation_filter')
  const { rows } = await ctx.database.pool.query<Pick<SkillEditionUsagePage, 'items' | 'total'>>(
    `WITH uses AS (
       SELECT b.resource_id AS id,t.id AS "teamId",t.name AS "teamName"
       FROM bound_team_skill_directories b JOIN visible_teams t ON t.id=b.team_id
       JOIN team_resources r ON r.id=b.resource_id AND r.skill_detached_at IS NULL
       WHERE b.workspace_id=$1 AND b.edition_id=$2 AND NOT t.is_example
     ), page AS (
       SELECT * FROM uses WHERE $3::uuid IS NULL OR id>$3 ORDER BY id LIMIT 51
     )
     SELECT (SELECT count(*)::int FROM uses) AS total,
       (SELECT coalesce(jsonb_agg(page ORDER BY id),'[]'::jsonb) FROM page) AS items
     FROM local_skill_editions WHERE workspace_id=$1 AND id=$2 AND saved_at IS NOT NULL`,
    [workspace, edition, after],
  )
  const usage = rows[0]
  if (!usage) throw new HttpError(404, 'local_skill_missing')
  return {
    edition,
    after,
    total: usage.total,
    items: usage.items.slice(0, 50),
    next: usage.items.length > 50 ? usage.items[49]!.id : null,
  }
}

export async function teamSkillInstallations(
  ctx: Context,
  workspace: string,
  params: URLSearchParams,
) {
  const after = params.get('after'),
    query = (params.get('q') ?? '').trim(),
    status = params.get('status') ?? 'all'
  if (
    (after !== null && !z.uuid().safeParse(after).success) ||
    query.length > 240 ||
    !['all', 'installed', 'preparing'].includes(status)
  )
    throw new HttpError(400, 'invalid_skill_installation_filter')
  const rows = (
    await ctx.database.pool.query<TeamSkillInstallation>(
      `SELECT r.id,t.id AS "teamId",t.name AS "teamName",v.resource_key AS key,v.definition->>'title' AS title,v.version,
       b.edition_id AS "editionId", CASE WHEN b.edition_id IS NOT NULL THEN 'ready' WHEN a.verified_at IS NOT NULL THEN 'program-staged' WHEN v.definition->'definition' ? 'program' THEN 'program-required' ELSE 'directory-required' END AS state
     FROM team_resources r JOIN visible_teams t ON t.id=r.team_id JOIN team_versions v ON v.id=r.version_id
     LEFT JOIN bound_team_skill_directories b ON b.resource_id=r.id AND b.workspace_id=t.workspace_id
     LEFT JOIN team_resource_artifacts a ON a.resource_id=r.id AND a.version_id=v.id
     WHERE t.workspace_id=$1 AND NOT t.is_example AND r.kind='skill'
       AND r.skill_detached_at IS NULL
       AND v.definition->'definition' ?| ARRAY['directory','program'] AND ($2::uuid IS NULL OR r.id>$2)
       AND ($3='all' OR (b.edition_id IS NOT NULL)=($3='installed'))
       AND position(lower($4) in lower(concat_ws(' ',r.id,v.resource_key,v.definition->>'title',t.name,v.version)))>0
     ORDER BY r.id LIMIT 51`,
      [workspace, after, status, query],
    )
  ).rows
  return { items: rows.slice(0, 50), next: rows.length > 50 ? rows[49]!.id : null }
}
