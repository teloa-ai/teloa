import {
  cliCredentialChallenge,
  cliCredentialPayload,
  cliCredentialValue,
  connectionNonce,
  sealScopedInput,
  verifyCliCredentialChallenge,
  type SkillGrantCheck,
  type TeamProgramPermit,
} from '@teloa/protocol/node'

export class MissingCliCredential extends Error {}

export function localCliCredential(variable: string) {
  const value = cliCredentialValue.safeParse(process.env[variable])
  if (!value.success) throw new MissingCliCredential('runtime_credential_missing')
  return value.data
}

/** The pinned executor can request the one variable named in the platform's live permit. */
export async function answerCliCredential(
  raw: unknown,
  permit: TeamProgramPermit,
  digest: string,
  recheck: (check: SkillGrantCheck, signal: AbortSignal) => Promise<string>,
  signal: AbortSignal,
) {
  const request = cliCredentialChallenge.parse(raw)
  const { claim } = permit
  if (
    !('kind' in claim) ||
    claim.kind !== 'application-cli' ||
    !claim.credentialVariable ||
    request.permitDigest !== digest ||
    !verifyCliCredentialChallenge(claim.executorKey, request)
  )
    throw Error('Invalid CLI credential request')
  await recheck(
    {
      invocationId: claim.invocationId,
      purpose: 'continue',
      permitDigest: digest,
      nonce: connectionNonce(),
    },
    signal,
  )
  signal.throwIfAborted()
  const sealed = await sealScopedInput(request.key, cliCredentialPayload, {
    ticket: request.ticket,
    permitDigest: digest,
    value: localCliCredential(claim.credentialVariable),
  })
  return { ticket: request.ticket, sealed }
}
