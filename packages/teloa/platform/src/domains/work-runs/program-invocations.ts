import type { Context } from 'cordis'
import type { PoolClient } from 'pg'
import { canonicalJson, sha256, type TeamProgramPermit, type Binding } from '@teloa/protocol/node'
import { HttpError } from '../http/index.ts'
const unavailable = () => new HttpError(403, 'team_skill_permit_unavailable')
export async function pinnedHost(client: PoolClient, node: string) {
  const host = (
    await client.query<{ executor_key: string; revision: number }>(
      'SELECT executor_key,revision FROM team_skill_hosts WHERE node_id=$1 AND executor_key IS NOT NULL FOR SHARE',
      [node],
    )
  ).rows[0]
  if (!host) throw unavailable()
  return host
}
export type StoredPermit = {
  host_revision: number
  permit_digest: string
  request_digest: string
  source_artifact_id: string
  claim: TeamProgramPermit['claim']
}
export async function savedPermit(client: PoolClient, id: string, nodeId: string) {
  return (
    await client.query<StoredPermit>(
      'SELECT host_revision,permit_digest,request_digest,source_artifact_id,claim FROM team_skill_invocations WHERE id=$1 AND node_id=$2',
      [id, nodeId],
    )
  ).rows[0]
}

export async function storeInvocation(
  ctx: Context,
  client: PoolClient,
  binding: Binding,
  hostRevision: number,
  fingerprint: string,
  source: string,
  permit: TeamProgramPermit,
) {
  const { claim } = permit
  const inserted = await client.query(
    `INSERT INTO team_skill_invocations(id,execution_id,node_id,host_revision,request_digest,permit_digest,claim,source_artifact_id)
     VALUES($1,$2,$3,$4,$5,$6,$7,$8) ON CONFLICT(id) DO NOTHING`,
    [
      claim.invocationId,
      claim.executionId,
      binding.nodeId,
      hostRevision,
      fingerprint,
      sha256(canonicalJson(claim)),
      claim,
      source,
    ],
  )
  if (!inserted.rowCount) throw unavailable()
  await ctx.files.attachProgramInput(
    client,
    binding,
    claim.executionId,
    claim.invocationId,
    claim.artifact,
  )
}
