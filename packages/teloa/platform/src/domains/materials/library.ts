import { employeeRetrievalGroups } from './search-enrollment.ts'
import { randomUUID } from 'node:crypto'
import type { IncomingMessage } from 'node:http'
import type { Context } from 'cordis'
import type { PoolClient } from 'pg'
import {
  captureMessageMaterial,
  libraryChange,
  libraryVisit,
  type LibraryChange,
  type LibraryDirectory,
} from '@teloa/protocol'
import { canonicalJson, sha256 } from '@teloa/protocol/node'
import { appendWorkbenchChange } from '../events/index.ts'
import { HttpError, jsonBody } from '../http/index.ts'
import type { TeamScope } from '../teams/index.ts'
import { listLibrary, requireLibraryFolder, materialPageCursor } from './library-directory.ts'
import type { MaterialStore } from './store.ts'
import { readOriginalMessage } from './message-sources.ts'
import { materialUsage } from './usage.ts'

export async function editDirectory(
  c: PoolClient,
  store: MaterialStore,
  owner: TeamScope,
  input: LibraryChange,
) {
  const { change, requestId, expectedRevision } = input
  const scope = [owner.workspace.id, owner.userId]
  await c.query(
    'INSERT INTO material_library_directories(workspace_id,owner_id)VALUES($1,$2) ON CONFLICT DO NOTHING',
    scope,
  )
  // Serialize tree moves and their cycle checks with every other edit to this owner's directory.
  const state = (
    await c.query<{ revision: number }>(
      'SELECT revision FROM material_library_directories WHERE workspace_id=$1 AND owner_id=$2 FOR UPDATE',
      scope,
    )
  ).rows[0]!
  const digest = sha256(canonicalJson([expectedRevision, change]))
  const prior = (
    await c.query<{ digest: string; receipt: { revision: number; folderId: string | null } }>(
      'SELECT digest,receipt FROM material_library_requests WHERE workspace_id=$1 AND owner_id=$2 AND request_id=$3',
      [...scope, requestId],
    )
  ).rows[0]
  if (prior) {
    if (prior.digest !== digest) throw new HttpError(409, 'library_request_changed')
    return prior.receipt
  }
  if (state.revision !== expectedRevision) throw new HttpError(409, 'library_directory_changed')
  let folderId: string | null = null
  switch (change.kind) {
    case 'createFolder':
      await requireLibraryFolder(c, owner, change.parent)
      folderId = randomUUID()
      await c.query(
        'INSERT INTO material_library_folders(workspace_id,owner_id,id,parent,name)VALUES($1,$2,$3,$4,$5)',
        [...scope, folderId, change.parent, change.name],
      )
      break
    case 'renameFolder':
      await requireLibraryFolder(c, owner, change.folder)
      folderId = change.folder
      await c.query('UPDATE material_library_folders SET name=$2 WHERE id=$1', [
        folderId,
        change.name,
      ])
      break
    case 'moveFolder': {
      await requireLibraryFolder(c, owner, change.folder)
      await requireLibraryFolder(c, owner, change.parent)
      folderId = change.folder
      const cycle = await c.query(
        `WITH RECURSIVE parents AS (
        SELECT id,parent FROM material_library_folders WHERE id=$1 UNION ALL
        SELECT f.id,f.parent FROM parents p JOIN material_library_folders f ON f.id=p.parent)
        SELECT 1 FROM parents WHERE id=$2`,
        [change.parent, folderId],
      )
      if (cycle.rowCount) throw new HttpError(409, 'library_folder_cycle')
      await c.query('UPDATE material_library_folders SET parent=$2 WHERE id=$1', [
        folderId,
        change.parent,
      ])
      break
    }
    case 'favorite':
      await store.document(c, owner, change.document)
      await c.query(
        `INSERT INTO material_library_items(workspace_id,owner_id,document_id,favorite)VALUES($1,$2,$3,$4)
        ON CONFLICT(workspace_id,owner_id,document_id) DO UPDATE SET favorite=excluded.favorite`,
        [...scope, change.document, change.favorite],
      )
      break
    case 'place':
      await store.document(c, owner, change.document)
      await requireLibraryFolder(c, owner, change.folder)
      folderId = change.folder
      await c.query(
        `INSERT INTO material_library_items(workspace_id,owner_id,document_id,folder)VALUES($1,$2,$3,$4)
        ON CONFLICT(workspace_id,owner_id,document_id) DO UPDATE SET folder=excluded.folder`,
        [...scope, change.document, folderId],
      )
      break
  }
  const receipt = { revision: state.revision + 1, folderId }
  await c.query(
    'UPDATE material_library_directories SET revision=$3 WHERE workspace_id=$1 AND owner_id=$2',
    [...scope, receipt.revision],
  )
  await c.query(
    'INSERT INTO material_library_requests(workspace_id,owner_id,request_id,digest,receipt)VALUES($1,$2,$3,$4,$5)',
    [...scope, requestId, digest, receipt],
  )
  await appendWorkbenchChange(c, owner.workspace.id, { kind: 'workChanged' })
  return receipt
}

async function recordVisit(
  c: PoolClient,
  store: MaterialStore,
  owner: TeamScope,
  id: string,
  requestId: string,
  version: number,
) {
  await store.document(c, owner, id)
  const readable = await c.query(
    'SELECT 1 FROM material_versions WHERE document_id=$1 AND version=$2 AND team_id IS NULL',
    [id, version],
  )
  if (!readable.rowCount) throw new HttpError(404, 'original_material_not_found')
  const args = [owner.workspace.id, owner.userId, requestId, id, version]
  const insert = await c.query<{ sequence: string; visited_at: Date }>(
    `INSERT INTO material_library_visits(workspace_id,owner_id,request_id,document_id,version)
    VALUES($1,$2,$3,$4,$5) ON CONFLICT(workspace_id,owner_id,request_id) DO NOTHING RETURNING sequence,visited_at`,
    args,
  )
  const visit = insert.rows[0]
  if (!visit) {
    const prior = await c.query(
      'SELECT 1 FROM material_library_visits WHERE workspace_id=$1 AND owner_id=$2 AND request_id=$3 AND document_id=$4 AND version=$5',
      args,
    )
    if (!prior.rowCount) throw new HttpError(409, 'library_request_changed')
    return { documentId: id, version }
  }
  await c.query(
    `INSERT INTO material_library_items(workspace_id,owner_id,document_id,last_visit,visited_at) VALUES($1,$2,$3,$4,$5)
    ON CONFLICT(workspace_id,owner_id,document_id) DO UPDATE SET last_visit=excluded.last_visit,visited_at=excluded.visited_at
    WHERE material_library_items.last_visit IS NULL OR material_library_items.last_visit<excluded.last_visit`,
    [owner.workspace.id, owner.userId, id, visit.sequence, visit.visited_at],
  )
  await appendWorkbenchChange(c, owner.workspace.id, { kind: 'workChanged' })
  return { documentId: id, version }
}

export function registerMaterialLibrary(ctx: Context, store: MaterialStore) {
  const path = '/api/material-library'
  async function ownerOf(request: IncomingMessage, url: URL) {
    const owner = await ctx.identity.require(request)
    if (['team', 'employee', 'asEmployee'].some((k) => url.searchParams.has(k)))
      throw new HttpError(403, 'owner_required')
    return owner
  }
  ctx.http.route(ctx, 'GET', path + '/:doc/usage', async ({ request, url, params }) => {
    const owner = await ownerOf(request, url)
    return ctx.database.transaction((c) =>
      materialUsage(c, store, owner, params.doc!, url.searchParams),
    )
  })
  ctx.http.route(
    ctx,
    'GET',
    path + '/:doc/retrieval-employees',
    async ({ request, url, params }) => {
      const owner = await ownerOf(request, url)
      return ctx.database.transaction((c) =>
        employeeRetrievalGroups(c, owner, store, params.doc!, materialPageCursor(url)),
      )
    },
  )
  ctx.http.route(ctx, 'POST', path + '/from-message', async ({ request, url }) => {
    const owner = await ownerOf(request, url)
    const parsed = captureMessageMaterial.safeParse(await jsonBody(request, 3 * 1024 * 1024))
    if (!parsed.success) throw new HttpError(422, 'invalid_material_message')
    const { requestId, title, body, origin, folder, directoryRevision } = parsed.data
    return store.write(owner, null, {
      requestId,
      title,
      body,
      format: 'text',
      source: { kind: 'authored', message: origin },
      destination: { folder, directoryRevision },
    })
  })
  ctx.http.route(ctx, 'GET', path + '/:doc/original-message', async ({ request, url, params }) => {
    const owner = await ownerOf(request, url)
    return ctx.database.transaction(async (client) => {
      const { source } = await store.document(client, owner, params.doc!)
      if (!('message' in source)) throw new HttpError(404, 'material_message_not_found')
      return readOriginalMessage(client, owner, source.message)
    })
  })
  ctx.http.route(ctx, 'GET', path, async ({ request, url }) => {
    const owner = await ownerOf(request, url)
    const { rows } = await ctx.database.pool.query<LibraryDirectory>(
      `SELECT
      coalesce((SELECT revision FROM material_library_directories WHERE workspace_id=$1 AND owner_id=$2),0) AS revision,
      (SELECT count(*)::int FROM material_documents d LEFT JOIN material_library_items i ON i.document_id=d.id AND i.owner_id=d.owner_id AND i.workspace_id=d.workspace_id
        WHERE d.workspace_id=$1 AND d.owner_id=$2 AND i.folder IS NULL) AS "rootDocuments",
      coalesce((SELECT jsonb_agg(jsonb_build_object('id',f.id,'parent',f.parent,'name',f.name,'documents',
        (SELECT count(*)::int FROM material_library_items i WHERE i.folder=f.id)) ORDER BY f.name,f.id)
        FROM material_library_folders f WHERE f.workspace_id=$1 AND f.owner_id=$2),'[]'::jsonb) AS folders`,
      [owner.workspace.id, owner.userId],
    )
    return rows[0]
  })
  ctx.http.route(ctx, 'GET', path + '/items', async ({ request, url }) => {
    const owner = await ownerOf(request, url)
    return ctx.database.transaction((c) => listLibrary(c, owner, url.searchParams))
  })
  ctx.http.route(ctx, 'GET', path + '/items/:id', async ({ request, params, url }) => {
    const owner = await ownerOf(request, url)
    return ctx.database.transaction(async (c) => {
      const doc = await store.document(c, owner, params.id!)
      const { rows } = await c.query<{ folder: string | null; favorite: boolean }>(
        'SELECT folder,favorite FROM material_library_items WHERE workspace_id=$1 AND owner_id=$2 AND document_id=$3',
        [owner.workspace.id, owner.userId, doc.id],
      )
      return rows[0] ?? { folder: null, favorite: false }
    })
  })
  ctx.http.route(ctx, 'POST', path + '/changes', async ({ request, url }) => {
    const owner = await ownerOf(request, url)
    const input = libraryChange.safeParse(await jsonBody(request))
    if (!input.success) throw new HttpError(422, 'invalid_library_change')
    return ctx.database.transaction((c) => editDirectory(c, store, owner, input.data))
  })
  ctx.http.route(ctx, 'POST', path + '/items/:id/visits', async ({ request, params, url }) => {
    const owner = await ownerOf(request, url)
    const input = libraryVisit.safeParse(await jsonBody(request))
    if (!input.success) throw new HttpError(422, 'invalid_library_visit')
    return ctx.database.transaction((c) =>
      recordVisit(c, store, owner, params.id!, input.data.requestId, input.data.version),
    )
  })
}
