import { randomUUID, type KeyObject } from 'node:crypto'
import type { Context } from 'cordis'
import type { PoolClient } from 'pg'
import {
  canonicalJson,
  checkRequestProof,
  sha256,
  signSkillPermit,
  signSkillRecheck,
  skillInvocationPath,
  skillPermitLifetimeMs,
  skillRunClaim,
  sameBinding,
  verifySkillReceipt,
  type Binding,
  type SkillAuthorityRequest,
  type SkillAuthorityReply,
  type SkillRunClaim,
} from '@teloa/protocol/node'
import { HttpError } from '../http/index.ts'
import { permittedEmployeeScript } from '../skill-library/index.ts'
import { pairedToolTurn } from './tool-access.ts'

const unavailable = () => new HttpError(403, 'team_skill_permit_unavailable')
async function pinnedHost(client: PoolClient, node: string) {
  const host = (
    await client.query<{ executor_key: string; revision: number }>(
      'SELECT executor_key,revision FROM team_skill_hosts WHERE node_id=$1 AND executor_key IS NOT NULL FOR SHARE',
      [node],
    )
  ).rows[0]
  if (!host) throw unavailable()
  return host
}
async function savedPermit(client: PoolClient, id: string, nodeId: string) {
  return (
    await client.query<{
      host_revision: number
      permit_digest: string
      request_digest: string
      claim: SkillRunClaim
    }>(
      'SELECT host_revision,permit_digest,request_digest,claim FROM team_skill_invocations WHERE id=$1 AND node_id=$2',
      [id, nodeId],
    )
  ).rows[0]
}

export async function answerSkillAuthority(
  ctx: Context,
  key: KeyObject,
  binding: Binding,
  request: SkillAuthorityRequest,
): Promise<SkillAuthorityReply> {
  if (!binding.teamId) throw unavailable()
  const team = binding.teamId
  return ctx.database.retryRolledBackTransaction(async (client) => {
    if (request.kind === 'receipt') {
      const saved = await savedPermit(client, request.invocationId, binding.nodeId)
      if (
        !saved ||
        request.receiptId !== saved.claim.receiptId ||
        !sameBinding(binding, saved.claim.binding) ||
        !verifySkillReceipt(
          saved.claim.executorKey,
          saved.permit_digest,
          request.receiptId,
          request.body,
          request.proof,
        )
      )
        throw unavailable()
      const active = await client.query(
        'SELECT 1 FROM node_bindings WHERE node_id=$1 AND revoked_at IS NULL FOR SHARE',
        [binding.nodeId],
      )
      if (!active.rowCount) throw unavailable()
      const host = await pinnedHost(client, binding.nodeId)
      if (host.revision !== saved.host_revision || host.executor_key !== saved.claim.executorKey)
        throw unavailable()
      // This accepts an immutable result hash, even if the task has since closed. It never delivers
      // the result text to the employee or issues another run. An older unknown notice cannot regress it.
      if (request.body.state === 'confirmed') {
        const result = await client.query(
          `UPDATE team_skill_invocations SET result_digest=$2,
          receipt_signature=$3,confirmed_at=COALESCE(confirmed_at,clock_timestamp())
          WHERE id=$1 AND (result_digest IS NULL OR (result_digest=$2 AND receipt_signature=$3))`,
          [request.invocationId, request.body.resultDigest, request.proof],
        )
        if (!result.rowCount) throw unavailable()
      }
      return { kind: 'recorded' }
    }
    if (request.kind === 'permit') {
      const { call } = request
      const fingerprint = sha256(canonicalJson(call))
      const { row } = await pairedToolTurn(ctx, client, call.executionId, binding)
      if (
        !checkRequestProof(
          row.public_key,
          row.token,
          'POST',
          skillInvocationPath(call.executionId),
          fingerprint,
          request.nodeProof,
        )
      )
        throw unavailable()
      const host = await pinnedHost(client, binding.nodeId)
      const grants = await permittedEmployeeScript(
        client,
        {
          workspace: binding.workspaceId,
          team,
          resource: call.resourceId,
        },
        row.employee_id,
        call.script,
        call.versionId,
        call.artifactDigest,
      )
      // One original claim also survives a lost commit acknowledgement. A retry cannot renew its lifetime.
      await client.query('SELECT pg_advisory_xact_lock(hashtextextended($1,0))', [
        'skill-invocation:' + call.invocationId,
      ])
      const saved = await savedPermit(client, call.invocationId, binding.nodeId)
      if (saved) {
        if (
          saved.request_digest !== fingerprint ||
          saved.host_revision !== host.revision ||
          saved.claim.employeeId !== row.employee_id ||
          saved.claim.taskId !== row.task_id ||
          saved.claim.executorKey !== host.executor_key ||
          saved.claim.artifact.id !== grants.artifact.id ||
          saved.claim.installationRevision !== grants.installationRevision ||
          saved.claim.employeeRevision !== grants.employeeRevision
        )
          throw unavailable()
        return { kind: 'permit', permit: signSkillPermit(key, saved.claim) }
      }
      const now = Date.now()
      const permit = signSkillPermit(key, {
        binding: { ...binding, teamId: team },
        executorKey: host.executor_key,
        invocationId: call.invocationId,
        receiptId: randomUUID(),
        executionId: row.execution_id,
        taskId: row.task_id,
        employeeId: row.employee_id,
        resourceId: call.resourceId,
        versionId: call.versionId,
        script: call.script,
        inputDigest: call.inputDigest,
        issuedAt: now,
        expiresAt: now + skillPermitLifetimeMs,
        ...grants,
      })
      const inserted = await client.query(
        `INSERT INTO team_skill_invocations(id,execution_id,node_id,host_revision,request_digest,permit_digest,claim)
        VALUES($1,$2,$3,$4,$5,$6,$7) ON CONFLICT(id) DO NOTHING`,
        [
          call.invocationId,
          row.execution_id,
          binding.nodeId,
          host.revision,
          fingerprint,
          sha256(canonicalJson(permit.claim)),
          permit.claim,
        ],
      )
      if (!inserted.rowCount) throw unavailable()
      return { kind: 'permit', permit }
    }
    const { check } = request
    const saved = await savedPermit(client, check.invocationId, binding.nodeId)
    if (!saved || check.permitDigest !== saved.permit_digest) throw unavailable()
    const claim = skillRunClaim.parse(saved.claim)
    const { row } = await pairedToolTurn(ctx, client, claim.executionId, binding)
    const host = await pinnedHost(client, binding.nodeId)
    if (
      host.revision !== saved.host_revision ||
      host.executor_key !== claim.executorKey ||
      row.employee_id !== claim.employeeId ||
      row.task_id !== claim.taskId ||
      (check.purpose === 'continue' &&
        (Date.now() < claim.issuedAt || Date.now() >= claim.expiresAt))
    )
      throw unavailable()
    const grants = await permittedEmployeeScript(
      client,
      {
        workspace: binding.workspaceId,
        team,
        resource: claim.resourceId,
      },
      claim.employeeId,
      claim.script,
      claim.versionId,
      claim.artifact.digest,
    )
    if (
      grants.employeeRevision !== claim.employeeRevision ||
      grants.installationRevision !== claim.installationRevision ||
      grants.artifact.id !== claim.artifact.id
    )
      throw unavailable()
    return { kind: 'recheck', proof: signSkillRecheck(key, check) }
  })
}
