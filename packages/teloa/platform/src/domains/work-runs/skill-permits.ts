import { randomUUID, type KeyObject } from 'node:crypto'
import type { Context } from 'cordis'
import type { PoolClient } from 'pg'
import {
  canonicalJson,
  applicationInputPrefix,
  cliGrantListPath,
  cliGrantPermitPath,
  cliRunClaim,
  packApplicationInput,
  signCliRunPermit,
  checkRequestProof,
  employeeScriptListPath,
  requestProof,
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
  type CliRunClaim,
  type TeamProgramPermit,
} from '@teloa/protocol/node'
import { HttpError } from '../http/index.ts'
import type { ProgramFileReader } from '../files/index.ts'
import { appendWorkbenchChange } from '../events/index.ts'
import {
  employeeScriptDirectory,
  permittedEmployeeScript,
  standaloneScripts,
} from '../skill-library/index.ts'
import { pairedToolTurn } from './tool-access.ts'
import { employeeCliGrants, permittedCliOperation } from '../application-programs/index.ts'

const unavailable = () => new HttpError(403, 'team_skill_permit_unavailable')
async function signedTurn(
  ctx: Context,
  client: PoolClient,
  binding: Binding,
  executionId: string,
  path: string,
  digest: string,
  nodeProof: string,
) {
  const { row } = await pairedToolTurn(ctx, client, executionId, binding)
  if (!checkRequestProof(row.public_key, row.token, 'POST', path, digest, nodeProof))
    throw unavailable()
  return row
}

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
type StoredPermit = {
  host_revision: number
  permit_digest: string
  request_digest: string
  source_artifact_id: string
  claim: SkillRunClaim | CliRunClaim
}
async function savedPermit(client: PoolClient, id: string, nodeId: string) {
  return (
    await client.query<StoredPermit>(
      'SELECT host_revision,permit_digest,request_digest,source_artifact_id,claim FROM team_skill_invocations WHERE id=$1 AND node_id=$2',
      [id, nodeId],
    )
  ).rows[0]
}

async function currentProgram(
  ctx: Context,
  client: PoolClient,
  saved: StoredPermit,
  binding: Binding,
  purpose: 'continue' | 'receipt',
) {
  const claim =
    'kind' in saved.claim ? cliRunClaim.parse(saved.claim) : skillRunClaim.parse(saved.claim)
  if (!binding.teamId || !sameBinding(binding, claim.binding)) throw unavailable()
  const { row } = await pairedToolTurn(ctx, client, claim.executionId, binding)
  const host = await pinnedHost(client, binding.nodeId)
  if (
    host.revision !== saved.host_revision ||
    host.executor_key !== claim.executorKey ||
    row.employee_id !== claim.employeeId ||
    row.task_id !== claim.taskId
  )
    throw unavailable()
  const now = Date.now()
  if (purpose === 'continue' && (now < claim.issuedAt || now >= claim.expiresAt))
    throw unavailable()
  if ('kind' in claim) {
    const grants = await permittedCliOperation(
      ctx,
      client,
      binding,
      claim.employeeId,
      claim,
      !!claim.credentialVariable,
    )
    if (
      grants.file.id !== saved.source_artifact_id ||
      grants.credentialVariable !== claim.credentialVariable ||
      grants.versionId !== claim.versionId ||
      grants.definitionDigest !== claim.definitionDigest ||
      grants.installationRevision !== claim.installationRevision
    )
      throw unavailable()
    const prefix = applicationInputPrefix(grants.resource)
    if (prefix.length + grants.file.bytes !== claim.artifact.bytes) throw unavailable()
    return { ...grants.file, prefix }
  }
  const grants = await permittedEmployeeScript(
    client,
    {
      workspace: binding.workspaceId,
      team: binding.teamId,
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
    grants.artifact.id !== saved.source_artifact_id
  )
    throw unavailable()
  return grants.artifact
}

async function storeInvocation(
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

export function skillProgramFileReader(ctx: Context): ProgramFileReader {
  return async (client, invocationId, executionId, nodeId, file) => {
    const saved = await savedPermit(client, invocationId, nodeId)
    if (
      !saved ||
      saved.claim.executionId !== executionId ||
      saved.claim.artifact.id !== file.id ||
      saved.claim.artifact.digest !== file.digest ||
      saved.claim.artifact.bytes !== file.bytes ||
      saved.source_artifact_id === file.id
    )
      throw unavailable()
    return currentProgram(ctx, client, saved, saved.claim.binding, 'continue')
  }
}

export async function answerSkillAuthority(
  ctx: Context,
  key: KeyObject,
  binding: Binding,
  request: SkillAuthorityRequest,
  environmentCredentials: boolean,
): Promise<SkillAuthorityReply> {
  if (!binding.teamId) throw unavailable()
  const team = binding.teamId
  return ctx.database.retryRolledBackTransaction(async (client) => {
    if (request.kind === 'cliPermit') {
      const { call } = request,
        fingerprint = sha256(canonicalJson(call))
      const row = await signedTurn(
        ctx,
        client,
        binding,
        call.executionId,
        cliGrantPermitPath(call.executionId),
        fingerprint,
        request.nodeProof,
      )
      const host = await pinnedHost(client, binding.nodeId)
      const grants = await permittedCliOperation(
        ctx,
        client,
        binding,
        row.employee_id,
        call,
        environmentCredentials,
      )
      if (
        grants.versionId !== call.versionId ||
        grants.definitionDigest !== call.definitionDigest ||
        grants.installationRevision !== call.installationRevision
      )
        throw unavailable()
      await client.query('SELECT pg_advisory_xact_lock(hashtextextended($1,0))', [
        'skill-invocation:' + call.invocationId,
      ])
      const saved = await savedPermit(client, call.invocationId, binding.nodeId)
      if (saved) {
        if (
          !('kind' in saved.claim) ||
          saved.claim.credentialVariable !== grants.credentialVariable ||
          saved.request_digest !== fingerprint ||
          saved.host_revision !== host.revision ||
          saved.claim.executorKey !== host.executor_key ||
          saved.claim.employeeId !== row.employee_id ||
          saved.claim.taskId !== row.task_id ||
          saved.source_artifact_id !== grants.file.id
        )
          throw unavailable()
        return { kind: 'cliPermit', permit: signCliRunPermit(key, saved.claim) }
      }
      const bytes = packApplicationInput(grants.resource, await ctx.files.content.read(grants.file))
      const now = Date.now()
      const permit = signCliRunPermit(key, {
        ...call,
        executionId: row.execution_id,
        kind: 'application-cli',
        ...(grants.credentialVariable ? { credentialVariable: grants.credentialVariable } : {}),
        binding: { ...binding, teamId: team },
        executorKey: host.executor_key,
        receiptId: randomUUID(),
        taskId: row.task_id,
        employeeId: row.employee_id,
        artifact: { id: randomUUID(), bytes: bytes.length, digest: sha256(bytes) },
        issuedAt: now,
        expiresAt: now + skillPermitLifetimeMs,
      })
      await storeInvocation(
        ctx,
        client,
        binding,
        host.revision,
        fingerprint,
        grants.file.id,
        permit,
      )
      return { kind: 'cliPermit', permit }
    }
    if (request.kind === 'list' || request.kind === 'cliList') {
      const { query } = request
      const path =
        request.kind === 'cliList'
          ? cliGrantListPath(query.executionId)
          : employeeScriptListPath(query.executionId)
      const row = await signedTurn(
        ctx,
        client,
        binding,
        query.executionId,
        path,
        sha256(canonicalJson(query)),
        request.nodeProof,
      )
      await pinnedHost(client, binding.nodeId)
      const pageProof = (page: unknown) =>
        requestProof(key, row.token, 'RESPONSE', path, sha256(canonicalJson([query, page])))
      if (request.kind === 'cliList') {
        const page = await employeeCliGrants(
          ctx,
          client,
          binding,
          row.employee_id,
          request.query.after,
          environmentCredentials,
        )
        return { kind: 'cliList', page, proof: pageProof(page) }
      }
      const page = await employeeScriptDirectory(
        ctx,
        client,
        binding.workspaceId,
        team,
        row.employee_id,
        request.query.after,
      )
      return { kind: 'list', page, proof: pageProof(page) }
    }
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
        const values = [request.invocationId, request.body.resultDigest, request.proof]
        const first = await client.query(
          `UPDATE team_skill_invocations SET result_digest=$2,receipt_signature=$3,confirmed_at=clock_timestamp()
           WHERE id=$1 AND result_digest IS NULL`,
          values,
        )
        if (first.rowCount)
          await appendWorkbenchChange(client, binding.workspaceId, { kind: 'workChanged' })
        else {
          const original = await client.query(
            'SELECT 1 FROM team_skill_invocations WHERE id=$1 AND result_digest=$2 AND receipt_signature=$3',
            values,
          )
          if (!original.rowCount) throw unavailable()
        }
      }
      return { kind: 'recorded' }
    }
    if (request.kind === 'permit') {
      const { call } = request
      const fingerprint = sha256(canonicalJson(call))
      const row = await signedTurn(
        ctx,
        client,
        binding,
        call.executionId,
        skillInvocationPath(call.executionId),
        fingerprint,
        request.nodeProof,
      )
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
      if (
        call.grants &&
        (call.grants.employeeRevision !== grants.employeeRevision ||
          call.grants.installationRevision !== grants.installationRevision)
      )
        throw unavailable()
      // One original claim also survives a lost commit acknowledgement. A retry cannot renew its lifetime.
      await client.query('SELECT pg_advisory_xact_lock(hashtextextended($1,0))', [
        'skill-invocation:' + call.invocationId,
      ])
      const saved = await savedPermit(client, call.invocationId, binding.nodeId)
      if (saved) {
        if (
          'kind' in saved.claim ||
          saved.request_digest !== fingerprint ||
          saved.host_revision !== host.revision ||
          saved.claim.employeeId !== row.employee_id ||
          saved.claim.taskId !== row.task_id ||
          saved.claim.executorKey !== host.executor_key ||
          saved.source_artifact_id !== grants.artifact.id ||
          saved.claim.installationRevision !== grants.installationRevision ||
          saved.claim.employeeRevision !== grants.employeeRevision
        )
          throw unavailable()
        return { kind: 'permit', permit: signSkillPermit(key, saved.claim) }
      }
      if (call.grants && !(await standaloneScripts(ctx, grants.artifact)).has(call.script))
        throw unavailable()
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
        artifact: { ...grants.artifact, id: randomUUID() },
      })
      await storeInvocation(
        ctx,
        client,
        binding,
        host.revision,
        fingerprint,
        grants.artifact.id,
        permit,
      )
      return { kind: 'permit', permit }
    }
    const { check } = request
    const saved = await savedPermit(client, check.invocationId, binding.nodeId)
    if (!saved || check.permitDigest !== saved.permit_digest) throw unavailable()
    await currentProgram(ctx, client, saved, binding, check.purpose)
    return { kind: 'recheck', proof: signSkillRecheck(key, check) }
  })
}
