import { randomUUID } from 'node:crypto'
import type { Context } from 'cordis'
import type { PoolClient } from 'pg'
import {
  effectiveProviderRetry,
  type CredentialMaterial,
  type AuxiliaryPurpose,
  type AuxiliaryReceipt,
  type ModelConfiguration,
} from '@teloa/protocol'
import { canonicalJson, sha256 } from '@teloa/protocol/node'
import type { TeamScope } from '../teams/index.ts'
import { HttpError } from '../http/index.ts'
import { appendWorkbenchChange } from '../events/index.ts'
import { wakeBudgetWaiters } from '../work-quotas/index.ts'
import { reserveAuxiliary } from './budget.ts'
import { callTextModel, type ModelAnswer } from './provider.ts'
import type { AuxiliaryUse, Job, Sources, Subject } from './types.ts'

const view = 'id,purpose,status,reason'
const timeoutMs = 45000
function ownerOf(job: Job): TeamScope {
  return { userId: job.owner_id, workspace: { id: job.workspace_id } }
}
type Dispatch = {
  job: Job
  attempt: string
  model: ModelConfiguration
  credential: CredentialMaterial | null
  sources: Sources
  maxTokens: number
  durationMs: number
}

export class AuxiliaryModels {
  private readonly uses = new Map<AuxiliaryPurpose, AuxiliaryUse>()
  private readonly closing = new AbortController()
  private readonly inFlight = new Set<Promise<void>>()
  constructor(private readonly ctx: Context) {}
  register(purpose: AuxiliaryPurpose, use: AuxiliaryUse) {
    if (this.uses.has(purpose)) throw Error('Auxiliary purpose already registered')
    this.uses.set(purpose, use)
    return () => {
      if (this.uses.get(purpose) === use) this.uses.delete(purpose)
    }
  }
  private use(purpose: AuxiliaryPurpose) {
    const value = this.uses.get(purpose)
    if (!value) throw new HttpError(503, 'auxiliary_use_unavailable')
    return value
  }
  async submit(
    c: PoolClient,
    owner: TeamScope,
    purpose: AuxiliaryPurpose,
    subject: Subject,
    requestId: string,
    naturalKey?: string,
  ): Promise<AuxiliaryReceipt> {
    const signature = sha256(canonicalJson({ purpose, subject })),
      key = naturalKey ?? signature
    await c.query('SELECT pg_advisory_xact_lock(hashtextextended($1,706))', [
      owner.workspace.id + ':' + requestId,
    ])
    const old = (
      await c.query<AuxiliaryReceipt & { signature: string }>(
        'SELECT j.id,j.purpose,j.status,j.reason,q.signature FROM auxiliary_requests q JOIN auxiliary_jobs j ON j.id=q.job_id WHERE q.workspace_id=$1 AND q.request_id=$2',
        [owner.workspace.id, requestId],
      )
    ).rows[0]
    if (old && old.signature !== signature) throw new HttpError(409, 'auxiliary_request_changed')
    await this.use(purpose).prepare(c, owner, subject, old ? 'read' : 'write')
    if (old) {
      const { id, status, reason } = old
      return { id, purpose, status, reason }
    }
    const { preferences } = await this.ctx.workspaceModels.current(c, owner)
    const modelId = preferences.auxiliaryId ?? preferences.primaryId
    if (!modelId) throw new HttpError(409, 'platform_model_unconfigured')
    const existing = await c.query<AuxiliaryReceipt & { subject: Subject }>(
      "INSERT INTO auxiliary_jobs(id,workspace_id,owner_id,purpose,subject,subject_key,model_id)VALUES($1,$2,$3,$4,$5,$6,$7) ON CONFLICT(workspace_id,purpose,subject_key) WHERE status<>'failed' DO UPDATE SET subject_key=EXCLUDED.subject_key RETURNING " +
        view +
        ',subject',
      [randomUUID(), owner.workspace.id, owner.userId, purpose, subject, key, modelId],
    )
    const job = existing.rows[0]!
    if (canonicalJson(job.subject) !== canonicalJson(subject))
      throw new HttpError(409, 'auxiliary_subject_changed')
    await c.query(
      'INSERT INTO auxiliary_requests(workspace_id,request_id,job_id,signature)VALUES($1,$2,$3,$4)',
      [owner.workspace.id, requestId, job.id, signature],
    )
    return { id: job.id, purpose: job.purpose, status: job.status, reason: job.reason }
  }
  async state(
    c: PoolClient,
    owner: TeamScope,
    id: string,
    expectedPurpose: AuxiliaryPurpose,
    allowed?: (subject: Subject) => boolean,
  ) {
    const row = (
      await c.query<AuxiliaryReceipt & { subject: Subject }>(
        'SELECT ' +
          view +
          ',subject FROM auxiliary_jobs WHERE id::text=$1 AND workspace_id=$2 AND owner_id=$3 AND purpose=$4',
        [id, owner.workspace.id, owner.userId, expectedPurpose],
      )
    ).rows[0]
    if (!row || (allowed && !allowed(row.subject)))
      throw new HttpError(404, 'auxiliary_job_unavailable')
    await this.use(expectedPurpose).prepare(c, owner, row.subject, 'read')
    return { id: row.id, purpose: row.purpose, status: row.status, reason: row.reason }
  }
  private async claim(c: PoolClient): Promise<Dispatch | null> {
    const purposes = [...this.uses.keys()]
    const job = (
      await c.query<Job>(
        "SELECT * FROM auxiliary_jobs WHERE purpose=ANY($1::text[]) AND status IN('queued','waiting') AND due_at<=clock_timestamp() ORDER BY due_at,id LIMIT 1 FOR UPDATE SKIP LOCKED",
        [purposes],
      )
    ).rows[0]
    if (!job) return null
    const owner = ownerOf(job)
    await c.query('SAVEPOINT prepare_auxiliary')
    try {
      const sources = await this.use(job.purpose).prepare(c, owner, job.subject, 'write')
      const model = await this.ctx.workspaceModels.resolve(c, owner, job.model_id)
      if (model.secret.mode === 'environment')
        throw new HttpError(409, 'model_credential_only_on_node')
      if (model.provider === 'dsh-default' && model.secret.mode === 'none')
        throw new HttpError(409, 'model_platform_credential_required')
      const credential =
        model.secret.mode === 'platform'
          ? await this.ctx.credentials.useModel(
              c,
              owner,
              null,
              model.secret.credentialId,
              model,
              async (value) => value,
            )
          : null
      const reservation = await reserveAuxiliary(c, job.workspace_id, sources, model.price ?? null)
      const attempt = randomUUID(),
        ordinal = job.attempts + 1
      await c.query(
        `INSERT INTO auxiliary_attempts(id,job_id,ordinal,workspace_id,conversation_id,team_id,task_id,plan_id,source_digest,requested_model,price,reservation,model_id,retry_policy)
        VALUES($1,$2,$3,$4,$5,$6,$7,$8,$9,$10,$11,$12,$13,$14)`,
        [
          attempt,
          job.id,
          ordinal,
          job.workspace_id,
          sources.conversationId ?? null,
          sources.teamId ?? null,
          sources.taskId ?? null,
          sources.planId ?? null,
          sha256(canonicalJson(sources)),
          model.model,
          model.price ?? null,
          reservation,
          job.model_id,
          model.retryPolicy ?? null,
        ],
      )
      await c.query(
        "UPDATE auxiliary_jobs SET status='running',reason=NULL,attempts=$2,expires_at=clock_timestamp()+interval '65 seconds' WHERE id=$1",
        [job.id, ordinal],
      )
      return {
        job: { ...job, attempts: ordinal },
        attempt,
        model,
        credential,
        sources,
        durationMs: Math.min(timeoutMs, reservation?.durationMs ?? timeoutMs),
        maxTokens: Math.min(
          reservation?.outputTokens ?? 4096,
          job.purpose === 'title' ? 256 : job.purpose === 'suggestions' ? 1024 : 4096,
        ),
      }
    } catch (e) {
      if (!(e instanceof HttpError)) throw e
      await c.query('ROLLBACK TO SAVEPOINT prepare_auxiliary')
      const daily = job.purpose === 'memory' && job.subject.trigger === 'daily'
      const waiting =
        daily &&
        (e.message.startsWith('model_quota_workspace_') || e.message === 'background_paused')
      const status = waiting ? 'waiting' : 'failed'
      await c.query(
        `UPDATE auxiliary_jobs SET status=$3,reason=$2,
        due_at=CASE WHEN $3='waiting' THEN clock_timestamp()+interval '1 minute' ELSE due_at END WHERE id=$1`,
        [job.id, e.message, status],
      )
      if (job.status !== status || job.reason !== e.message)
        await appendWorkbenchChange(c, job.workspace_id, { kind: 'workChanged' })
      return null
    }
  }
  /** A repeated transport receipt is harmless. The internal caller alone can attach it to a sent attempt. */
  async settle(c: PoolClient, jobId: string, attemptId: string, answer: ModelAnswer) {
    const job = (await c.query<Job>('SELECT * FROM auxiliary_jobs WHERE id=$1 FOR UPDATE', [jobId]))
      .rows[0]
    if (!job) throw new HttpError(404, 'auxiliary_job_unavailable')
    const attempt = (
      await c.query<{
        receipt: string | null
        retry_policy: ModelConfiguration['retryPolicy'] | null
        source_digest: string
        ordinal: number
        task_id: string | null
        plan_id: string | null
      }>(
        'SELECT receipt,retry_policy,source_digest,ordinal,task_id,plan_id FROM auxiliary_attempts WHERE id=$1 AND job_id=$2 FOR UPDATE',
        [attemptId, jobId],
      )
    ).rows[0]
    if (!attempt) throw new HttpError(404, 'model_attempt_unavailable')
    const signature = sha256(canonicalJson(answer))
    if (job.status === 'needs-review' && answer.outcome === 'uncertain' && !attempt.receipt) return
    if (attempt.receipt) {
      if (attempt.receipt !== signature) throw new HttpError(409, 'model_receipt_changed')
      return
    }
    if (job.attempts !== attempt.ordinal || !['running', 'needs-review'].includes(job.status))
      throw new HttpError(409, 'model_attempt_changed')
    const owner = ownerOf(job)
    let status = 'completed',
      reason: string | null = null,
      delay = 0
    if (answer.outcome === 'ok') {
      await c.query('SAVEPOINT publish_auxiliary')
      try {
        const use = this.use(job.purpose),
          sources = await use.prepare(c, owner, job.subject, 'write')
        if (sha256(canonicalJson(sources)) !== attempt.source_digest)
          throw new HttpError(409, 'model_sources_changed')
        await use.publish(c, owner, job.subject, job.id, answer.text)
      } catch (e) {
        if (!(e instanceof HttpError)) throw e
        await c.query('ROLLBACK TO SAVEPOINT publish_auxiliary')
        status = 'failed'
        reason = e.message
      }
    } else {
      status = answer.outcome === 'uncertain' ? 'needs-review' : 'failed'
      reason = answer.reason
      if (answer.outcome !== 'uncertain') {
        const {
          preferences: { backoff },
        } = await this.ctx.workspaceModels.current(c, owner)
        const policy = attempt.retry_policy
          ? effectiveProviderRetry(attempt.retry_policy, backoff)
          : null
        const code: Record<string, string> = {
          model_rate_limited: 'RATE_LIMIT',
          model_service_unavailable: 'SERVER',
          model_unreachable: 'TRANSPORT',
          model_credentials_rejected: 'AUTH',
          model_response_invalid: 'MALFORMED_RESPONSE',
          model_response_incomplete: 'EMPTY_RESPONSE',
        }
        const retry =
          policy?.mode === 'always' ||
          (policy?.mode === 'normal'
            ? policy.retryableCodes.includes(code[answer.reason] ?? answer.reason)
            : answer.outcome === 'retry')
        if (
          retry &&
          (policy?.mode === 'always' ||
            attempt.ordinal <= (policy?.maxRetries ?? backoff.maxRetries))
        ) {
          status = 'waiting'
          const initial = policy?.backoff?.initialDelayMs ?? backoff.initialDelayMs,
            max = policy?.backoff?.maxDelayMs ?? backoff.maxDelayMs
          const jitter = policy?.backoff?.jitterRatio ?? 0
          delay = Math.round(
            Math.min(
              max,
              Math.min(max, initial * 2 ** (attempt.ordinal - 1)) *
                (1 + jitter * (2 * Math.random() - 1)),
            ),
          )
        }
      }
    }
    await c.query(
      'UPDATE auxiliary_attempts SET receipt=$2,actual_model=$3,usage=$4,billed=$5,status=$6,finished_at=clock_timestamp() WHERE id=$1',
      [
        attemptId,
        answer.outcome === 'uncertain' ? null : signature,
        answer.actualModel,
        answer.usage,
        answer.billed,
        answer.outcome,
      ],
    )
    await c.query(
      "UPDATE auxiliary_jobs SET status=$2,reason=$3,due_at=clock_timestamp()+$4*interval '1 millisecond',expires_at=NULL WHERE id=$1",
      [jobId, status, reason, delay],
    )
    await wakeBudgetWaiters(
      c,
      job.workspace_id,
      attempt.task_id ?? undefined,
      attempt.plan_id ?? undefined,
    )
    await appendWorkbenchChange(c, job.workspace_id, { kind: 'workChanged' })
  }
  private async next() {
    const call = await this.ctx.database.transaction((c) => this.claim(c))
    if (!call) return
    const { job, attempt, model, credential, sources, maxTokens } = call
    const signal = AbortSignal.any([this.closing.signal, AbortSignal.timeout(call.durationMs)])
    const answer = await callTextModel({
      model,
      credential,
      purpose: job.purpose,
      input: sources.text,
      attempt,
      maxTokens,
      signal,
    })
    // The provider has already answered. Settle the same attempt and receipt on each try.
    await this.ctx.database.retryRolledBackTransaction((c) =>
      this.settle(c, job.id, attempt, answer),
    )
  }
  async recover() {
    await this.ctx.database.transaction(async (c) => {
      const expired = await c.query<{
        workspace_id: string
      }>(`WITH expired AS (UPDATE auxiliary_jobs SET status='needs-review',reason='model_response_unknown',expires_at=NULL
        WHERE status='running' AND expires_at<clock_timestamp() RETURNING id,workspace_id),
        stopped AS (UPDATE auxiliary_attempts a SET status='uncertain',finished_at=clock_timestamp() FROM expired e WHERE a.job_id=e.id AND a.status='running')
        SELECT DISTINCT workspace_id FROM expired`)
      for (const row of expired.rows)
        await appendWorkbenchChange(c, row.workspace_id, { kind: 'workChanged' })
    })
  }
  tick() {
    if (this.closing.signal.aborted || !this.ctx.database.ready || this.inFlight.size >= 2) return
    const task = this.recover()
      .then(() => this.next())
      .catch((err: unknown) => {
        if (!this.closing.signal.aborted)
          console.error(
            'Auxiliary model processing failed',
            (err as { code?: string }).code ?? 'internal_error',
          )
      })
    this.inFlight.add(task)
    void task.finally(() => this.inFlight.delete(task))
  }
  async stop() {
    this.closing.abort()
    await Promise.allSettled(this.inFlight)
  }
}
