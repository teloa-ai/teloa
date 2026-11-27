import {
  canonicalJson,
  connectionNonce,
  publicIdentity,
  sha256,
  signSkillReceipt,
  teamProgramPermit,
  verifyTeamProgramPermit,
  verifySkillRecheck,
  type Binding,
  type SkillGrantCheck,
  type SkillReceiptBody,
  type TeamProgramPermit,
} from '@teloa/protocol/node'
import { invalid } from './protocol.ts'
import type { SkillReceiptStore } from './skill-receipts.ts'

/** Both host entry points bind the same permit to the operator's installation and the host's key. */
export function scopedSkillReceipt(
  store: SkillReceiptStore,
  binding: Binding,
  platformKey: string,
  permit: TeamProgramPermit,
  requestId: string,
) {
  const parsed = teamProgramPermit.parse(permit)
  const claim = parsed.claim
  if (
    !/^[a-f\d]{8}(?:-[a-f\d]{4}){3}-[a-f\d]{12}$/u.test(requestId) ||
    claim.executorKey !== publicIdentity(store.key) ||
    canonicalJson(claim.binding) !== canonicalJson(binding)
  )
    throw invalid()
  const digest = verifyTeamProgramPermit(platformKey, parsed)
  function live() {
    const now = Date.now()
    if (now < claim.issuedAt || now >= claim.expiresAt) throw invalid()
  }
  function challenge(purpose: SkillGrantCheck['purpose']): SkillGrantCheck {
    if (purpose === 'continue') live()
    return {
      invocationId: claim.invocationId,
      permitDigest: digest,
      purpose,
      nonce: connectionNonce(),
    }
  }
  function accept(check: SkillGrantCheck, proof: string) {
    if (!verifySkillRecheck(platformKey, check, proof)) throw invalid()
    if (check.purpose === 'continue') live()
  }
  function receipt() {
    const stored = store.read(claim.invocationId, digest)
    const body: SkillReceiptBody =
      stored.state === 'confirmed'
        ? { state: 'confirmed', resultDigest: sha256(stored.result) }
        : { state: stored.state }
    return {
      body,
      proof: signSkillReceipt(store.key, digest, requestId, body),
      ...(stored.state === 'confirmed' ? { result: stored.result } : {}),
    }
  }
  return { parsed, claim, digest, challenge, accept, receipt }
}
