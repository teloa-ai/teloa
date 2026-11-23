import type { PoolClient } from 'pg'

/** Serializes a new admission with the owner's switch. Reading back an issued operation never needs admission. */
export async function backgroundPaused(client: PoolClient, workspaceId: string, lock = true) {
  const row = (
    await client.query<{ background_paused: boolean }>(
      'SELECT background_paused FROM workspaces WHERE id=$1' + (lock ? ' FOR SHARE' : ''),
      [workspaceId],
    )
  ).rows[0]
  if (!row) throw new Error('Unknown work owner')
  return row.background_paused
}
