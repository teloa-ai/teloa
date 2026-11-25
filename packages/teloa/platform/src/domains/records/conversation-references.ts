import { randomUUID } from 'node:crypto'
import type { Context } from 'cordis'
import type { PoolClient } from 'pg'
import {
  conversationRecordReference,
  prepareRecordConversation,
  type ConversationRecordReference,
  type ConversationRecordCard,
} from '@teloa/protocol'
import { canonicalJson, sha256 } from '@teloa/protocol/node'
import { HttpError, jsonBody } from '../http/index.ts'
import { requireFormalTeam, requireTeamIntake, type TeamScope } from '../teams/index.ts'
import { appendWorkbenchChange } from '../events/index.ts'
import { requireConversation, requireWritableConversation } from '../conversations/index.ts'
import { readRecordReferences } from './references.ts'

export async function checkConversationRecord(
  c: PoolClient,
  owner: TeamScope,
  team: string | null,
  reference: ConversationRecordReference,
): Promise<ConversationRecordCard> {
  if (!team || team !== reference.teamId)
    throw new HttpError(409, 'record_conversation_team_changed')
  const selected = await requireFormalTeam(c, owner, team)
  if (selected.isGeneral) throw new HttpError(409, 'record_conversation_team_changed')
  await requireTeamIntake(c, team)
  const [fact] = await readRecordReferences(c, team, reference.typeId, null, [reference.factId])
  if (!fact || fact.recordId !== reference.recordId || fact.recordVersionId !== reference.versionId)
    throw new HttpError(404, 'record_version_missing')
  return { reference, title: fact.title, version: fact.version }
}

/** Reuse the owner's team conversation or create one without touching a draft, model or Node. */
export function registerRecordConversations(ctx: Context) {
  ctx.http.route(ctx, 'POST', '/api/work/record-conversations', async ({ request, url }) => {
    if (url.searchParams.has('asEmployee')) throw new HttpError(403, 'owner_required')
    const owner = await ctx.identity.require(request)
    const input = prepareRecordConversation.safeParse(await jsonBody(request))
    if (!input.success) throw new HttpError(422, 'invalid_record_reference')
    const { requestId, reference, mode } = input.data
    const proof = sha256(canonicalJson({ mode, reference }))
    return ctx.database.transaction(async (c) => {
      await checkConversationRecord(c, owner, reference.teamId, reference)
      await c.query('SELECT pg_advisory_xact_lock(hashtextextended($1,0))', [
        owner.workspace.id + ':record-conversation:' + requestId,
      ])
      const prior = (
        await c.query<{ id: string; digest: string }>(
          'SELECT conversation_id AS id,digest FROM record_conversation_requests WHERE workspace_id=$1 AND owner_id=$2 AND request_id=$3',
          [owner.workspace.id, owner.userId, requestId],
        )
      ).rows[0]
      if (prior) {
        if (prior.digest !== proof) throw new HttpError(409, 'request_conflict')
        return { id: prior.id }
      }
      let id: string | undefined
      if (mode === 'recent') {
        await c.query('SELECT pg_advisory_xact_lock(hashtextextended($1,0))', [
          owner.userId + ':record-conversation:' + reference.teamId,
        ])
        id = (
          await c.query<{ id: string }>(
            `SELECT v.id FROM conversation_directory_titles v JOIN conversation_places p ON p.conversation_id=v.id
          WHERE v.owner_id=$1 AND v.workspace_id=$2 AND p.team_id=$3 AND v.archived_at IS NULL
          AND NOT EXISTS(SELECT 1 FROM employee_dialogues d WHERE d.conversation_id=v.id)
          ORDER BY COALESCE((SELECT m.created_at FROM conversation_messages m WHERE m.conversation_id=v.id ORDER BY m.sequence DESC LIMIT 1),v.created_at) DESC,v.id LIMIT 1`,
            [owner.userId, owner.workspace.id, reference.teamId],
          )
        ).rows[0]?.id
      }
      if (!id) {
        id = randomUUID()
        await c.query('INSERT INTO conversations(id,owner_id,workspace_id) VALUES($1,$2,$3)', [
          id,
          owner.userId,
          owner.workspace.id,
        ])
        await c.query(
          'INSERT INTO conversation_places(conversation_id,revision,team_id) VALUES($1,1,$2)',
          [id, reference.teamId],
        )
        await appendWorkbenchChange(c, owner.workspace.id, { kind: 'conversationDirectoryChanged' })
      }
      await c.query(
        'INSERT INTO record_conversation_requests (workspace_id,owner_id,request_id,digest,conversation_id) VALUES($1,$2,$3,$4,$5)',
        [owner.workspace.id, owner.userId, requestId, proof, id],
      )
      return { id }
    })
  })
  ctx.http.route(
    ctx,
    'GET',
    '/conversations/:id/record-reference',
    async ({ request, params, url }) => {
      const owner = await ctx.identity.require(request)
      if (url.searchParams.has('asEmployee')) throw new HttpError(403, 'owner_required')
      const input = conversationRecordReference.safeParse(Object.fromEntries(url.searchParams))
      if (!input.success) throw new HttpError(422, 'invalid_record_reference')
      return ctx.database.transaction(async (c) => {
        await requireConversation(c, owner, params.id!)
        await requireWritableConversation(c, params.id!)
        const {
          rows: [source],
        } = await c.query<{ team_id: string }>(
          `SELECT p.team_id FROM conversation_directory_titles v JOIN conversation_places p ON p.conversation_id=v.id WHERE v.id::text=$1 AND v.owner_id=$2 AND v.workspace_id=$3 AND v.archived_at IS NULL AND NOT EXISTS(SELECT 1 FROM employee_dialogues e WHERE e.conversation_id=v.id) FOR SHARE OF p`,
          [params.id, owner.userId, owner.workspace.id],
        )
        if (!source) throw new HttpError(404, 'conversation_not_found')
        return checkConversationRecord(c, owner, source.team_id, input.data)
      })
    },
  )
}
