import { randomUUID } from 'node:crypto'
import type { Context } from 'cordis'
import type { PoolClient } from 'pg'
import {
  dialogueFolderChange,
  type DialogueFolderChange,
  type DialogueFolders,
} from '@teloa/protocol'
import { canonicalJson, sha256 } from '@teloa/protocol/node'
import { HttpError, jsonBody } from '../http/index.ts'
import { appendWorkbenchChange } from '../events/index.ts'
import type { TeamScope } from '../teams/index.ts'

async function changeFolder(c: PoolClient, owner: TeamScope, input: DialogueFolderChange) {
  const workspace = owner.workspace.id,
    { change, requestId, expectedRevision } = input
  const digest = sha256(canonicalJson(change))
  await c.query(
    'INSERT INTO dialogue_directory_revisions(workspace_id) VALUES($1) ON CONFLICT DO NOTHING',
    [workspace],
  )
  const state = (
    await c.query<{ revision: number }>(
      'SELECT revision FROM dialogue_directory_revisions WHERE workspace_id=$1 FOR UPDATE',
      [workspace],
    )
  ).rows[0]!
  const prior = (
    await c.query<{ digest: string; receipt: { revision: number; folderId: string | null } }>(
      'SELECT digest,receipt FROM dialogue_folder_requests WHERE workspace_id=$1 AND request_id=$2',
      [workspace, requestId],
    )
  ).rows[0]
  if (prior) {
    if (prior.digest !== digest) throw new HttpError(409, 'folder_request_changed')
    return prior.receipt
  }
  const stale = state.revision !== expectedRevision
  if (
    stale &&
    (expectedRevision > state.revision ||
      change.kind !== 'move' ||
      change.fromFolderId === undefined)
  )
    throw new HttpError(409, 'folder_revision_changed')
  const folderId = change.kind === 'create' ? randomUUID() : change.folderId
  if (change.kind !== 'create' && folderId) {
    const exists = await c.query(
      'SELECT id FROM dialogue_folders WHERE id=$1 AND workspace_id=$2',
      [folderId, workspace],
    )
    if (!exists.rowCount) throw new HttpError(404, 'dialogue_folder_not_found')
  }
  if (change.kind === 'create' || change.kind === 'rename') {
    const taken = await c.query(
      'SELECT 1 FROM dialogue_folders WHERE workspace_id=$1 AND name=$2 AND id<>$3',
      [workspace, change.name, folderId],
    )
    if (taken.rowCount) throw new HttpError(409, 'folder_name_taken')
  }
  switch (change.kind) {
    case 'create':
      await c.query('INSERT INTO dialogue_folders(id,workspace_id,name)VALUES($1,$2,$3)', [
        folderId,
        workspace,
        change.name,
      ])
      break
    case 'rename':
      await c.query('UPDATE dialogue_folders SET name=$2 WHERE id=$1', [folderId, change.name])
      break
    case 'collapse':
      await c.query('UPDATE dialogue_folders SET collapsed=$2 WHERE id=$1', [
        folderId,
        change.collapsed,
      ])
      break
    case 'remove':
      await c.query('DELETE FROM dialogue_folders WHERE id=$1', [folderId])
      break
    case 'move': {
      const group = change.entry.kind === 'group',
        column = group ? 'group_id' : 'conversation_id',
        table = group ? 'discussion_groups' : 'directory_conversations'
      const target = await c.query<{ folder_id: string | null }>(
        'SELECT placement.folder_id FROM ' +
          table +
          ' item LEFT JOIN dialogue_folder_entries placement ON placement.' +
          column +
          '=item.id WHERE item.id=$1 AND item.workspace_id=$2 AND item.owner_id=$3',
        [change.entry.id, workspace, owner.userId],
      )
      if (!target.rowCount) throw new HttpError(404, 'dialogue_entry_not_found')
      if (stale && change.fromFolderId !== target.rows[0]!.folder_id)
        throw new HttpError(409, 'folder_revision_changed')
      if (!folderId)
        await c.query('DELETE FROM dialogue_folder_entries WHERE ' + column + '=$1', [
          change.entry.id,
        ])
      else
        await c.query(
          'INSERT INTO dialogue_folder_entries(' +
            column +
            ',folder_id)VALUES($1,$2) ON CONFLICT(' +
            column +
            ') DO UPDATE SET folder_id=excluded.folder_id',
          [change.entry.id, folderId],
        )
      if (folderId && change.expandDestination)
        await c.query('UPDATE dialogue_folders SET collapsed=false WHERE id=$1', [folderId])
      break
    }
  }
  const receipt = { revision: state.revision + 1, folderId }
  await c.query('UPDATE dialogue_directory_revisions SET revision=$2 WHERE workspace_id=$1', [
    workspace,
    receipt.revision,
  ])
  await c.query(
    'INSERT INTO dialogue_folder_requests(workspace_id,request_id,digest,receipt)VALUES($1,$2,$3,$4)',
    [workspace, requestId, digest, receipt],
  )
  await appendWorkbenchChange(c, workspace, { kind: 'conversationDirectoryChanged' })
  return receipt
}
export function registerDialogueFolders(ctx: Context) {
  const path = '/api/work/dialogue-folders'
  ctx.http.route(ctx, 'GET', path, async ({ request, url }) => {
    const owner = await ctx.identity.require(request)
    if (url.searchParams.has('asEmployee')) throw new HttpError(403, 'owner_required')
    const { rows } = await ctx.database.pool.query<DialogueFolders>(
      `SELECT coalesce((SELECT revision FROM dialogue_directory_revisions WHERE workspace_id=$1),0) AS revision,
       coalesce((SELECT jsonb_agg(to_jsonb(folder)-'created_at' ORDER BY folder.created_at,folder.id) FROM (
        SELECT f.id,f.name,f.collapsed,f.created_at,count(e.conversation_id) FILTER(WHERE d.conversation_id IS NULL AND v.archived_at IS NULL)::int AS assistant,
          count(d.conversation_id) FILTER(WHERE v.archived_at IS NULL)::int AS employee,count(e.group_id)::int AS "group"
        FROM dialogue_folders f LEFT JOIN dialogue_folder_entries e ON e.folder_id=f.id LEFT JOIN employee_dialogues d ON d.conversation_id=e.conversation_id LEFT JOIN conversations v ON v.id=e.conversation_id
        WHERE f.workspace_id=$1 GROUP BY f.id) folder),'[]'::jsonb) AS folders`,
      [owner.workspace.id],
    )
    return rows[0]
  })
  ctx.http.route(ctx, 'POST', path + '/changes', async ({ request, url }) => {
    const owner = await ctx.identity.require(request)
    if (url.searchParams.has('asEmployee')) throw new HttpError(403, 'owner_required')
    const input = dialogueFolderChange.safeParse(await jsonBody(request))
    if (!input.success) throw new HttpError(422, 'invalid_dialogue_folder')
    return ctx.database.transaction((c) => changeFolder(c, owner, input.data))
  })
}
