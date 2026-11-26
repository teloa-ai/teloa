import { randomUUID } from 'node:crypto'
import type { Context } from 'cordis'
import type { PoolClient } from 'pg'
import type { OpenTerminal, TerminalView } from '@teloa/protocol'
import { canonicalJson, sha256 } from '@teloa/protocol/node'
import {
  defaultAssistantEnvironment,
  directoryFor,
  selection,
  workspaceTarget,
} from '../environments/index.ts'
import { HttpError } from '../http/index.ts'
import type { Principal } from '../identity/index.ts'
import type { TeamScope } from '../teams/index.ts'

const columns = `t.id,t.node_id AS "nodeId",t.conversation_id AS "conversationId",t.environment_id AS "environmentId",t.directory,t.shell,t.title,t.cols,t.rows,t.state,t.created_at AS "createdAt"`
// The original environment stays attached after the composer moves. Revoking its pairing or team removes access.
const visible = ` FROM workbench_terminals t JOIN directory_conversations c ON c.id=t.conversation_id
  JOIN node_bindings b ON b.node_id=t.node_id AND b.environment_id=t.environment_id AND b.owner_id=c.owner_id
  AND b.workspace_id=c.workspace_id AND b.revoked_at IS NULL
  WHERE c.owner_id=$1 AND c.workspace_id=$2 AND c.id::text=$3 AND (b.team_id IS NULL OR EXISTS(
    SELECT 1 FROM visible_teams d JOIN employee_conversation_targets e ON e.team_id=d.id
    WHERE d.id=b.team_id AND d.workspace_id=c.workspace_id AND e.conversation_id=c.id AND e.environment_id=t.environment_id))`
export async function terminalRow(
  c: PoolClient,
  owner: TeamScope,
  parent: string,
  id: string,
  lock = false,
) {
  const row = (
    await c.query<TerminalView>(
      'SELECT ' + columns + visible + ' AND t.id::text=$4' + (lock ? ' FOR UPDATE OF t' : ''),
      [owner.userId, owner.workspace.id, parent, id],
    )
  ).rows[0]
  if (!row) throw new HttpError(404, 'terminal_unavailable')
  return row
}
export async function listTerminals(c: PoolClient, owner: TeamScope, parent: string) {
  await selection(c, owner, parent)
  return {
    terminals: (
      await c.query<TerminalView>(
        'SELECT ' + columns + visible + " AND t.state<>'closed' ORDER BY t.created_at,t.id",
        [owner.userId, owner.workspace.id, parent],
      )
    ).rows,
  }
}
export async function register(
  ctx: Context,
  owner: Principal,
  parent: string,
  input: OpenTerminal,
): Promise<TerminalView> {
  const { requestId, ...details } = input,
    proof = sha256(canonicalJson(details))
  return ctx.database.transaction(async (c) => {
    const place = await selection(c, owner, parent, 'change')
    const previous = (
      await c.query<{ id: string; proof: string }>(
        'SELECT id,proof FROM workbench_terminals WHERE conversation_id=$1 AND request_id=$2',
        [parent, requestId],
      )
    ).rows[0]
    if (previous) {
      if (previous.proof !== proof) throw new HttpError(409, 'request_conflict')
      return terminalRow(c, owner, parent, previous.id)
    }
    const env = place.environmentId ?? (await defaultAssistantEnvironment(c, owner))
    if (place.revision !== input.contextRevision || input.environmentId !== env)
      throw new HttpError(409, 'context_environment_changed')
    const target = await workspaceTarget(c, owner, env, !place.fixed)
    if (!target.profile || !ctx.nodes.terminals.available(target.nodeId))
      throw new HttpError(503, 'terminal_unavailable')
    if (input.shell && !target.profile.shells?.includes(input.shell))
      throw new HttpError(409, 'terminal_shell_changed')
    const count = await c.query(
      "SELECT 1 FROM workbench_terminals WHERE conversation_id=$1 AND state<>'closed' LIMIT 32",
      [parent],
    )
    if (count.rowCount === 32) throw new HttpError(429, 'terminal_busy')
    const id = randomUUID(),
      path = (await directoryFor(c, parent, env)) ?? target.profile.directory
    return (
      await c.query<TerminalView>(
        'INSERT INTO workbench_terminals AS t(id,conversation_id,request_id,proof,node_id,environment_id,directory,cols,rows,shell) VALUES($1,$2,$3,$4,$5,$6,$7,$8,$9,$10) RETURNING ' +
          columns,
        [
          id,
          parent,
          requestId,
          proof,
          target.nodeId,
          env,
          path,
          input.cols,
          input.rows,
          input.shell ?? null,
        ],
      )
    ).rows[0]!
  })
}
export async function assertSession(c: PoolClient, owner: Principal) {
  const result = await c.query(
    'SELECT 1 FROM web_sessions WHERE id=$1 AND owner_id=$2 AND expires_at>clock_timestamp() FOR SHARE',
    [owner.sessionId, owner.userId],
  )
  if (!result.rowCount) throw new HttpError(401, 'login_required')
}
export async function claim(ctx: Context, owner: Principal, parent: string, id: string) {
  return ctx.database.transaction(async (c) => {
    await assertSession(c, owner)
    const terminal = await terminalRow(c, owner, parent, id, true)
    if (terminal.state === 'closed') throw new HttpError(409, 'terminal_missing')
    if (!ctx.nodes.terminals.available(terminal.nodeId))
      throw new HttpError(503, 'terminal_unavailable')
    if (terminal.state === 'new')
      await c.query("UPDATE workbench_terminals SET state='opened' WHERE id=$1", [id])
    return terminal
  })
}
