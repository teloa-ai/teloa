import {
  bindingSchema,
  canonicalJson,
  publicIdentity,
  publicKeyText,
  sha256,
  skillRunPermit,
  type SkillGrantCheck,
  type SkillRunClaim,
  type SkillRunPermit,
  type TeamProgramPermit,
} from '@teloa/protocol/node'
import { invalid } from './protocol.ts'
import type { LocalMcpSessions } from './local-mcp-sessions.ts'
import {
  copySkillInput,
  prepareSkillProgram,
  runPreparedSkillProgram,
  type SkillApplicationCall,
  type SkillExecutionPorts,
} from './skill-program.ts'
import { SkillReceiptStore } from './skill-receipts.ts'
import { scopedSkillReceipt } from './scoped-skill-receipts.ts'
import { runCliWithReceipt } from './application-cli-receipt.ts'
import type { ApplicationArchiveReader } from './application-packages.ts'
import { preparedApplicationArchives } from './application-archives.ts'

export type SkillHostOptions = {
  directory: string
  /** Installed by the trusted operator. Never accepted from the team Node's request. */
  binding: SkillRunClaim['binding']
  platformKey: string
  driver: Parameters<typeof runPreparedSkillProgram>[0]
  recheck: (check: SkillGrantCheck, signal: AbortSignal) => Promise<string>
  archive?: ApplicationArchiveReader
  mcpSessions?: LocalMcpSessions
  credentialValue?: (permitDigest: string, signal: AbortSignal) => Promise<string>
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
  const archiveReader = options.archive ?? preparedApplicationArchives(options.directory)
  const publicKey = publicIdentity(receipts.key)
  function open(permit: TeamProgramPermit, requestId: string) {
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
    async authorizeUpload(permit: TeamProgramPermit, parameters: unknown, signal: AbortSignal) {
      const job = open(permit, permit.claim.receiptId)
      if (sha256(canonicalJson(copySkillInput(parameters))) !== job.claim.inputDigest)
        throw invalid()
      await job.check('continue', signal)
    },
    async inspect(permit: TeamProgramPermit, requestId: string, signal: AbortSignal) {
      const job = open(permit, requestId)
      // A new read authorization can resolve an old receipt even after execution permission expired.
      await job.check('receipt', signal)
      return job.receipt()
    },
    async run(
      permit: TeamProgramPermit,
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
      const absent = receipts.read(claim.invocationId, job.digest).state === 'absent'
      if (absent && 'kind' in claim && claim.kind === 'application-mcp-read') {
        if (!options.mcpSessions) throw invalid()
        await options.mcpSessions.run(claim, job.digest, bytes, input, receipts, current, signal)
      } else if (absent && 'kind' in claim && claim.kind === 'application-cli') {
        await runCliWithReceipt(
          options.driver,
          claim,
          job.digest,
          bytes,
          input,
          receipts,
          {
            assertCurrent: current,
            archive: archiveReader,
            ...(claim.credentialVariable && options.credentialValue
              ? {
                  credentialValue: (signal: AbortSignal) =>
                    options.credentialValue!(job.digest, signal),
                }
              : {}),
          },
          signal,
        )
      } else if (absent && 'script' in claim) {
        const signed = skillRunPermit.parse(job.parsed)
        const application = options.application
        const ports: SkillExecutionPorts = {
          assertCurrent: current,
          ...(application
            ? { application: (call, signal) => application(signed, call, signal) }
            : {}),
        }
        const prepared = await prepareSkillProgram(
          {
            invocationId: claim.invocationId,
            digest: claim.artifact.digest,
            scriptId: claim.script,
            archive: bytes,
            input,
          },
          ports,
          signal,
        )
        // Competing processes can prepare the same file. Only the durable reservation can start it.
        if (receipts.claim(claim.invocationId, job.digest)) {
          const result = await runPreparedSkillProgram(options.driver, prepared, ports, signal)
          await current(signal)
          receipts.confirm(claim.invocationId, job.digest, result)
        }
      }
      await job.check('receipt', signal)
      return job.receipt()
    },
  }
}
