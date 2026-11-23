import { randomUUID } from 'node:crypto'
import type { Context } from 'cordis'
import type { PoolClient } from 'pg'
import {
  versionKey,
  type AdoptResourceDraft,
  type PreparationInput,
  type PreviewResourceDraft,
  type ResourceDraft,
  type ResourceDraftPreview,
} from '@teloa/protocol'
import { canonicalJson, sha256 } from '@teloa/protocol/node'
import { parseTeamDocument } from '../catalog/index.ts'
import { HttpError } from '../http/index.ts'
import { reference } from '../resources/index.ts'
import { requireFormalTeam, requireTeamIntake, type TeamScope } from '../teams/index.ts'
import { draft, draftMutation, requireDraftRevision } from './store.ts'

async function evaluate(
  ctx: Context,
  c: PoolClient,
  owner: TeamScope,
  row: ResourceDraft,
  input: PreviewResourceDraft,
) {
  requireDraftRevision(row, input.expectedRevision)
  const parsed = parseTeamDocument(row.document),
    source = { kind: 'file' as const, document: row.document },
    bundle = { parsed, origin: 'file' as const, review: 'unreviewed' as const }
  if (!row.targetTeamId && input.selected) throw new HttpError(422, 'new_team_requires_whole_draft')
  if (input.selected && new Set(input.selected.map(versionKey)).size !== input.selected.length)
    throw new HttpError(422, 'duplicate_resource_selection')
  const targetName = row.targetTeamId
    ? (await requireFormalTeam(c, owner, row.targetTeamId)).name
    : row.title
  const target: PreparationInput['target'] = row.targetTeamId
    ? {
        mode: 'add-resources',
        teamId: row.targetTeamId,
        selected: input.selected ?? parsed.manifest.resources.map(reference),
      }
    : { mode: 'new-team', name: row.title }
  const preview = await ctx.teams.previewIn(c, owner, { source, target }, bundle)
  // A concurrent change to the target can invalidate a previously reviewed dependency or version.
  const previewDigest = sha256(
    canonicalJson({ id: row.id, revision: row.revision, target, targetName, preview }),
  )
  const view: ResourceDraftPreview = {
    ...preview,
    revision: row.revision,
    targetTeamId: row.targetTeamId,
    targetName,
    previewDigest,
    canAdopt: !preview.conflicts.length,
  }
  return { view, bundle, target, source }
}
export async function previewDraft(
  ctx: Context,
  c: PoolClient,
  owner: TeamScope,
  id: string,
  input: PreviewResourceDraft,
) {
  return (await evaluate(ctx, c, owner, await draft(c, owner, id), input)).view
}
export async function adoptDraft(
  ctx: Context,
  c: PoolClient,
  owner: TeamScope,
  id: string,
  input: AdoptResourceDraft,
) {
  return draftMutation(c, owner, input.requestId, { adopt: id, input }, async () => {
    await c.query('SELECT pg_advisory_xact_lock(hashtextextended($1,0))', [
      'prepare:' + owner.workspace.id,
    ])
    const row = await draft(c, owner, id, true)
    if (row.targetTeamId) await requireTeamIntake(c, row.targetTeamId)
    const { view, bundle, target, source } = await evaluate(ctx, c, owner, row, input)
    if (view.previewDigest !== input.previewDigest)
      throw new HttpError(409, 'resource_draft_preview_changed')
    if (!view.canAdopt) throw new HttpError(409, 'resource_version_conflict')
    const prepared = await ctx.teams.adoptIn(
      c,
      owner,
      {
        source,
        target,
        requestId: randomUUID(),
        digest: view.digest,
        createAnother: input.createAnother,
      },
      bundle,
      false,
    )
    await c.query(
      `UPDATE team_resource_drafts SET status='adopted',adopted_team=$2,preparation_id=$3,revision=revision+1,
      updated_at=clock_timestamp() WHERE id=$1`,
      [id, prepared.teamId, prepared.id],
    )
    return {
      id,
      revision: row.revision + 1,
      status: 'adopted',
      teamId: prepared.teamId,
      preparationId: prepared.id,
    }
  })
}
