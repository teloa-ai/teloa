import { randomUUID } from 'node:crypto'
import type { PoolClient } from 'pg'
import {
  conversationFailureReasons,
  type ConversationSnapshot,
  type WorkbenchChange,
  type WorkbenchSubscription,
} from '@teloa/protocol'
import type { Database } from '../storage/index.ts'
import { retainedPositions } from '../events/index.ts'
import { HttpError } from '../http/index.ts'
import type { Principal } from '../identity/index.ts'

export const cursorOf = (id: string, position: string) => id + '.' + position

export function positionOf(id: string, cursor: string) {
  const [scope, offset, ...rest] = cursor.split('.')
  if (
    scope !== id ||
    rest.length ||
    !offset ||
    !/^(0|[1-9][0-9]{0,18})$/u.test(offset) ||
    BigInt(offset) > 9223372036854775807n
  )
    throw new HttpError(400, 'invalid_subscription_cursor')
  return offset
}

async function head(client: PoolClient, workspaceId: string): Promise<string> {
  const result = await client.query<{ revision: string }>(
    'SELECT revision::text FROM workbench_heads WHERE workspace_id=$1',
    [workspaceId],
  )
  return result.rows[0]?.revision ?? '0'
}

export class SubscriptionStore {
  private readonly database: Database
  constructor(database: Database) {
    this.database = database
  }
  async count(scope: Principal, reader: Pick<PoolClient, 'query'> = this.database.pool) {
    const result = await reader.query<{ count: number }>(
      'SELECT count(*)::int AS count FROM workbench_attention WHERE owner_id=$1 AND workspace_id=$2 AND resolved_at IS NULL',
      [scope.userId, scope.workspace.id],
    )
    return result.rows[0]!.count
  }
  async create(scope: Principal, requested: string[]): Promise<WorkbenchSubscription> {
    return this.database.transaction(async (client) => {
      await client.query('SET TRANSACTION ISOLATION LEVEL REPEATABLE READ')
      await client.query('DELETE FROM workbench_subscriptions WHERE expires_at<=now()')
      const { rows } = await client.query<ConversationSnapshot>(
        `SELECT c.id AS "conversationId",m.id AS "lastMessageId",COALESCE(m.sequence::text,'0') AS "messageCursor",
        (SELECT jsonb_build_object('id',e.id,'state',e.state,'reason',
                  CASE WHEN e.state<>'failed' OR e.review_reason=ANY($4::text[]) THEN e.review_reason END)
         FROM executions e JOIN conversation_messages input ON input.id=e.input_id
         WHERE e.conversation_id=c.id ORDER BY input.sequence DESC,e.continuation_of IS NOT NULL DESC LIMIT 1) AS "latestExecution"
        FROM directory_conversations c LEFT JOIN LATERAL (
         SELECT id,sequence FROM conversation_messages WHERE conversation_id=c.id ORDER BY sequence DESC LIMIT 1
        ) m ON true WHERE c.owner_id=$1 AND c.workspace_id=$2 AND c.id=ANY($3::uuid[]) ORDER BY c.id`,
        [scope.userId, scope.workspace.id, requested, conversationFailureReasons],
      )
      if (requested.length && !rows.length) throw new HttpError(404, 'conversations_unavailable')
      const pending = await this.count(scope, client)
      const subscriptionId = randomUUID()
      await client.query(
        `INSERT INTO workbench_subscriptions(id,session_id,workspace_id,topics,expires_at)
        VALUES($1,$2,$3,$4,now()+interval '15 minutes')`,
        [
          subscriptionId,
          scope.sessionId,
          scope.workspace.id,
          rows.map((row) => row.conversationId),
        ],
      )
      return {
        subscriptionId,
        cursor: cursorOf(subscriptionId, await head(client, scope.workspace.id)),
        conversations: rows,
        attention: { pending },
      }
    })
  }
  async drop(scope: Principal, id: string) {
    await this.database.pool.query(
      'DELETE FROM workbench_subscriptions WHERE id=$1 AND session_id=$2 AND workspace_id=$3',
      [id, scope.sessionId, scope.workspace.id],
    )
  }
  async read(scope: Principal, id: string, after: string, renew = false) {
    return this.database.transaction(async (client) => {
      await client.query('SET TRANSACTION ISOLATION LEVEL REPEATABLE READ')
      const row = (
        await client.query<{ topics: string[]; visible: boolean }>(
          `SELECT sub.topics, NOT EXISTS(SELECT 1 FROM unnest(sub.topics) AS t(id) WHERE NOT EXISTS(
           SELECT 1 FROM directory_conversations c WHERE c.id=t.id AND c.owner_id=s.owner_id AND c.workspace_id=sub.workspace_id
        )) AS visible FROM workbench_subscriptions sub JOIN web_sessions s ON s.id=sub.session_id
        WHERE sub.id=$1 AND s.id=$2 AND s.owner_id=$3 AND sub.workspace_id=$4 AND s.expires_at>now() AND sub.expires_at>now()`,
          [id, scope.sessionId, scope.userId, scope.workspace.id],
        )
      ).rows[0]
      if (!row) throw new HttpError(404, 'subscription_expired')
      if (!row.visible) throw new HttpError(403, 'access_changed')
      const current = BigInt(await head(client, scope.workspace.id))
      if (BigInt(after) > current || current - BigInt(after) > BigInt(retainedPositions))
        throw new HttpError(409, 'cursor_expired')
      const result = await client.query<{ revision: string; change: WorkbenchChange }>(
        `SELECT revision::text AS revision,change FROM workbench_changes WHERE workspace_id=$1 AND revision>$2::bigint
         AND (conversation_id IS NULL OR conversation_id=ANY($3::uuid[])) ORDER BY workbench_changes.revision LIMIT 128`,
        [scope.workspace.id, after, row.topics],
      )
      if (renew)
        await client.query(
          "UPDATE workbench_subscriptions SET expires_at=now()+interval '15 minutes' WHERE id=$1",
          [id],
        )
      return { topics: row.topics, changes: result.rows }
    })
  }
}
