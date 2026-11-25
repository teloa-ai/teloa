import type { Context } from 'cordis'
import type { PoolClient } from 'pg'
import {
  changeRecognition,
  type ChangeRecognition,
  type RecognitionProvider,
  type RecognitionSettings,
} from '@teloa/protocol'
import { HttpError, jsonBody, type RequestContext } from '../http/index.ts'
import type { TeamScope } from '../teams/index.ts'

type Reader = Pick<PoolClient, 'query'>
export type Choice = { provider: RecognitionProvider; revision: number; credential: string | null }
const local: Choice = { provider: 'sensevoice-local', revision: 0, credential: null }
export async function recognitionChoice(
  c: Reader,
  owner: TeamScope,
  lock?: 'read' | 'write',
): Promise<Choice> {
  const { rows } = await c.query<Choice>(
    'SELECT provider,revision,credential_id AS credential FROM workspace_speech_recognition WHERE workspace_id=$1' +
      (lock === 'write' ? ' FOR UPDATE' : lock === 'read' ? ' FOR SHARE' : ''),
    [owner.workspace.id],
  )
  return rows[0] ?? local
}
function publicSettings({ provider, revision, credential }: Choice): RecognitionSettings {
  return { provider, revision, credentialConfigured: credential !== null }
}
export function choiceToken(choice: Choice) {
  return choice.provider + '.' + choice.revision
}
export function checkChoice(expected: string | undefined, choice: Choice) {
  // Previous clients only know local recognition. They can never authorize a third-party upload.
  if (
    expected === undefined
      ? choice.provider !== 'sensevoice-local'
      : expected !== choiceToken(choice)
  )
    throw new HttpError(409, 'speech_selection_changed')
}
async function change(ctx: Context, c: PoolClient, owner: TeamScope, input: ChangeRecognition) {
  await c.query(
    'INSERT INTO workspace_speech_recognition(workspace_id) VALUES($1) ON CONFLICT DO NOTHING',
    [owner.workspace.id],
  )
  const current = await recognitionChoice(c, owner, 'write')
  if (input.revision !== current.revision) throw new HttpError(409, 'speech_settings_changed')
  let { provider, credential } = current
  if (input.action === 'select') {
    if (input.provider === 'minimax' && !credential)
      throw new HttpError(409, 'speech_credential_required')
    if (provider === input.provider) return publicSettings(current)
    provider = input.provider
  } else {
    if (input.action === 'clear-key' && !credential) return publicSettings(current)
    credential = await ctx.credentials.replaceSpeechKey(
      c,
      owner,
      credential,
      input.action === 'save-key' ? input.value : undefined,
    )
    provider = 'sensevoice-local'
  }
  const next = { provider, credential, revision: current.revision + 1 }
  await c.query(
    'UPDATE workspace_speech_recognition SET provider=$2,credential_id=$3,revision=$4 WHERE workspace_id=$1',
    [owner.workspace.id, provider, credential, next.revision],
  )
  return publicSettings(next)
}
export function mountRecognitionSettings(ctx: Context) {
  const path = '/api/voice/recognition'
  async function owner({ request, url }: RequestContext) {
    const user = await ctx.identity.require(request)
    if (url.searchParams.has('asEmployee')) throw new HttpError(403, 'workspace_owner_required')
    return user
  }
  ctx.http.route(ctx, 'GET', path, async (r) =>
    publicSettings(await recognitionChoice(ctx.database.pool, await owner(r))),
  )
  ctx.http.route(ctx, 'PUT', path, async (r) => {
    const user = await owner(r),
      input = changeRecognition.safeParse(await jsonBody(r.request, 12 * 1024))
    if (!input.success) throw new HttpError(422, 'invalid_speech_settings')
    return ctx.database.transaction((c) => change(ctx, c, user, input.data))
  })
}
