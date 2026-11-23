import type { Context } from 'cordis'
import type { PoolClient } from 'pg'
import {
  versionKey,
  defaultPresentation,
  presentationFits,
  previewPresentation,
  savePresentation,
  type PresentationEdition,
  type PresentationPreviewInput,
  type PresentationReview,
  type PresentationSaveInput,
} from '@teloa/protocol'
import { canonicalJson, sha256 } from '@teloa/protocol/node'
import { appendWorkbenchChange } from '../events/index.ts'
import { HttpError, jsonBody } from '../http/index.ts'
import type { Adopted } from '../resources/index.ts'
import { requireFormalTeam, type TeamScope } from '../teams/index.ts'

async function target(
  ctx: Context,
  c: PoolClient,
  owner: TeamScope,
  team: string,
  resource: string,
  lock = false,
) {
  await requireFormalTeam(c, owner, team)
  if (lock)
    await c.query('SELECT id FROM team_resources WHERE team_id=$1 AND id::text=$2 FOR UPDATE', [
      team,
      resource,
    ])
  const resources = await ctx.teamResources.adopted(c, team)
  const item = resources.find((r) => r.id === resource)
  if (!item || !defaultPresentation(item.resource))
    throw new HttpError(404, 'presentation_not_found')
  return { item, resources }
}
function preview(
  team: string,
  item: Adopted,
  resources: Adopted[],
  input: PresentationPreviewInput,
): PresentationReview {
  if (item.settingsRevision !== input.expectedRevision)
    throw new HttpError(409, 'team_presentation_changed')
  const original = defaultPresentation(item.resource)!
  if (input.settings) {
    const byKey = new Map(resources.map((r) => [versionKey(r.resource), r.resource]))
    if (!presentationFits(item.resource, input.settings, (ref) => byKey.get(versionKey(ref))))
      throw new HttpError(422, 'invalid_team_presentation')
  }
  const after = input.settings ?? original,
    before = item.settings ?? original
  const previewDigest = sha256(
    canonicalJson({
      team,
      resource: item.id,
      digest: item.digest,
      revision: item.settingsRevision,
      after,
    }),
  )
  return { before, after, previewDigest, revision: item.settingsRevision }
}
async function save(
  ctx: Context,
  c: PoolClient,
  owner: TeamScope,
  team: string,
  id: string,
  input: PresentationSaveInput,
) {
  const { item, resources } = await target(ctx, c, owner, team, id, true)
  const signature = sha256(canonicalJson(input))
  const prior = (
    await c.query<{ signature: string; revision: number }>(
      'SELECT signature,revision FROM team_presentation_receipts WHERE resource_id=$1 AND request_id=$2',
      [id, input.requestId],
    )
  ).rows[0]
  if (prior) {
    if (prior.signature !== signature) throw new HttpError(409, 'presentation_request_changed')
    return { revision: prior.revision }
  }
  const review = preview(team, item, resources, input)
  if (input.previewDigest !== review.previewDigest)
    throw new HttpError(409, 'presentation_preview_changed')
  const settings =
    canonicalJson(review.after) === canonicalJson(defaultPresentation(item.resource))
      ? null
      : review.after
  let revision = item.settingsRevision
  if (canonicalJson(item.settings) !== canonicalJson(settings)) {
    revision++
    await c.query(
      'INSERT INTO team_resource_presentations(resource_id,revision,settings) VALUES($1,$2,$3)',
      [id, revision, settings],
    )
    await appendWorkbenchChange(c, owner.workspace.id, { kind: 'workChanged' })
  }
  await c.query(
    'INSERT INTO team_presentation_receipts(resource_id,request_id,signature,revision) VALUES($1,$2,$3,$4)',
    [id, input.requestId, signature, revision],
  )
  return { revision }
}
export const teamPresentationsPlugin = {
  inject: ['database', 'http', 'identity', 'teamResources'],
  apply(ctx: Context) {
    const root = '/api/teams/:team/resources/:resource/presentation'
    const session = async (request: Parameters<typeof ctx.identity.require>[0], url: URL) => {
      const owner = await ctx.identity.require(request)
      if (url.searchParams.has('asEmployee')) throw new HttpError(403, 'owner_session_required')
      return owner
    }
    ctx.http.route(ctx, 'POST', root + '/preview', async ({ request, url, params }) => {
      const owner = await session(request, url),
        input = previewPresentation.safeParse(await jsonBody(request))
      if (!input.success) throw new HttpError(422, 'invalid_team_presentation')
      return ctx.database.transaction(async (c) => {
        const { item, resources } = await target(ctx, c, owner, params.team!, params.resource!)
        return preview(params.team!, item, resources, input.data)
      })
    })
    ctx.http.route(ctx, 'PUT', root, async ({ request, url, params }) => {
      const owner = await session(request, url),
        input = savePresentation.safeParse(await jsonBody(request))
      if (!input.success) throw new HttpError(422, 'invalid_team_presentation')
      return ctx.database.transaction((c) =>
        save(ctx, c, owner, params.team!, params.resource!, input.data),
      )
    })
    ctx.http.route(ctx, 'GET', root + '/history', async ({ request, url, params }) => {
      const owner = await session(request, url)
      const raw = url.searchParams.get('before'),
        before = raw === null ? null : Number(raw)
      if (raw !== null && (!/^[1-9]\d{0,9}$/.test(raw) || before! > 2147483647))
        throw new HttpError(400, 'invalid_revision')
      return ctx.database.transaction(async (c) => {
        const { item } = await target(ctx, c, owner, params.team!, params.resource!)
        const rows = (
          await c.query<PresentationEdition>(
            'SELECT revision,settings,created_at AS "createdAt" FROM team_resource_presentations WHERE resource_id=$1 AND ($2::integer IS NULL OR revision<$2) ORDER BY revision DESC LIMIT 21',
            [item.id, before],
          )
        ).rows
        const editions = rows.slice(0, 20)
        if (rows.length <= 20) editions.push({ revision: 0, settings: null, createdAt: null })
        return { editions, nextBefore: rows.length > 20 ? editions.at(-1)!.revision : null }
      })
    })
  },
}
