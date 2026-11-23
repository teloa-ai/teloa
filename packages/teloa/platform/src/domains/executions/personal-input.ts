import type { KeyObject } from 'node:crypto'
import type { IncomingMessage } from 'node:http'
import type { PoolClient } from 'pg'
import {
  canonicalJson,
  checkRequestProof,
  requestProof,
  scopedPublicKey,
  sha256,
} from '@teloa/protocol/node'
import type { Database } from '../storage/index.ts'
import { HttpError, jsonBody } from '../http/index.ts'

type PersonalExecution = {
  token: string
  public_key: string
  owner: string
  workspace: string
  conversation: string
  node: string
  model: string | null
  team: string | null
  employee: string | null
  personal: boolean
}

/** Private execution inputs require a live command and the signature of the assistant's paired Node. */
export async function personalInput(
  db: Database,
  key: KeyObject | undefined,
  request: IncomingMessage,
  id: string,
  resource: 'private-memory' | 'conversation-context' | 'model',
  prepare: (
    client: PoolClient,
    row: PersonalExecution,
    recipient: ReturnType<typeof scopedPublicKey.parse>,
  ) => Promise<string>,
) {
  const proof = request.headers['x-teloa-proof'],
    recipient = scopedPublicKey.safeParse(await jsonBody(request))
  if (!key || typeof proof !== 'string' || !recipient.success)
    throw new HttpError(403, 'execution_proof_required')
  const path = '/node/executions/' + id + '/' + resource
  return db.transaction(async (c) => {
    const row = (
      await c.query<PersonalExecution>(
        `SELECT cmd.id AS token,n.public_key,v.owner_id AS owner,v.workspace_id AS workspace,v.id AS conversation,n.node_id AS node,e.model_account_id AS model,
        n.team_id AS team,side.employee_id AS employee,NOT v.is_side AND NOT EXISTS(SELECT 1 FROM employee_conversation_targets t WHERE t.conversation_id=v.id) AS personal
        FROM executions e JOIN execution_commands cmd ON cmd.execution_id=e.id AND cmd.first_dispatch IS NOT NULL
        JOIN conversations v ON v.id=e.conversation_id LEFT JOIN side_chats side ON side.id=v.id JOIN node_bindings n ON n.node_id=e.node_id AND n.owner_id=v.owner_id AND n.workspace_id=v.workspace_id
        AND (NOT v.is_side AND n.team_id IS NULL OR v.is_side AND $2='model' AND (
          side.environment_id=n.environment_id AND n.team_id IS NOT DISTINCT FROM side.team_id OR
          n.team_id IS NULL AND EXISTS(SELECT 1 FROM active_private_questions j WHERE j.conversation_id=v.id
            AND j.request_id=e.request_id AND j.environment_id=n.environment_id)) )
        AND n.revoked_at IS NULL WHERE NOT EXISTS(SELECT 1 FROM employee_dialogues direct WHERE direct.conversation_id=side.parent_id
          AND NOT EXISTS(SELECT 1 FROM active_employee_dialogues live WHERE live.conversation_id=direct.conversation_id)) AND e.id::text=$1 AND e.task_id IS NULL AND e.state IN ('queued','accepted','running') FOR SHARE OF e,n`,
        [id, resource],
      )
    ).rows[0]
    if (
      !row ||
      !checkRequestProof(
        row.public_key,
        row.token,
        'POST',
        path,
        sha256(canonicalJson(recipient.data)),
        proof,
      )
    )
      throw new HttpError(403, 'execution_proof_rejected')
    const sealed = await prepare(c, row, recipient.data)
    return { sealed, proof: requestProof(key, row.token, 'RESPONSE', path, sha256(sealed)) }
  })
}
