import type { PoolClient } from 'pg'
import type { TeamScope } from '../teams/index.ts'
import { canonicalJson, sha256 } from '@teloa/protocol/node'
import { HttpError } from '../http/index.ts'
import { appendWorkbenchChange } from '../events/index.ts'

export async function once<T>(
  client: PoolClient,
  owner: TeamScope,
  id: string,
  operation: object,
  write: () => Promise<T>,
): Promise<T> {
  const digest = sha256(canonicalJson(operation))
  await client.query('SELECT pg_advisory_xact_lock(hashtextextended($1,809))', [
    owner.workspace.id + ':handoff:' + id,
  ])
  const previous = (
    await client.query<{ digest: string; receipt: T }>(
      'SELECT digest,receipt FROM work_handoff_requests WHERE workspace_id=$1 AND request_id=$2',
      [owner.workspace.id, id],
    )
  ).rows[0]
  if (previous) {
    if (previous.digest !== digest) throw new HttpError(409, 'handoff_request_changed')
    return previous.receipt
  }
  const result = await write()
  await client.query(
    'INSERT INTO work_handoff_requests(workspace_id,request_id,digest,receipt)VALUES($1,$2,$3,$4)',
    [owner.workspace.id, id, digest, result],
  )
  await appendWorkbenchChange(client, owner.workspace.id, { kind: 'workChanged' })
  return result
}
