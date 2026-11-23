import type { Context } from 'cordis'
import type { PoolClient } from 'pg'
import { editOwnerProfile, type OwnerBasics, type OwnerProfile } from '@teloa/protocol'
import { canonicalJson, sha256 } from '@teloa/protocol/node'
import { appendWorkbenchChange } from '../events/index.ts'
import { HttpError, jsonBody } from '../http/index.ts'
import type { TeamScope } from '../teams/index.ts'
import { registerDisplaySettings } from './display.ts'

const empty: OwnerBasics = { displayName: null, timeZone: null, language: null, workingHours: [] }
export class OwnerProfiles {
  async read(c: PoolClient, owner: TeamScope): Promise<OwnerProfile> {
    const row = (
      await c.query<OwnerProfile>(
        'SELECT p.basics,p.revision FROM workspace_owner_profiles p JOIN workspaces w ON p.workspace_id=w.id WHERE w.id=$1 AND w.owner_id=$2',
        [owner.workspace.id, owner.userId],
      )
    ).rows[0]
    return row ?? { revision: 0, basics: empty }
  }
  async forWork(c: PoolClient, owner: TeamScope): Promise<OwnerBasics | null> {
    const { basics } = await this.read(c, owner)
    return basics.displayName || basics.timeZone || basics.language || basics.workingHours.length
      ? basics
      : null
  }
  async save(
    c: PoolClient,
    owner: TeamScope,
    { requestId, expectedRevision, basics }: ReturnType<typeof editOwnerProfile.parse>,
  ) {
    const scope = owner.workspace.id,
      signature = sha256(canonicalJson({ expectedRevision, basics }))
    const lock = await c.query(
      'SELECT id FROM workspaces WHERE id=$1 AND owner_id=$2 FOR NO KEY UPDATE',
      [scope, owner.userId],
    )
    if (!lock.rowCount) throw new HttpError(404, 'workspace_missing')
    const prior = (
      await c.query<{ signature: string; revision: number }>(
        'SELECT signature,revision FROM owner_profile_changes WHERE workspace_id=$1 AND request_id=$2',
        [scope, requestId],
      )
    ).rows[0]
    if (prior) {
      if (prior.signature !== signature) throw new HttpError(409, 'profile_request_changed')
      return { revision: prior.revision }
    }
    const current = await this.read(c, owner)
    if (current.revision !== expectedRevision) throw new HttpError(409, 'owner_profile_changed')
    const changed = canonicalJson(current.basics) !== canonicalJson(basics)
    const revision = changed ? current.revision + 1 : current.revision
    if (changed) {
      await c.query(
        `INSERT INTO workspace_owner_profiles(workspace_id,revision,basics) VALUES($1,$2,$3)
        ON CONFLICT(workspace_id) DO UPDATE SET revision=EXCLUDED.revision,basics=EXCLUDED.basics`,
        [scope, revision, basics],
      )
      await appendWorkbenchChange(c, scope, { kind: 'profileChanged' })
    }
    await c.query(
      'INSERT INTO owner_profile_changes(workspace_id,request_id,signature,revision) VALUES($1,$2,$3,$4)',
      [scope, requestId, signature, revision],
    )
    return { revision }
  }
}
declare module 'cordis' {
  interface Context {
    profiles: OwnerProfiles
  }
}
export const profilesPlugin = {
  inject: ['database', 'http', 'identity'],
  apply(ctx: Context) {
    registerDisplaySettings(ctx)
    const profiles = new OwnerProfiles(),
      path = '/api/settings/profile'
    ctx.set('profiles', profiles)
    ctx.http.route(ctx, 'GET', path, async ({ request, url }) => {
      const owner = await ctx.identity.require(request)
      if (url.searchParams.has('asEmployee')) throw new HttpError(403, 'owner_session_required')
      return ctx.database.transaction((c) => profiles.read(c, owner))
    })
    ctx.http.route(ctx, 'PUT', path, async ({ request, url }) => {
      const owner = await ctx.identity.require(request)
      if (url.searchParams.has('asEmployee')) throw new HttpError(403, 'owner_session_required')
      const input = editOwnerProfile.safeParse(await jsonBody(request))
      if (!input.success) throw new HttpError(422, 'invalid_owner_profile')
      return ctx.database.transaction((c) => profiles.save(c, owner, input.data))
    })
  },
}
