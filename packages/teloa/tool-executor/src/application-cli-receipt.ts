import { readApplicationInput, skillResultByteLimit, type CliRunClaim } from '@teloa/protocol/node'
import { runApplicationCli, type ApplicationCliPorts } from './application-cli.ts'
import { ExecutorError } from './protocol.ts'
import type { SkillReceiptStore } from './skill-receipts.ts'

/** Only the process that durably reserves the invocation can send arguments into the prepared container. */
export async function runCliWithReceipt(
  driver: Parameters<typeof runApplicationCli>[0],
  claim: CliRunClaim,
  digest: string,
  bytes: Buffer,
  input: Record<string, unknown>,
  receipts: SkillReceiptStore,
  scope: Omit<ApplicationCliPorts, 'beforeStart'>,
  signal: AbortSignal,
) {
  const { resource, lock } = readApplicationInput(bytes, claim.definitionDigest)
  const otherCaller = new Error('Invocation already reserved')
  try {
    const result = await runApplicationCli(
      driver,
      {
        invocationId: claim.invocationId,
        definitionDigest: claim.definitionDigest,
        resource,
        lock,
        parameters: input,
        operation: claim.operation,
        ...(claim.credentialVariable ? { credentialVariable: claim.credentialVariable } : {}),
      },
      {
        ...scope,
        beforeStart: async (signal) => {
          await scope.assertCurrent(signal)
          signal.throwIfAborted()
          if (!receipts.claim(claim.invocationId, digest)) throw otherCaller
        },
      },
      signal,
    )
    const text = JSON.stringify(result)
    if (Buffer.byteLength(text) > skillResultByteLimit)
      throw new ExecutorError('executor/application-result-unconfirmed')
    await scope.assertCurrent(signal)
    receipts.confirm(claim.invocationId, digest, text)
  } catch (error) {
    if (error !== otherCaller) throw error
  }
}
