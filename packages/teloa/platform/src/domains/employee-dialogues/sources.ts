import type { Context } from 'cordis'
import type { PoolClient } from 'pg'
import type {
  DialogueMaterialSource,
  DialogueMaterialSourcePage,
  DialogueMaterialExcerptPage,
} from '@teloa/protocol'
import { requireConversation, messageRange, messageSequence } from '../conversations/index.ts'
import { registerCitationHistory } from './citation-history.ts'
import { HttpError } from '../http/index.ts'
import {
  readMaterialExcerpts,
  readableProjectShare,
  teamMaterialVersion,
  type IssuedMaterialPassage,
} from '../materials/index.ts'

export async function recordDialoguePassages(
  c: PoolClient,
  execution: string,
  direct: boolean,
  items: IssuedMaterialPassage[],
) {
  if (!items.length) return
  await c.query(
    `INSERT INTO dialogue_material_sources(execution_id,document_id,version,passage_start,passage_end,direct_read,team_issued,project_share_id,project_direct)
     SELECT $1,document,edition,start_at,end_at,$6 AND share_id IS NULL,share_id IS NULL,share_id,$6 AND share_id IS NOT NULL
     FROM unnest($2::uuid[],$3::int[],$4::int[],$5::int[],$7::uuid[]) AS p(document,edition,start_at,end_at,share_id)
     ON CONFLICT(execution_id,document_id,version,passage_start,passage_end) DO UPDATE SET
       direct_read=dialogue_material_sources.direct_read OR excluded.direct_read,
       team_issued=dialogue_material_sources.team_issued OR excluded.team_issued,
       project_direct=CASE WHEN excluded.project_share_id IS NOT NULL AND excluded.project_share_id IS DISTINCT FROM dialogue_material_sources.project_share_id THEN excluded.project_direct ELSE dialogue_material_sources.project_direct OR excluded.project_direct END,
       project_share_id=coalesce(excluded.project_share_id,dialogue_material_sources.project_share_id)`,
    [
      execution,
      items.map((p) => p.documentId),
      items.map((p) => p.version),
      items.map((p) => p.start),
      items.map((p) => p.end),
      direct,
      items.map((p) => p.projectShareId ?? null),
    ],
  )
}

const columns =
  'id,message_id AS "messageId",document_id AS "documentId",version,title,digest,passage_start AS start,passage_end AS "end"'

export function registerDialogueMaterialSources(ctx: Context) {
  registerCitationHistory(ctx)
  ctx.http.route(
    ctx,
    'GET',
    '/conversations/:id/material-sources',
    async ({ request, params, url }) => {
      const owner = await ctx.identity.require(request)
      const { from, through } = messageRange(url)
      const after = url.searchParams.has('after')
        ? messageSequence(url.searchParams.get('after'))
        : '0'
      await requireConversation(ctx.database.pool, owner, params.id!)
      const { rows } = await ctx.database.pool.query<DialogueMaterialSource & { position: string }>(
        'SELECT ' +
          columns +
          `,position::text AS position FROM visible_dialogue_material_sources
        WHERE conversation_id=$1 AND owner_id=$2 AND workspace_id=$3 AND sequence BETWEEN $4 AND $5
        AND position>$6::bigint ORDER BY visible_dialogue_material_sources.position LIMIT 65`,
        [params.id, owner.userId, owner.workspace.id, from, through, after],
      )
      const items = rows
        .slice(0, 64)
        .map(({ id, messageId, documentId, version, title, digest, start, end }) => ({
          id,
          messageId,
          documentId,
          version,
          title,
          digest,
          start,
          end,
        }))
      return {
        conversationId: params.id!,
        items,
        next: rows.length > 64 ? rows[63]!.position : null,
      } satisfies DialogueMaterialSourcePage
    },
  )
  ctx.http.route(
    ctx,
    'GET',
    '/conversations/:id/messages/:message/material-sources/:source',
    async ({ request, params, url }) => {
      const owner = await ctx.identity.require(request)
      const after = url.searchParams.has('after')
        ? messageSequence(url.searchParams.get('after'))
        : '0'
      return ctx.database.transaction(async (c) => {
        const row = (
          await c.query<
            DialogueMaterialSource & {
              team: string
              employee: string
              direct: boolean
              project: string | null
              share: string | null
            }
          >(
            'SELECT ' +
              columns +
              `,team_id AS team,employee_id AS employee,direct_read AS direct,project_id AS project,project_share AS share FROM visible_dialogue_material_sources
         WHERE id::text=$1 AND message_id::text=$2 AND conversation_id::text=$3 AND owner_id=$4 AND workspace_id=$5`,
            [params.source, params.message, params.id, owner.userId, owner.workspace.id],
          )
        ).rows[0]
        if (!row) throw new HttpError(404, 'dialogue_material_source_unavailable')
        if (
          row.share &&
          !(await readableProjectShare(
            c,
            owner,
            row.project,
            row.team,
            row.employee,
            row.documentId,
            row.version,
            row.share,
            !row.direct,
          ))
        )
          throw new HttpError(404, 'dialogue_material_source_unavailable')
        const edition = row.share
          ? await ctx.materials.version(c, row.documentId, row.version)
          : await teamMaterialVersion(
              ctx.materials,
              c,
              owner,
              row.team,
              row.documentId,
              row.version,
              row.employee,
              { searchable: !row.direct },
            )
        const { rows } = await c.query<{ start: number; end: number; position: string }>(
          `SELECT passage_start AS start,passage_end AS "end",position::text AS position FROM visible_dialogue_material_sources
           WHERE message_id=$1 AND document_id=$2 AND version=$3 AND conversation_id=$4 AND owner_id=$5 AND workspace_id=$6
             AND position>$7::bigint ORDER BY visible_dialogue_material_sources.position LIMIT 17`,
          [
            row.messageId,
            row.documentId,
            row.version,
            params.id,
            owner.userId,
            owner.workspace.id,
            after,
          ],
        )
        const items = await readMaterialExcerpts(ctx.materials, edition, rows.slice(0, 16))
        return {
          conversationId: params.id!,
          messageId: row.messageId,
          sourceId: row.id,
          items,
          next: rows.length > 16 ? rows[15]!.position : null,
        } satisfies DialogueMaterialExcerptPage
      })
    },
  )
}
