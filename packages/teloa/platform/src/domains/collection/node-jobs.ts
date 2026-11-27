import { backgroundPaused } from '../background-control/index.ts'
import { requireTeamIntake } from '../teams/index.ts'
import { randomBytes, randomUUID, type KeyObject } from 'node:crypto'
import type { IncomingMessage } from 'node:http'
import type { Context } from 'cordis'
import type { PoolClient } from 'pg'
import { sourcePage } from '@teloa/protocol'
import {
  checkRequestProof,
  canonicalJson,
  collectionInputPath,
  collectionResultPath,
  collectionPublicKey,
  collectionFailures,
  collectionFile,
  contentDigest,
  filePartBytes,
  requestProof,
  sealCollectionInput,
  sameBinding,
  sha256,
  type Binding,
  type CollectionInputRequest,
  type CollectionResultReady,
} from '@teloa/protocol/node'
import { HttpError } from '../http/index.ts'
import type { SourceRule } from '../sources/index.ts'
import { withSourceRequest } from './access.ts'

type Job = {
  id: string
  ruleId: string
  nodeId: string
  sourceId: string
  teamId: string
  workspaceId: string
  userId: string
  platformId: string
  environmentId: string
  nodeKey: string
  leaseDigest: string
  manual: boolean
  leaseUntil: Date
  bodyLease: string | null
  bodyDigest: string | null
  bodyBytes: number | null
  fromCursor: string | null
  state: 'waiting' | 'complete' | 'failed'
  receipt: unknown
}
const selectJob = `SELECT j.id,j.rule_id AS "ruleId",j.node_id AS "nodeId",j.from_cursor AS "fromCursor",j.state,j.receipt,j.manual_request AS manual,
 j.body_digest AS "bodyDigest",j.body_bytes AS "bodyBytes",j.body_lease AS "bodyLease",j.lease_digest AS "leaseDigest",j.lease_until AS "leaseUntil",
 r.source_id AS "sourceId",s.team_id AS "teamId",n.workspace_id AS "workspaceId",n.owner_id AS "userId",n.public_key AS "nodeKey",
 n.platform_id AS "platformId",n.environment_id AS "environmentId"
 FROM business_collection_jobs j JOIN business_sync_rules r ON r.id=j.rule_id JOIN business_sources s ON s.id=r.source_id
 JOIN node_bindings n ON n.node_id=j.node_id AND n.node_id=s.node_id AND n.team_id=s.team_id AND n.revoked_at IS NULL`
function json(bytes: Buffer): unknown {
  try {
    return JSON.parse(new TextDecoder('utf-8', { fatal: true }).decode(bytes))
  } catch {
    throw new HttpError(422, 'invalid_collection_body')
  }
}
async function body(request: IncomingMessage, limit: number) {
  const chunks: Buffer[] = []
  let size = 0
  for await (const chunk of request) {
    size += chunk.length
    if (size > limit) throw new HttpError(413, 'collection_body_too_large')
    chunks.push(chunk)
  }
  return Buffer.concat(chunks, size)
}
function owner(job: Job) {
  return { userId: job.userId, workspace: { id: job.workspaceId } }
}

export class NodeCollectionJobs {
  private readonly ctx: Context
  private readonly key: KeyObject
  private readonly content
  private scanning = false
  constructor(ctx: Context, key: KeyObject) {
    this.ctx = ctx
    this.key = key
    this.content = ctx.files.content.scoped('source-pages')
  }
  async clean() {
    const db = this.ctx.database
    await db.pool.query(`WITH revoked AS (
     UPDATE business_collection_jobs j SET state='failed',failure='collector_node_revoked',finished_at=clock_timestamp()
     FROM node_bindings n WHERE n.node_id=j.node_id AND n.revoked_at IS NOT NULL AND j.state='waiting' RETURNING j.rule_id,j.from_cursor)
     UPDATE business_sync_rules r SET last_error='collector_node_revoked' FROM revoked WHERE r.id=revoked.rule_id AND r.cursor_value IS NOT DISTINCT FROM revoked.from_cursor`)
    const rows = (
      await db.pool.query<{ id: string }>(
        "SELECT id FROM business_collection_jobs WHERE state<>'waiting' AND cleaned_at IS NULL LIMIT 32",
      )
    ).rows
    for (const { id } of rows) await this.discard(id)
  }
  private async discard(id: string) {
    await this.content.discard(id)
    await this.ctx.database.pool.query(
      "UPDATE business_collection_jobs SET cleaned_at=clock_timestamp() WHERE id=$1 AND state<>'waiting' AND cleaned_at IS NULL",
      [id],
    )
  }
  async queue(client: PoolClient, rule: SourceRule, manual = true) {
    if (!rule.nodeId) throw new HttpError(409, 'source_requires_node')
    if (
      this.ctx.nodes.online(rule.nodeId) &&
      !this.ctx.nodes.onlineCollectors().includes(rule.nodeId)
    )
      throw new HttpError(409, 'collector_not_supported')
    // A scheduled read can follow an existing manual request while the Node is
    // committing its result. It has no reason to lock or alter that request.
    const existing = manual
      ? undefined
      : (
          await client.query<{ id: string }>(
            "SELECT id FROM business_collection_jobs WHERE rule_id=$1 AND state='waiting'",
            [rule.ruleId],
          )
        ).rows[0]
    const job =
      existing ??
      (
        await client.query<{ id: string }>(
          `INSERT INTO business_collection_jobs(id,rule_id,node_id,from_cursor,manual_request) VALUES($1,$2,$3,$4,$5)
    ON CONFLICT(rule_id) WHERE state='waiting' DO UPDATE SET manual_request=business_collection_jobs.manual_request OR EXCLUDED.manual_request RETURNING id`,
          [randomUUID(), rule.ruleId, rule.nodeId, rule.cursor, manual],
        )
      ).rows[0]!
    return {
      state: 'queued' as const,
      jobId: job.id,
      sourceId: rule.id,
      ruleId: rule.ruleId,
      cursor: rule.cursor,
      hasMore: false,
    }
  }
  async dispatch() {
    if (this.scanning) return
    this.scanning = true
    try {
      const nodes = this.ctx.nodes.onlineCollectors()
      if (!nodes.length) return
      // One fresh dispatch per node per sweep; a process restart can resume from the same committed cursor.
      const jobs = await this.ctx.database.transaction(async (client) => {
        const result = await client.query<{ id: string; node_id: string }>(
          `SELECT j.id,j.node_id FROM business_collection_jobs j JOIN node_bindings n ON n.node_id=j.node_id AND n.revoked_at IS NULL JOIN visible_teams t ON t.id=n.team_id AND t.archived_at IS NULL
         WHERE j.node_id=ANY($1::uuid[]) AND (j.manual_request OR NOT EXISTS(SELECT 1 FROM workspaces w WHERE w.id=n.workspace_id AND w.background_paused)) AND j.state='waiting' AND (j.lease_until IS NULL OR j.lease_until<=clock_timestamp())
         ORDER BY j.created_at,j.id LIMIT 32 FOR UPDATE OF j SKIP LOCKED`,
          [nodes],
        )
        const outbound = [],
          claimed = new Set<string>()
        for (const row of result.rows) {
          if (claimed.has(row.node_id)) continue
          claimed.add(row.node_id)
          const token = randomBytes(32).toString('base64url')
          await client.query(
            "UPDATE business_collection_jobs SET lease_digest=$2,lease_until=clock_timestamp()+interval '90 seconds' WHERE id=$1",
            [row.id, sha256(token)],
          )
          outbound.push({ nodeId: row.node_id, id: row.id, token })
        }
        return outbound
      })
      for (const j of jobs)
        this.ctx.nodes.collect(j.nodeId, { type: 'collectSource', jobId: j.id, token: j.token })
    } finally {
      this.scanning = false
    }
  }
  private async authenticate(
    client: PoolClient,
    id: string,
    request: IncomingMessage,
    bytes: Buffer,
  ) {
    const authorization = request.headers.authorization,
      proof = request.headers['x-teloa-proof'],
      path = request.url ?? ''
    if (!authorization?.startsWith('Bearer ') || typeof proof !== 'string')
      throw new HttpError(403, 'collection_proof_required')
    const token = authorization.slice(7),
      digest = sha256(bytes)
    if (request.headers['content-digest'] !== contentDigest(digest))
      throw new HttpError(422, 'collection_digest_mismatch')
    const job = await this.authorize(client, id, token, request.method!, path, digest, proof)
    return { job, path, token, digest }
  }
  private async authorize(
    client: PoolClient,
    id: string,
    token: string,
    method: string,
    path: string,
    digest: string,
    proof: string,
    binding?: Binding,
  ) {
    const job = (
      await client.query<Job>(
        selectJob +
          ' WHERE j.id::text=$1 AND j.lease_until>clock_timestamp() FOR UPDATE OF j FOR SHARE OF n',
        [id],
      )
    ).rows[0]
    if (
      !job ||
      job.leaseDigest !== sha256(token) ||
      (binding && !sameBinding(binding, job)) ||
      !checkRequestProof(job.nodeKey, token, method, path, digest, proof)
    )
      throw new HttpError(403, 'collection_grant_rejected')
    return job
  }
  async input(id: string, request: IncomingMessage) {
    const bytes = await body(request, 2048)
    return this.ctx.database.transaction(async (client) => {
      const { job, token, path } = await this.authenticate(client, id, request, bytes)
      return this.issueInput(client, job, token, path, json(bytes))
    })
  }
  async listenerInput(request: CollectionInputRequest, binding: Binding) {
    const { jobId, token, recipient, proof } = request,
      path = collectionInputPath(jobId)
    return this.ctx.database.transaction(async (client) => {
      const job = await this.authorize(
        client,
        jobId,
        token,
        'POST',
        path,
        sha256(canonicalJson(recipient)),
        proof,
        binding,
      )
      return this.issueInput(client, job, token, path, recipient)
    })
  }
  private async issueInput(
    client: PoolClient,
    job: Job,
    token: string,
    path: string,
    recipient: unknown,
  ) {
    if (job.state !== 'waiting') throw new HttpError(409, 'collection_closed')
    await requireTeamIntake(client, job.teamId)
    if (!job.manual && (await backgroundPaused(client, job.workspaceId)))
      throw new HttpError(425, 'background_paused')
    const parsed = collectionPublicKey.safeParse(recipient)
    if (!parsed.success) throw new HttpError(422, 'invalid_collection_key')
    const scope = owner(job),
      rule = await this.ctx.businessSources.rule(
        client,
        scope,
        job.teamId,
        job.sourceId,
        job.ruleId,
      )
    if (rule.cursor !== job.fromCursor) throw new HttpError(409, 'source_cursor_changed')
    const sealed = await withSourceRequest(this.ctx, client, scope, rule, (input) =>
      sealCollectionInput(parsed.data, {
        ...input,
        jobId: job.id,
        nodeId: job.nodeId,
        teamId: job.teamId,
        sourceId: job.sourceId,
        ruleId: job.ruleId,
        expiresAt: job.leaseUntil.toISOString(),
      }),
    )
    await client.query(
      'UPDATE business_collection_jobs SET input_issued_at=COALESCE(input_issued_at,clock_timestamp()) WHERE id=$1',
      [job.id],
    )
    return { sealed, proof: requestProof(this.key, token, 'RESPONSE', path, sha256(sealed)) }
  }
  async manifest(id: string, request: IncomingMessage) {
    const bytes = await body(request, 2048)
    return this.ctx.database.transaction(async (client) => {
      const { job } = await this.authenticate(client, id, request, bytes),
        file = collectionFile.safeParse(json(bytes))
      if (!file.success) throw new HttpError(422, 'invalid_collection_file')
      const different = job.bodyDigest !== file.data.digest || job.bodyBytes !== file.data.bytes
      if (job.state === 'complete' && !different)
        return { complete: true, receipt: job.receipt, received: [] }
      if (job.state !== 'waiting' || (different && job.bodyLease === job.leaseDigest))
        throw new HttpError(409, 'collection_manifest_changed')
      if (different)
        await client.query('DELETE FROM business_collection_parts WHERE job_id=$1', [id])
      await client.query(
        'UPDATE business_collection_jobs SET body_digest=$2,body_bytes=$3,body_lease=lease_digest WHERE id=$1',
        [id, file.data.digest, file.data.bytes],
      )
      return {
        complete: false,
        received: (
          await client.query<{ part: number }>(
            'SELECT part FROM business_collection_parts WHERE job_id=$1 ORDER BY part',
            [id],
          )
        ).rows.map((r) => r.part),
      }
    })
  }
  async part(id: string, index: string, request: IncomingMessage) {
    if (!/^(0|[1-9]\d?)$/.test(index)) throw new HttpError(416, 'invalid_collection_part')
    const number = Number(index),
      bytes = await body(request, filePartBytes)
    return this.ctx.database.transaction(async (client) => {
      const { job, digest } = await this.authenticate(client, id, request, bytes)
      if (
        job.state !== 'waiting' ||
        !job.bodyDigest ||
        job.bodyBytes === null ||
        job.bodyLease !== job.leaseDigest
      )
        throw new HttpError(409, 'collection_manifest_required')
      if (
        bytes.length !== Math.min(job.bodyBytes - number * filePartBytes, filePartBytes) ||
        !bytes.length
      )
        throw new HttpError(416, 'invalid_collection_part')
      const existing = (
        await client.query<{ digest: string }>(
          'SELECT digest FROM business_collection_parts WHERE job_id=$1 AND part=$2',
          [id, number],
        )
      ).rows[0]
      if (existing && existing.digest !== digest)
        throw new HttpError(409, 'collection_part_changed')
      await this.content.writePart(
        { id, bytes: job.bodyBytes, digest: job.bodyDigest },
        number,
        bytes,
      )
      if (!existing)
        await client.query(
          'INSERT INTO business_collection_parts(job_id,part,bytes,digest)VALUES($1,$2,$3,$4)',
          [id, number, bytes.length, digest],
        )
      return { part: number, digest }
    })
  }
  async complete(id: string, request: IncomingMessage) {
    const bytes = await body(request, 2048)
    const receipt = await this.ctx.database.transaction(async (client) => {
      const { job } = await this.authenticate(client, id, request, bytes),
        manifest = collectionFile.safeParse(json(bytes))
      if (
        !manifest.success ||
        manifest.data.digest !== job.bodyDigest ||
        manifest.data.bytes !== job.bodyBytes ||
        job.bodyLease !== job.leaseDigest
      )
        throw new HttpError(409, 'collection_manifest_changed')
      if (job.state === 'complete') return job.receipt
      if (job.state !== 'waiting') throw new HttpError(409, 'collection_closed')
      const parts = (
        await client.query<{ number: number; digest: string; bytes: number }>(
          'SELECT part AS number,digest,bytes FROM business_collection_parts WHERE job_id=$1 ORDER BY part',
          [id],
        )
      ).rows
      if (parts.length !== Math.ceil(manifest.data.bytes / filePartBytes))
        throw new HttpError(409, 'collection_incomplete')
      const file = { id, ...manifest.data }
      await this.content.assemble(file, parts)
      const received = json(await this.content.read(file))
      return this.savePage(client, job, received)
    })
    await this.discard(id)
    return receipt
  }
  private async savePage(client: PoolClient, job: Job, received: unknown) {
    if (
      !received ||
      typeof received !== 'object' ||
      !('page' in received) ||
      !('hasMore' in received) ||
      typeof received.hasMore !== 'boolean'
    )
      throw new HttpError(422, 'invalid_collection_result')
    const parsed = sourcePage.safeParse(received.page)
    if (
      !parsed.success ||
      parsed.data.cursor !== job.fromCursor ||
      (received.hasMore && parsed.data.nextCursor === parsed.data.cursor)
    )
      throw new HttpError(422, 'invalid_collection_result')
    const result = await this.ctx.businessRecords.commitInTransaction(
      client,
      owner(job),
      job.teamId,
      job.sourceId,
      job.ruleId,
      { kind: 'node', nodeId: job.nodeId },
      parsed.data,
    )
    const resultWithNext = { ...result, hasMore: received.hasMore }
    await client.query(
      "UPDATE business_collection_jobs SET state='complete',receipt=$2,finished_at=clock_timestamp() WHERE id=$1",
      [job.id, resultWithNext],
    )
    return resultWithNext
  }
  async fail(id: string, request: IncomingMessage) {
    const bytes = await body(request, 2048)
    await this.ctx.database.transaction(async (client) => {
      const { job } = await this.authenticate(client, id, request, bytes)
      await this.saveFailure(client, job, json(bytes))
    })
    await this.discard(id)
    return { acknowledged: true }
  }
  private async saveFailure(client: PoolClient, job: Job, failure: unknown) {
    const reason = collectionFailures.safeParse(failure)
    if (!reason.success) throw new HttpError(422, 'invalid_collection_failure')
    if (job.state !== 'waiting') return
    await client.query(
      "UPDATE business_collection_jobs SET state='failed',failure=$2,finished_at=clock_timestamp() WHERE id=$1",
      [job.id, reason.data],
    )
    await client.query(
      'UPDATE business_sync_rules SET last_error=$2 WHERE id=$1 AND cursor_value IS NOT DISTINCT FROM $3',
      [job.ruleId, reason.data, job.fromCursor],
    )
  }
  async listenerResult(
    result: CollectionResultReady,
    token: string,
    binding: Binding,
    read: () => Promise<Buffer>,
    signal: AbortSignal,
  ) {
    const { jobId, ticket, digest, bytes, proof } = result
    const check = async (client: PoolClient) => {
      signal.throwIfAborted()
      const job = await this.authorize(
        client,
        jobId,
        token,
        'POST',
        collectionResultPath(jobId, ticket),
        digest,
        proof,
        binding,
      )
      if (job.state === 'waiting') return job
      if (job.bodyDigest !== digest || job.bodyBytes !== bytes || job.bodyLease !== job.leaseDigest)
        throw new HttpError(409, 'collection_manifest_changed')
    }
    if (!(await this.ctx.database.transaction(check))) return
    const content = await read()
    if (content.length !== bytes || sha256(content) !== digest)
      throw new HttpError(422, 'collection_digest_mismatch')
    const value = json(content)
    await this.ctx.database.transaction(async (client) => {
      const job = await check(client)
      if (!job) return
      if (value && typeof value === 'object' && 'failure' in value)
        await this.saveFailure(client, job, value.failure)
      else await this.savePage(client, job, value)
      await client.query(
        'UPDATE business_collection_jobs SET body_digest=$2,body_bytes=$3,body_lease=lease_digest WHERE id=$1',
        [jobId, digest, bytes],
      )
    })
    await this.discard(jobId)
  }
}
