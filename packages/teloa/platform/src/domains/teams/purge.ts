import type { Context } from 'cordis'
import pg from 'pg'
import { purgeTeamInput, teamPurgeReceipt, type TeamPurgeReceipt } from '@teloa/protocol'
import { canonicalJson, sha256 } from '@teloa/protocol/node'
import { z } from 'zod'
import { appendWorkbenchChange } from '../events/index.ts'
import { HttpError, jsonBody } from '../http/index.ts'
import { lockTeamRemoval } from './lifecycle.ts'
import { readTeamPurgeImpact } from './purge-preview.ts'
import { deletePrivateTeamData } from './purge-data.ts'

declare module 'cordis' {
  interface Events {
    'team-purged': (nodes: string[]) => void
  }
}

export function mountTeamPurge(ctx: Context) {
  ctx.http.route(
    ctx,
    'GET',
    '/api/teams/:id/purge/requests/:requestId',
    async ({ request, response, params, url }) => {
      const owner = await ctx.identity.requireOwnerView(request, url)
      const identity = z.object({ id: z.uuid(), requestId: z.uuid() }).safeParse(params)
      if (!identity.success) throw new HttpError(404, 'team_purge_request_not_found')
      const { id, requestId } = identity.data
      response.setHeader('cache-control', 'no-store')
      const { rows } = await ctx.database.pool.query<{ receipt: TeamPurgeReceipt | null }>(
        `SELECT p.receipt FROM teams t LEFT JOIN team_purge_requests p
         ON p.team_id=t.id AND p.workspace_id=t.workspace_id AND p.request_id=$4 AND p.owner_id=$3
       WHERE t.id=$1 AND t.workspace_id=$2`,
        [id, owner.workspace.id, owner.userId, requestId],
      )
      if (!rows.length) throw new HttpError(404, 'team_not_found')
      return { teamId: id, requestId, receipt: rows[0]!.receipt }
    },
  )
  ctx.http.route(ctx, 'POST', '/api/teams/:id/purge', async ({ request, params, url }) => {
    const owner = await ctx.identity.requireOwnerView(request, url)
    const id = z.uuid().safeParse(params.id)
    if (!id.success) throw new HttpError(404, 'team_not_found')
    const input = purgeTeamInput.safeParse(await jsonBody(request, 2048))
    if (!input.success) throw new HttpError(422, 'invalid_team_purge')
    const team = id.data.toLowerCase(),
      { requestId, lifecycleRevision, proof } = input.data
    const signature = sha256(canonicalJson(input.data))
    try {
      const result = await ctx.database.retryRolledBackTransaction(async (c) => {
        await lockTeamRemoval(c, team, 'exclusive')
        const current = (
          await c.query<{
            id: string
            is_general: boolean
            is_example: boolean
            removed_at: Date | null
            archived_at: Date | null
            lifecycle_revision: number
          }>(
            `SELECT t.id,t.is_general,t.is_example,t.removed_at,t.archived_at,t.lifecycle_revision
           FROM teams t JOIN workspaces w ON w.id=t.workspace_id
           WHERE t.id=$1 AND w.id=$2 AND w.owner_id=$3 FOR UPDATE OF t`,
            [team, owner.workspace.id, owner.userId],
          )
        ).rows[0]
        if (!current) throw new HttpError(404, 'team_not_found')
        const previous = (
          await c.query<{ signature: string; receipt: TeamPurgeReceipt }>(
            `SELECT signature,receipt FROM team_purge_requests
           WHERE team_id=$1 AND workspace_id=$2 AND owner_id=$3 AND request_id=$4`,
            [team, owner.workspace.id, owner.userId, requestId],
          )
        ).rows[0]
        if (previous) {
          if (previous.signature !== signature)
            throw new HttpError(409, 'team_purge_request_changed')
          return { receipt: previous.receipt, nodes: [] }
        }
        if (current.removed_at) throw new HttpError(404, 'team_not_found')
        if (current.is_general) throw new HttpError(409, 'general_team_is_permanent')
        if (current.is_example) throw new HttpError(409, 'formal_team_required')
        if (!current.archived_at) throw new HttpError(409, 'archived_team_required')
        if (current.lifecycle_revision !== lifecycleRevision)
          throw new HttpError(409, 'team_lifecycle_changed')
        const snapshot = await readTeamPurgeImpact(c, owner, { id: team, lifecycleRevision })
        if (snapshot.proof !== proof) throw new HttpError(409, 'team_purge_impact_changed')
        if (Object.values(snapshot.pending).some((count) => count > 0))
          throw new HttpError(409, 'team_purge_unfinished_work')
        const { nodeIds, fileIds, schedules } = await deletePrivateTeamData(
          c,
          team,
          owner.workspace.id,
        )
        const removed = (
          await c.query<{ removed_at: Date }>(
            `UPDATE teams SET name='',removed_at=clock_timestamp(),lifecycle_revision=lifecycle_revision+1
           WHERE id=$1 RETURNING removed_at`,
            [team],
          )
        ).rows[0]!
        const receipt = teamPurgeReceipt.parse({
          teamId: team,
          requestId,
          lifecycleRevision,
          purgedAt: removed.removed_at.toISOString(),
        })
        await c.query(
          `INSERT INTO team_purge_requests(team_id,workspace_id,owner_id,request_id,signature,receipt)
           VALUES($1,$2,$3,$4,$5,$6)`,
          [team, owner.workspace.id, owner.userId, requestId, signature, receipt],
        )
        await c.query(
          `INSERT INTO team_purged_files(id)
           SELECT file.id FROM unnest($1::uuid[]) AS file(id)
           WHERE NOT EXISTS(SELECT 1 FROM artifact_publication_files WHERE stored_id=file.id)
             AND NOT EXISTS(SELECT 1 FROM business_evidence WHERE stored_id=file.id)
             AND NOT EXISTS(SELECT 1 FROM conversation_attachment_uploads WHERE file_id=file.id)
             AND NOT EXISTS(SELECT 1 FROM material_versions WHERE file_id=file.id)
           ON CONFLICT DO NOTHING`,
          [fileIds],
        )
        await c.query(
          `INSERT INTO team_purged_schedules(id)
           SELECT id FROM unnest($1::text[]) AS owned(id) ON CONFLICT DO NOTHING`,
          [schedules],
        )
        await appendWorkbenchChange(c, owner.workspace.id, { kind: 'workChanged' })
        return { receipt, nodes: nodeIds }
      })
      ctx.emit('team-purged', result.nodes)
      return result.receipt
    } catch (error) {
      // Refuse the entire deletion when a surviving record still requires an owned row.
      if (error instanceof pg.DatabaseError && error.code === '23503')
        throw new HttpError(409, 'team_purge_still_referenced')
      throw error
    }
  })
}
