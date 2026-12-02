import type { PoolClient } from 'pg'

/** A fresh native session may use only the confirmed, still-usable part of this private conversation. */
export async function conversationHistory(
  client: PoolClient,
  execution: string,
  conversation: string,
  sourceKeys: string[],
) {
  // Earlier model replies may quote a source even when they predate its use as a memory.
  const {
    rows: [scope],
  } = await client.query<{ revision: string }>(
    `WITH origins AS (
       SELECT $1::uuid AS id UNION
       SELECT original.conversation_id FROM conversation_messages copied
       JOIN conversation_messages original ON original.id=copied.copied_from
       WHERE copied.conversation_id=$1
     ) SELECT coalesce(sum(me.head-1+me.withdrawn::int),0)::text AS revision
     FROM memory_entries me JOIN conversations v ON v.owner_id=me.owner_id AND v.workspace_id=me.workspace_id
     WHERE v.id=$1 AND me.kind='private' AND (me.head>1 OR me.withdrawn) AND EXISTS(
       SELECT 1 FROM memory_versions mv CROSS JOIN origins WHERE mv.entry_id=me.id AND mv.evidence @>
         jsonb_build_array(jsonb_build_array(jsonb_build_object('kind','message','conversationId',origins.id::text))))`,
    [conversation],
  )
  const revision = scope!.revision
  await client.query(
    `INSERT INTO assistant_context_sources(execution_id,source_keys,privacy_revision) VALUES($1,$2,$3)
     ON CONFLICT(execution_id) DO UPDATE SET source_keys=ARRAY(SELECT DISTINCT unnest(assistant_context_sources.source_keys || excluded.source_keys)),
       privacy_revision=least(assistant_context_sources.privacy_revision,excluded.privacy_revision)`,
    [execution, sourceKeys, revision],
  )
  const { rows } = await client.query<{
    role: 'assistant' | 'user' | null
    text: string
    foreign_id: string | null
  }>(
    `WITH current_input AS (
       SELECT e.node_id,e.place,i.sequence FROM executions e JOIN conversation_messages i ON i.id=e.input_id WHERE e.id=$1
     ), recent AS (
       SELECT m.role,left(m.body,2048) AS text,m.sequence
       FROM conversation_messages m
       LEFT JOIN conversation_messages original ON original.id=m.copied_from
       LEFT JOIN executions previous ON previous.id=COALESCE(m.execution_id,original.execution_id)
       LEFT JOIN assistant_context_sources used ON used.execution_id=previous.id CROSS JOIN current_input
       WHERE m.conversation_id=$2 AND m.sequence<current_input.sequence AND (
         (previous.task_id IS NULL AND previous.state='completed' AND used.source_keys <@ $3::text[] AND (m.role='user' OR used.privacy_revision=$4))
         OR EXISTS(SELECT 1 FROM side_returns r WHERE r.parent_id=COALESCE(original.conversation_id,$2) AND r.message_id=COALESCE(original.id,m.id)))
         AND NOT EXISTS(SELECT 1 FROM memory_versions mv JOIN memory_entries me ON me.id=mv.entry_id
           WHERE me.kind='private' AND (me.withdrawn OR mv.version<>me.head)
           AND (mv.evidence @> jsonb_build_array(jsonb_build_array(jsonb_build_object('kind','message','conversationId',$2::text,'messageId',m.id::text)))
             OR (original.id IS NOT NULL AND mv.evidence @> jsonb_build_array(jsonb_build_array(jsonb_build_object('kind','message','conversationId',original.conversation_id::text,'messageId',original.id::text))))))
       ORDER BY m.sequence DESC LIMIT 20
     ), last_other AS (
       SELECT m.id FROM conversation_messages m LEFT JOIN executions previous ON m.execution_id=previous.id CROSS JOIN current_input
       WHERE m.conversation_id=$2 AND previous.task_id IS NULL AND m.sequence<current_input.sequence
         AND (previous.node_id<>current_input.node_id OR previous.place IS DISTINCT FROM current_input.place
           OR EXISTS(SELECT 1 FROM side_returns r WHERE r.parent_id=$2 AND r.message_id=m.id))
       ORDER BY m.sequence DESC LIMIT 1)
     SELECT recent.role,recent.text,(SELECT id FROM last_other) AS foreign_id FROM current_input LEFT JOIN recent ON true ORDER BY recent.sequence`,
    [execution, conversation, sourceKeys, revision],
  )
  return {
    privacyRevision: revision,
    lastForeignMessage: rows[0]?.foreign_id ?? null,
    messages: rows.flatMap(({ role, text }) => (role ? [{ role, text }] : [])),
  }
}
