import {
  bindingSchema,
  canonicalJson,
  publicIdentity,
  publicKeyText,
  sha256,
  type SkillGrantCheck,
  type SkillRunClaim,
  type SkillRunPermit,
} from '@teloa/protocol/node'
import { ExecutorError, invalid } from './protocol.ts'
import { copySkillInput, runSkillProgram, type SkillApplicationCall } from './skill-program.ts'
import { SkillReceiptStore } from './skill-receipts.ts'
import { scopedSkillReceipt } from './scoped-skill-receipts.ts'

export type SkillHostOptions = {
  directory: string
  /** Installed by the trusted operator. Never accepted from the team Node's request. */
  binding: SkillRunClaim['binding']
  platformKey: string
  driver: Parameters<typeof runSkillProgram>[0]
  recheck: (check: SkillGrantCheck, signal: AbortSignal) => Promise<string>
  application?: (
    permit: SkillRunPermit,
    call: SkillApplicationCall,
    signal: AbortSignal,
  ) => Promise<string>
}

export function openTeamSkillHost(options: SkillHostOptions) {
  const binding = bindingSchema.parse(options.binding)
  if (!binding.teamId) throw invalid()
  const platformKey = publicKeyText.parse(options.platformKey)
  const receipts = new SkillReceiptStore(options.directory)
  const publicKey = publicIdentity(receipts.key)
  function open(permit: SkillRunPermit, requestId: string) {
    const job = scopedSkillReceipt(receipts, binding, platformKey, permit, requestId)
    async function check(purpose: SkillGrantCheck['purpose'], signal: AbortSignal) {
      signal.throwIfAborted()
      const challenge = job.challenge(purpose)
      let onAbort: () => void
      const cancelled = new Promise<never>((_, reject) => {
        onAbort = () => reject(signal.reason)
        signal.addEventListener('abort', onAbort, { once: true })
      })
      try {
        const proof = await Promise.race([options.recheck({ ...challenge }, signal), cancelled])
        signal.throwIfAborted()
        job.accept(challenge, proof)
      } finally {
        signal.removeEventListener('abort', onAbort!)
      }
    }
    return { ...job, check }
  }
  return {
    publicKey,
    close: () => receipts.close(),
    async inspect(permit: SkillRunPermit, requestId: string, signal: AbortSignal) {
      const job = open(permit, requestId)
      // A new read authorization can resolve an old receipt even after execution permission expired.
      await job.check('receipt', signal)
      return job.receipt()
    },
    async run(
      permit: SkillRunPermit,
      requestId: string,
      archive: Uint8Array,
      parameters: unknown,
      signal: AbortSignal,
    ) {
      const job = open(permit, requestId)
      const { claim } = job
      if (archive.byteLength !== claim.artifact.bytes) throw invalid()
      const bytes = Buffer.from(archive)
      const input = copySkillInput(parameters)
      if (
        sha256(bytes) !== claim.artifact.digest ||
        sha256(canonicalJson(input)) !== claim.inputDigest
      )
        throw invalid()
      const current = (signal: AbortSignal) => job.check('continue', signal)
      await current(signal)
      // SQLite commits this reservation before any container is created, including across processes.
      if (receipts.claim(claim.invocationId, job.digest)) {
        const result = await runSkillProgram(
          options.driver,
          {
            invocationId: claim.invocationId,
            digest: claim.artifact.digest,
            scriptId: claim.script,
            archive: bytes,
            input,
          },
          {
            assertCurrent: current,
            application: async (call, signal) => {
              if (!options.application) throw new ExecutorError('executor/undeclared-application')
              return options.application(job.parsed, call, signal)
            },
          },
          signal,
        )
        await current(signal)
        receipts.confirm(claim.invocationId, job.digest, result)
      }
      await job.check('receipt', signal)
      return job.receipt()
    },
  }
}
