import type { KeyObject } from 'node:crypto'
import type { Context } from 'cordis'
import type { PoolClient } from 'pg'
import {
  skillApplicationOperationId,
  type Binding,
  type SignedSkillApplicationCall,
  type SkillRunClaim,
} from '@teloa/protocol/node'
import { employeeLocalRead } from '../application-programs/index.ts'
import { HttpError } from '../http/index.ts'
import { issueCliRun } from './cli-permits.ts'
import { issueLocalRead } from './local-mcp-permits.ts'

export async function issueScriptLocalApplication(
  ctx: Context,
  key: KeyObject,
  client: PoolClient,
  binding: Binding,
  parent: SkillRunClaim,
  call: SignedSkillApplicationCall,
  target: { resourceId: string; grantId: string; accountId: string; cli: boolean },
  environmentCredentials: boolean,
) {
  const invocationId = skillApplicationOperationId(parent.invocationId, call.index)
  const unavailable = () => new HttpError(403, 'script_application_unavailable')
  const turn = {
    employee_id: parent.employeeId,
    task_id: parent.taskId,
    execution_id: parent.executionId,
  }
  const request = {
    executionId: parent.executionId,
    invocationId,
    inputDigest: call.parametersDigest,
    grantId: target.grantId,
  }
  let local
  if (target.cli) {
    const permit = await issueCliRun(
      ctx,
      key,
      client,
      parent.binding,
      turn,
      {
        ...request,
        resourceId: target.resourceId,
        accountId: target.accountId,
        operation: call.operation,
      },
      environmentCredentials,
    )
    local = { permit }
  } else {
    const grant = await employeeLocalRead(ctx, client, binding, parent.employeeId, target.grantId)
    if (
      grant.resource_id !== target.resourceId ||
      grant.account_id !== target.accountId ||
      grant.tool !== call.operation
    )
      throw unavailable()
    const reply = await issueLocalRead(ctx, key, client, binding, turn, {
      ...request,
      toolDigest: grant.observed.digest,
    })
    if (reply.kind !== 'localMcpRead') throw unavailable()
    local = { permit: reply.permit, session: reply.session }
  }
  await client.query(
    `INSERT INTO employee_skill_local_invocations(parent_id,position,child_id,application)
      VALUES($1,$2,$3,$4) ON CONFLICT DO NOTHING`,
    [parent.invocationId, call.index, invocationId, call.application],
  )
  const same = await client.query(
    'SELECT 1 FROM employee_skill_local_invocations WHERE parent_id=$1 AND position=$2 AND child_id=$3 AND application=$4',
    [parent.invocationId, call.index, invocationId, call.application],
  )
  if (!same.rowCount) throw unavailable()
  return { local }
}
