import type { Context } from 'cordis'
import { z } from 'zod'
import {
  teamDirectoryQuery,
  type TeamDirectoryQuery,
  type DirectoryTeamCard,
  type DirectoryEmployeeCard,
  type WorkDirectoryPage,
} from '@teloa/protocol'
import { canonicalJson, sha256 } from '@teloa/protocol/node'
import type { TeamScope } from '../teams/index.ts'
import { HttpError } from '../http/index.ts'
import { tasks } from './queries.ts'

const cursorSchema = z.tuple([z.hash('sha256'), z.int().min(0).max(2), z.string(), z.uuid()])
const scopeSql = `WITH teams AS MATERIALIZED (
  SELECT t.id,t.name,t.is_general,t.is_example,t.archived_at FROM visible_teams t JOIN workspaces w ON w.id=t.workspace_id
  WHERE w.id=$1 AND w.owner_id=$2 AND (t.archived_at IS NOT NULL)=$3 AND ($4::uuid IS NULL OR t.id=$4)
), work AS MATERIALIZED (
 SELECT t.* FROM (${tasks}) t JOIN teams d ON d.id=t."teamId"
 WHERE t.workspace=$1 AND t.owner=$2 AND t.state NOT IN('completed','cancelled')
)`
const teamRows = `SELECT d.id,d.name,CASE WHEN d.is_general THEN 0 WHEN d.is_example THEN 2 ELSE 1 END AS rank,
  jsonb_build_object('kind','team','id',d.id,'name',d.name,'isGeneral',d.is_general,'isExample',d.is_example,'archived',d.archived_at IS NOT NULL,
   'employeeCount',(SELECT count(*) FROM team_employees e WHERE e.team_id=d.id),
   'employees',coalesce((SELECT jsonb_agg(to_jsonb(staff) ORDER BY name,id) FROM (SELECT e.id,e.name,e.avatar_key AS "avatarKey" FROM current_employee_profiles e WHERE e.team_id=d.id ORDER BY e.name,e.id LIMIT 5) staff),'[]'::jsonb),
   'sources',(SELECT count(*) FROM business_sources s WHERE s.team_id=d.id),
   'hasSourceDefinition',EXISTS(SELECT 1 FROM team_resources r WHERE r.team_id=d.id AND r.kind='data-source'),
   'activeWork',(SELECT count(*) FROM work WHERE work."teamId"=d.id),
   'attention',(SELECT count(*) FROM work WHERE work."teamId"=d.id AND work.attention IS NOT NULL),
   'plans',(SELECT count(*) FROM team_resources p WHERE p.team_id=d.id AND p.kind='plan' AND p.enabled)) AS item
  FROM teams d WHERE strpos(lower(d.name),lower($5))>0`
const employeeRows = `SELECT e.id,e.name,CASE WHEN d.is_example THEN 2 ELSE 1 END AS rank,
   jsonb_build_object('kind','employee','id',e.id,'name',e.name,'status',e.status,'teamId',d.id,'teamName',d.name,'isExample',d.is_example,
     'duties',e.definition->>'duties','avatarKey',e.avatar_key,
     'task',CASE WHEN current_task.id IS NOT NULL THEN jsonb_build_object('id',current_task.id,'title',current_task.title) END) AS item
   FROM teams d JOIN current_employee_profiles e ON e.team_id=d.id
   LEFT JOIN LATERAL (SELECT work.id,work.title FROM work
     WHERE work."teamId"=d.id AND work."employeeId"=e.id AND NOT work."ownerHandles"
     ORDER BY work."updatedAt" DESC,work.id LIMIT 1) current_task ON true
   WHERE (strpos(lower(concat_ws(' ',e.name,d.name,e.definition->>'duties',e.definition->>'scope')),lower($5))>0
     OR EXISTS (
       SELECT 1 FROM team_resources template JOIN team_versions tv ON tv.id=template.version_id
       CROSS JOIN LATERAL jsonb_array_elements(tv.definition->'dependencies') dep
       JOIN team_resources skill ON skill.team_id=e.team_id AND skill.kind='skill'
         AND skill.skill_detached_at IS NULL
         AND skill.source=dep->'resource'->>'source' AND skill.resource_key=dep->'resource'->>'key'
       JOIN team_versions sv ON sv.id=skill.version_id AND sv.version=dep->'resource'->>'version'
       WHERE template.id=e.resource_id AND dep->'resource'->>'kind'='skill'
         AND strpos(lower(sv.definition->>'title'),lower($5))>0))
     AND ($11::uuid IS NULL OR e.id=$11)
     AND (NOT $12::boolean OR e.status<>'retired' OR e.id=$13::uuid)
     AND ($10::text='all' OR ($10='busy' AND current_task.id IS NOT NULL) OR ($10='paused' AND e.status='paused'))`

// The cursor names an employee and the original ordering fields. Duties can be 32,000
// characters, so keep them in the database and resolve the anchor in the same read as the page.
function rosterPage(
  locale: NonNullable<TeamDirectoryQuery['locale']>,
  sort: NonNullable<TeamDirectoryQuery['sort']>,
) {
  const collation = `COLLATE "teloa_roster_${locale}"`
  const duty = sort === 'duty' ? "item->>'duties'" : "''::text"
  const fields = 'rank, duty, name, text_id, id'
  const stamp = "encode(sha256(convert_to(jsonb_build_array(name,duty)::text,'UTF8')),'hex')"
  return `, keyed AS MATERIALIZED (
    SELECT rank,(${duty}) ${collation} AS duty,name ${collation} AS name,id::text ${collation} AS text_id,id,item FROM matches
  ), anchor AS (SELECT ${fields} FROM keyed WHERE id=$8::uuid AND rank=$6::int AND ${stamp}=$7),
  page AS (SELECT * FROM keyed WHERE $8::uuid IS NULL OR (${fields})>(SELECT ${fields} FROM anchor)
    ORDER BY ${fields} LIMIT $9)
  SELECT (SELECT count(*)::int FROM keyed) AS total,$8::uuid IS NULL OR EXISTS(SELECT 1 FROM anchor) AS valid,
    coalesce((SELECT jsonb_agg(jsonb_build_object('id',id,'rank',rank,'item',item,'cursorValue',${stamp}) ORDER BY ${fields}) FROM page),'[]') AS rows`
}
async function directory(
  ctx: Context,
  owner: TeamScope,
  input: TeamDirectoryQuery,
): Promise<WorkDirectoryPage<DirectoryTeamCard | DirectoryEmployeeCard>> {
  const scope = sha256(
    canonicalJson([
      owner.userId,
      owner.workspace.id,
      input.view,
      input.state,
      input.team ?? null,
      input.q,
      ...(input.sort ? [{ sort: input.sort, locale: input.locale }] : []),
      ...(input.status === 'all' ? [] : [input.status]),
      ...(input.employee ? [input.employee] : []),
      ...(input.hideRetired ? [{ hideRetired: true, selected: input.selected ?? null }] : []),
    ]),
  )
  let after: z.infer<typeof cursorSchema> | undefined
  if (input.cursor) {
    try {
      after = cursorSchema.parse(
        JSON.parse(Buffer.from(input.cursor, 'base64url').toString('utf8')),
      )
    } catch {
      throw new HttpError(400, 'invalid_team_directory_cursor')
    }
    if (after[0] !== scope) throw new HttpError(400, 'invalid_team_directory_cursor')
  }
  type Row = {
    rank: number
    cursorValue: string
    id: string
    item: DirectoryTeamCard | DirectoryEmployeeCard
  }
  const pageQuery =
    input.locale && input.sort
      ? rosterPage(input.locale, input.sort)
      : `, page AS (
      SELECT * FROM matches WHERE $6::int IS NULL OR (rank,lower(name) COLLATE "C",id)>($6,lower($7) COLLATE "C",$8::uuid)
      ORDER BY rank,lower(name) COLLATE "C",id LIMIT $9)
      SELECT (SELECT count(*)::int FROM matches) AS total,coalesce((SELECT jsonb_agg(jsonb_build_object('id',id,'rank',rank,'item',item,'cursorValue',name)
      ORDER BY rank,lower(name) COLLATE "C",id) FROM page),'[]') AS rows`
  const result = await ctx.database.pool.query<{ total: number; rows: Row[]; valid?: boolean }>(
    scopeSql +
      `, matches AS MATERIALIZED (` +
      (input.view === 'teams' ? teamRows : employeeRows) +
      ')' +
      pageQuery,
    [
      owner.workspace.id,
      owner.userId,
      input.state === 'archived',
      input.team ?? null,
      input.q,
      after?.[1] ?? null,
      after?.[2] ?? null,
      after?.[3] ?? null,
      input.limit + 1,
      ...(input.view === 'employees'
        ? [input.status, input.employee ?? null, input.hideRetired, input.selected ?? null]
        : []),
    ],
  )
  const { total, rows, valid } = result.rows[0]!,
    page = rows.slice(0, input.limit),
    last = page.at(-1)
  if (valid === false) throw new HttpError(400, 'invalid_team_directory_cursor')
  return {
    total,
    items: page.map((row) => row.item),
    next:
      rows.length > input.limit && last
        ? Buffer.from(JSON.stringify([scope, last.rank, last.cursorValue, last.id])).toString(
            'base64url',
          )
        : null,
  }
}
export function mountTeamDirectory(ctx: Context) {
  ctx.http.route(ctx, 'GET', '/api/work/team-directory', async ({ request, url }) => {
    const owner = await ctx.identity.require(request)
    if (url.searchParams.has('asEmployee')) throw new HttpError(403, 'owner_required')
    const query = teamDirectoryQuery.safeParse(Object.fromEntries(url.searchParams))
    if (!query.success) throw new HttpError(400, 'invalid_team_directory_query')
    return directory(ctx, owner, query.data)
  })
}
