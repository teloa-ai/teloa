import { randomUUID } from 'node:crypto'
import { posix, win32 } from 'node:path'
import type { Context } from 'cordis'
import type { PoolClient } from 'pg'
import {
  projectFolderChange,
  type EnvironmentDirectory,
  type ProjectFolder,
  type ProjectFolderChange,
  type ProjectFolderReceipt,
  type ProjectFolders,
} from '@teloa/protocol'
import { canonicalJson, sha256 } from '@teloa/protocol/node'
import { appendWorkbenchChange } from '../events/index.ts'
import { HttpError, jsonBody } from '../http/index.ts'
import type { TeamScope } from '../teams/index.ts'
import { workspaceTarget } from './selection.ts'

async function revision(c: PoolClient, environment: string) {
  return (
    await c.query<{ revision: number }>(
      'SELECT project_folder_revision AS revision FROM node_bindings WHERE environment_id=$1',
      [environment],
    )
  ).rows[0]!.revision
}

async function inspect(
  c: PoolClient,
  owner: TeamScope,
  environment: string,
): Promise<ProjectFolders> {
  await workspaceTarget(c, owner, environment, true)
  const folders = await c.query<ProjectFolder>(
    `SELECT f.id,f.title,f.path,coalesce(links.count,0) AS "linkedConversations"
     FROM environment_project_folders f LEFT JOIN (
       SELECT d.path,count(*)::int AS count FROM conversation_directories d JOIN directory_conversations c ON c.id=d.conversation_id
       WHERE d.environment_id=$1 AND c.owner_id=$2 AND c.workspace_id=$3
       AND NOT EXISTS(SELECT 1 FROM employee_dialogues e WHERE e.conversation_id=c.id) GROUP BY d.path
     ) links ON links.path=f.path WHERE f.environment_id=$1 ORDER BY f.position,f.id`,
    [environment, owner.userId, owner.workspace.id],
  )
  return { revision: await revision(c, environment), folders: folders.rows }
}

async function previous(c: PoolClient, environment: string, requestId: string, digest: string) {
  const row = (
    await c.query<{ digest: string; receipt: ProjectFolderReceipt }>(
      'SELECT digest,receipt FROM project_folder_requests WHERE environment_id=$1 AND request_id=$2',
      [environment, requestId],
    )
  ).rows[0]
  if (row && row.digest !== digest) throw new HttpError(409, 'project_folder_request_changed')
  return row?.receipt
}

function requireAbsolutePath(path: string, targetPath: string) {
  // The browser and the platform may run a different OS from this Node.
  const api = targetPath.startsWith('/') ? posix : win32
  if (!api.isAbsolute(path) || (api === win32 && api.parse(path).root.length < 2))
    throw new HttpError(422, 'project_folder_absolute_path_required')
}

async function add(c: PoolClient, environment: string, location: EnvironmentDirectory) {
  const digest = sha256(location.path)
  const existing = (
    await c.query<Pick<ProjectFolder, 'id' | 'title' | 'path'>>(
      'SELECT id,title,path FROM environment_project_folders WHERE environment_id=$1 AND path_digest=$2',
      [environment, digest],
    )
  ).rows[0]
  if (existing) {
    if (existing.path !== location.path) throw new HttpError(409, 'project_folder_conflict')
    return { id: existing.id, title: existing.title, changed: false }
  }
  // Use the parent returned by the target OS, including drive and network share roots.
  const name = location.parent
    ? location.path.slice(location.parent.length).replace(/^[/\\]/u, '')
    : location.path
  const title = (name || location.path).slice(0, 200),
    id = randomUUID()
  await c.query(
    `INSERT INTO environment_project_folders(id,environment_id,path,path_digest,title,position)
     SELECT $1,$2,$3,$4,$5,coalesce(max(position),0)+1 FROM environment_project_folders WHERE environment_id=$2`,
    [id, environment, location.path, digest, title],
  )
  return { id, title, changed: true }
}

async function edit(
  c: PoolClient,
  environment: string,
  change: Exclude<ProjectFolderChange['change'], { kind: 'add' }>,
) {
  const row = (
    await c.query<Pick<ProjectFolder, 'id' | 'title'>>(
      'SELECT id,title FROM environment_project_folders WHERE environment_id=$1 AND id=$2',
      [environment, change.id],
    )
  ).rows[0]
  if (!row) throw new HttpError(404, 'project_folder_removed')
  if (change.kind === 'move') {
    const rows = (
      await c.query<{ id: string }>(
        'SELECT id FROM environment_project_folders WHERE environment_id=$1 ORDER BY position,id',
        [environment],
      )
    ).rows.map((r) => r.id)
    if (change.before !== null && !rows.includes(change.before))
      throw new HttpError(409, 'project_folders_changed')
    const next = rows.filter((id) => id !== change.id)
    if (change.before === change.id) return { ...row, changed: false }
    next.splice(change.before === null ? next.length : next.indexOf(change.before), 0, change.id)
    if (next.every((id, i) => id === rows[i])) return { ...row, changed: false }
    await c.query(
      `UPDATE environment_project_folders f SET position=s.rank FROM unnest($2::uuid[]) WITH ORDINALITY AS s(id,rank)
       WHERE f.environment_id=$1 AND f.id=s.id AND f.position<>s.rank`,
      [environment, next],
    )
  } else if (change.kind === 'rename') {
    if (row.title === change.title) return { ...row, changed: false }
    await c.query(
      'UPDATE environment_project_folders SET title=$3 WHERE environment_id=$1 AND id=$2',
      [environment, row.id, change.title],
    )
    return { id: row.id, title: change.title, changed: true }
  } else {
    await c.query('DELETE FROM environment_project_folders WHERE environment_id=$1 AND id=$2', [
      environment,
      row.id,
    ])
  }
  return { ...row, changed: true }
}

async function changeFolders(
  ctx: Context,
  owner: TeamScope,
  environment: string,
  input: ProjectFolderChange,
) {
  const digest = sha256(canonicalJson(input.change))
  let verified: EnvironmentDirectory | undefined
  if (input.change.kind === 'add') {
    const before = await ctx.database.transaction(async (c) => {
      const target = await workspaceTarget(c, owner, environment, true)
      const receipt = await previous(c, environment, input.requestId, digest)
      return { ...target, receipt }
    })
    if (before.receipt) return before.receipt
    if (before.profile) requireAbsolutePath(input.change.path, before.profile.directory)
    verified = await ctx.nodes.readDirectory(before.nodeId, {
      path: input.change.path,
      entries: false,
      after: null,
    })
    if (!before.profile) requireAbsolutePath(input.change.path, verified.path)
  }
  return ctx.database.transaction(async (c) => {
    await workspaceTarget(c, owner, environment, true, 'update')
    const prior = await previous(c, environment, input.requestId, digest)
    if (prior) return prior
    const current = await revision(c, environment)
    if (current !== input.expectedRevision) throw new HttpError(409, 'project_folders_changed')
    const result =
      input.change.kind === 'add'
        ? await add(c, environment, verified!)
        : await edit(c, environment, input.change)
    if (result.changed) {
      await c.query(
        'UPDATE node_bindings SET project_folder_revision=project_folder_revision+1 WHERE environment_id=$1',
        [environment],
      )
      await appendWorkbenchChange(c, owner.workspace.id, {
        kind: 'projectFoldersChanged',
        environmentId: environment,
      })
    }
    const receipt: ProjectFolderReceipt = {
      id: result.id,
      title: result.title,
      revision: current + Number(result.changed),
    }
    await c.query(
      'INSERT INTO project_folder_requests(environment_id,request_id,digest,receipt) VALUES($1,$2,$3,$4)',
      [environment, input.requestId, digest, receipt],
    )
    return receipt
  })
}

export function mountProjectFolders(ctx: Context) {
  const path = '/api/environments/:id/project-folders'
  ctx.http.route(ctx, 'GET', path, async ({ request, params, url }) => {
    const owner = await ctx.identity.require(request)
    if (url.searchParams.has('asEmployee')) throw new HttpError(403, 'owner_required')
    return ctx.database.transaction((c) => inspect(c, owner, params.id!))
  })
  ctx.http.route(ctx, 'POST', path + '/changes', async ({ request, params, url }) => {
    const owner = await ctx.identity.require(request)
    if (url.searchParams.has('asEmployee')) throw new HttpError(403, 'owner_required')
    const input = projectFolderChange.safeParse(await jsonBody(request))
    if (!input.success) throw new HttpError(422, 'invalid_project_folder')
    return changeFolders(ctx, owner, params.id!, input.data)
  })
}
