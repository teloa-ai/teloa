import type { PoolClient } from 'pg'
import type { TeamScope } from '../teams/index.ts'
import { appendWorkbenchChange } from '../events/index.ts'
import { HttpError } from '../http/index.ts'
import type { MaterialStore } from './store.ts'
import { teamMaterialVersion, teamUse } from './team-use.ts'

export async function materialEditTargets(
  c: PoolClient,
  owner: TeamScope,
  store: MaterialStore,
  document: string,
) {
  await store.document(c, owner, document)
  return (
    await c.query<{ id: string; name: string }>(
      `SELECT t.id,t.name FROM material_team_uses u JOIN visible_teams t ON t.id=u.team_id
    WHERE u.document_id=$1 AND u.active AND t.workspace_id=$2 ORDER BY t.name,t.id`,
      [document, owner.workspace.id],
    )
  ).rows
}
export async function teamEditionState(
  c: PoolClient,
  owner: TeamScope,
  store: MaterialStore,
  team: string,
  document: string,
) {
  const use = await teamUse(c, owner, store, document, team)
  if (!use.active) throw new HttpError(404, 'team_material_not_found')
  const doc = await store.document(c, owner, document)
  const original = use.version ?? doc.head
  return {
    teamId: team,
    documentId: doc.id,
    current: use.localVersion ?? original,
    original,
    base: use.baseVersion,
    local: use.localVersion,
    revision: use.revision,
  }
}
export async function teamEditionBody(
  c: PoolClient,
  owner: TeamScope,
  store: MaterialStore,
  team: string,
  document: string,
) {
  const state = await teamEditionState(c, owner, store, team, document)
  return store.content(await teamMaterialVersion(store, c, owner, team, document, state.current))
}
// Compare immutable editions by their authored content. Team grants and file storage remain independent.
export async function reconcileTeamEditions(c: PoolClient, owner: TeamScope, doc: string) {
  await c.query(
    `UPDATE material_team_uses u SET local_version=NULL,base_version=NULL,revision=u.revision+1 FROM material_documents d,material_versions local,material_versions base,material_versions incoming
    WHERE d.id=$1 AND d.workspace_id=$2 AND u.document_id=d.id AND u.active AND u.local_version IS NOT NULL
      AND local.document_id=d.id AND local.version=u.local_version AND base.document_id=d.id AND base.version=u.base_version AND incoming.document_id=d.id AND incoming.version=COALESCE(u.version,d.head)
      AND ((local.title,local.format,local.digest)=(incoming.title,incoming.format,incoming.digest) OR (local.title,local.format,local.digest)=(base.title,base.format,base.digest))`,
    [doc, owner.workspace.id],
  )
}
export async function resolveTeamEdition(
  c: PoolClient,
  owner: TeamScope,
  store: MaterialStore,
  team: string,
  document: string,
  input: { expectedRevision: number; original: number; local: number; keep: 'team' | 'original' },
) {
  await store.document(c, owner, document, true)
  const state = await teamEditionState(c, owner, store, team, document)
  const keep = input.keep === 'team'
  if (
    state.revision === input.expectedRevision + 1 &&
    input.original === state.original &&
    (keep ? state.local === input.local && state.base === input.original : state.local === null)
  )
    return state
  if (
    input.original !== state.original ||
    input.local !== state.local ||
    state.revision !== input.expectedRevision
  )
    throw new HttpError(409, 'material_comparison_changed')
  await c.query(
    'UPDATE material_team_uses SET local_version=$3,base_version=$4,revision=revision+1 WHERE team_id=$1 AND document_id=$2',
    [team, document, keep ? state.local : null, keep ? state.original : null],
  )
  await appendWorkbenchChange(c, owner.workspace.id, { kind: 'workChanged' })
  return teamEditionState(c, owner, store, team, document)
}

export async function adoptPackageEdition(
  c: PoolClient,
  owner: TeamScope,
  store: MaterialStore,
  document: string,
  expected: number,
  target: number,
) {
  const doc = await store.document(c, owner, document, true),
    edition = await store.version(c, document, target)
  if (!edition.packageVersion) throw new HttpError(422, 'packaged_material_required')
  if (doc.head !== target) {
    if (doc.head !== expected) throw new HttpError(409, 'material_version_changed')
    await c.query('UPDATE material_documents SET head=$2 WHERE id=$1', [document, target])
    await reconcileTeamEditions(c, owner, document)
    await appendWorkbenchChange(c, owner.workspace.id, { kind: 'workChanged' })
  }
  return { head: target }
}
