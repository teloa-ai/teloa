import type { Context } from 'cordis'
import type { PoolClient } from 'pg'
import { z } from 'zod'
import {
  editDailyMemory,
  type DailyMemoryConversation,
  type DailyMemorySettings,
} from '@teloa/protocol'
import { canonicalJson, sha256 } from '@teloa/protocol/node'
import { appendWorkbenchChange } from '../events/index.ts'
import { HttpError, jsonBody } from '../http/index.ts'
import type { TeamScope } from '../teams/index.ts'

const columns = 'v.id,v.title,v.primary_chat AS primary,v.archived'
const path = '/api/memory-extractions/daily'
const pageSize = 30
type Selection = z.infer<typeof editDailyMemory>

async function settings(
  ctx: Context,
  c: PoolClient,
  owner: TeamScope,
): Promise<DailyMemorySettings> {
  const scope = owner.workspace.id
  const current = (
    await c.query<Omit<DailyMemorySettings, 'conversations'>>(
      `SELECT revision,enabled,to_char(local_time,'HH24:MI') AS "localTime",timezone
       FROM daily_memory_settings WHERE workspace_id=$1 FOR SHARE`,
      [scope],
    )
  ).rows[0]
  if (!current) {
    const profile = await ctx.profiles.read(c, owner)
    return {
      revision: 0,
      enabled: false,
      localTime: '23:30',
      timezone: profile.basics.timeZone ?? 'UTC',
      conversations: [],
    }
  }
  const { rows } = await c.query<DailyMemoryConversation>(
    'SELECT ' +
      columns +
      ` FROM daily_memory_choices g JOIN daily_memory_candidates v ON v.id=g.conversation_id AND v.workspace_id=g.workspace_id
      WHERE g.workspace_id=$1 AND v.owner_id=$2 ORDER BY v.id`,
    [scope, owner.userId],
  )
  return { ...current, conversations: rows }
}

async function choose(ctx: Context, c: PoolClient, owner: TeamScope, input: Selection) {
  const { requestId, expectedRevision, ...desired } = input
  const scope = owner.workspace.id
  // Serialize the first opt-in as well as later edits without blocking unrelated quota or pause decisions.
  const guarded = await c.query(
    'SELECT pg_advisory_xact_lock(hashtextextended(id::text,723541)) FROM workspaces WHERE id=$1 AND owner_id=$2',
    [scope, owner.userId],
  )
  if (!guarded.rowCount) throw new HttpError(404, 'workspace_missing')
  const signature = sha256(canonicalJson({ expectedRevision, ...desired }))
  const prior = (
    await c.query<{ signature: string; revision: number }>(
      'SELECT signature,revision FROM daily_memory_setting_receipts WHERE workspace_id=$1 AND request_id=$2',
      [scope, requestId],
    )
  ).rows[0]
  if (prior) {
    if (prior.signature !== signature) throw new HttpError(409, 'daily_memory_request_changed')
    return { revision: prior.revision }
  }
  const current = await settings(ctx, c, owner)
  if (current.revision !== expectedRevision)
    throw new HttpError(409, 'daily_memory_settings_changed')
  const allowed = await c.query(
    'SELECT id FROM daily_memory_candidates WHERE workspace_id=$1 AND owner_id=$2 AND id=ANY($3::uuid[])',
    [scope, owner.userId, desired.conversationIds],
  )
  if (allowed.rowCount !== desired.conversationIds.length)
    throw new HttpError(404, 'private_conversation_unavailable')
  const before = {
    enabled: current.enabled,
    localTime: current.localTime,
    timezone: current.timezone,
    conversationIds: current.conversations.map((v) => v.id),
  }
  let revision = current.revision
  if (canonicalJson(before) !== canonicalJson(desired)) {
    revision++
    await c.query(
      `INSERT INTO daily_memory_settings(workspace_id,revision,enabled,local_time,timezone) VALUES($1,$2,$3,$4,$5)
       ON CONFLICT(workspace_id) DO UPDATE SET revision=excluded.revision,enabled=excluded.enabled,local_time=excluded.local_time,timezone=excluded.timezone,effective_at=clock_timestamp()`,
      [scope, revision, desired.enabled, desired.localTime, desired.timezone],
    )
    // Enabling after a pause creates a new grant, even for a conversation selected both times.
    await c.query(
      'DELETE FROM daily_memory_choices WHERE workspace_id=$1 AND ($3 OR NOT conversation_id=ANY($2::uuid[]))',
      [scope, desired.conversationIds, desired.enabled && !current.enabled],
    )
    await c.query(
      `INSERT INTO daily_memory_choices(workspace_id,conversation_id)
       SELECT $1,id FROM unnest($2::uuid[]) picked(id) ON CONFLICT DO NOTHING`,
      [scope, desired.conversationIds],
    )
    await appendWorkbenchChange(c, scope, { kind: 'workChanged' })
  }
  await c.query(
    'INSERT INTO daily_memory_setting_receipts(workspace_id,request_id,signature,revision) VALUES($1,$2,$3,$4)',
    [scope, requestId, signature, revision],
  )
  return { revision }
}

export function registerDailyMemorySettings(ctx: Context) {
  ctx.http.route(ctx, 'GET', path, async ({ request, url }) => {
    const owner = await ctx.identity.require(request)
    if (url.searchParams.has('asEmployee')) throw new HttpError(403, 'memory_owner_required')
    return ctx.database.transaction((c) => settings(ctx, c, owner))
  })
  ctx.http.route(ctx, 'PUT', path, async ({ request, url }) => {
    const owner = await ctx.identity.require(request)
    if (url.searchParams.has('asEmployee')) throw new HttpError(403, 'memory_owner_required')
    const input = editDailyMemory.safeParse(await jsonBody(request))
    if (!input.success) throw new HttpError(422, 'invalid_daily_memory_settings')
    return ctx.database.transaction((c) => choose(ctx, c, owner, input.data))
  })
  ctx.http.route(ctx, 'GET', path + '/changes/:id', async ({ request, url, params }) => {
    const owner = await ctx.identity.require(request)
    if (url.searchParams.has('asEmployee')) throw new HttpError(403, 'memory_owner_required')
    const { rows } = await ctx.database.pool.query<{ revision: number }>(
      'SELECT r.revision FROM daily_memory_setting_receipts r JOIN workspaces w ON w.id=r.workspace_id WHERE w.id=$1 AND w.owner_id=$2 AND r.request_id::text=$3',
      [owner.workspace.id, owner.userId, params.id],
    )
    if (!rows[0]) throw new HttpError(404, 'daily_memory_receipt_missing')
    return rows[0]
  })
  ctx.http.route(ctx, 'GET', path + '/conversations', async ({ request, url }) => {
    const owner = await ctx.identity.require(request)
    if (url.searchParams.has('asEmployee')) throw new HttpError(403, 'memory_owner_required')
    const after = url.searchParams.get('after'),
      q = url.searchParams.get('q')?.trim() ?? ''
    if (
      (after !== null && !z.uuid().safeParse(after).success) ||
      q.length > 240 ||
      q.includes('\0')
    )
      throw new HttpError(422, 'invalid_conversation_search')
    const { rows } = await ctx.database.pool.query<DailyMemoryConversation>(
      'SELECT ' +
        columns +
        ` FROM daily_memory_candidates v
        WHERE v.workspace_id=$1 AND v.owner_id=$2 AND ($3::uuid IS NULL OR v.id>$3)
          AND ($4='' OR strpos(lower(coalesce(v.title,'')),lower($4))>0)
        ORDER BY v.id LIMIT $5`,
      [owner.workspace.id, owner.userId, after, q, pageSize + 1],
    )
    const items = rows.slice(0, pageSize)
    return { items, next: rows.length > pageSize ? items.at(-1)!.id : null }
  })
}
