import type { KeyObject } from 'node:crypto'
import { z } from 'zod'
import { canonicalJson } from '../canonical-json.ts'
import { checkRequestProof, requestProof, sha256 } from './files.ts'
import { teamSkillHostPin } from './skill-permit.ts'
import { teamSkillHostObservation } from '../teams/local-skills.ts'

export const skillHostStatusProtocolVersion = 3
export const skillHostStatusPath = '/teloa/skill-host/status'
const signature = z.string().regex(/^[A-Za-z0-9_-]{86}$/u)
const challenge = z.strictObject({
  id: z.uuid(),
  pin: teamSkillHostPin,
  expiresAt: z.int().positive(),
})
export type SkillHostPin = z.infer<typeof teamSkillHostPin>
export const signedHostQuery = challenge.extend({ proof: signature })
export type SignedHostQuery = z.infer<typeof signedHostQuery>
export type SkillHostStatus = z.infer<typeof teamSkillHostObservation>
export const signedHostStatus = z.strictObject({
  observation: teamSkillHostObservation,
  proof: signature,
})
export type SignedHostStatus = z.infer<typeof signedHostStatus>
export const skillHostQueryFrame = z.strictObject({
  type: z.literal('skillHostQuery'),
  id: z.uuid(),
  query: signedHostQuery,
})
export const skillHostStatusFrame = z.strictObject({
  type: z.literal('skillHostStatus'),
  id: z.uuid(),
  result: z.union([
    signedHostStatus,
    z.strictObject({ error: z.literal('team_skill_host_unavailable') }),
  ]),
})

export function makeHostQuery(
  key: KeyObject,
  id: string,
  pin: SkillHostPin,
  now = Date.now(),
): SignedHostQuery {
  const claim = challenge.parse({ id, pin, expiresAt: now + 10_000 })
  return {
    ...claim,
    proof: requestProof(key, id, 'OBSERVE', skillHostStatusPath, sha256(canonicalJson(claim))),
  }
}
export function matchesHostQuery(expected: SkillHostPin, query: SignedHostQuery, now = Date.now()) {
  const { proof, ...claim } = query
  return (
    claim.expiresAt >= now &&
    claim.expiresAt <= now + 20_000 &&
    canonicalJson(claim.pin) === canonicalJson(expected) &&
    checkRequestProof(
      expected.platformKey,
      claim.id,
      'OBSERVE',
      skillHostStatusPath,
      sha256(canonicalJson(claim)),
      proof,
    )
  )
}
export function signHostStatus(
  key: KeyObject,
  query: SignedHostQuery,
  value: SkillHostStatus,
): SignedHostStatus {
  const observed = teamSkillHostObservation.parse(value)
  return {
    observation: observed,
    proof: requestProof(
      key,
      query.id,
      'STATUS',
      skillHostStatusPath,
      sha256(canonicalJson([query, observed])),
    ),
  }
}
export function verifyHostStatus(query: SignedHostQuery, result: SignedHostStatus) {
  return (
    Date.now() <= query.expiresAt &&
    checkRequestProof(
      query.pin.executorKey,
      query.id,
      'STATUS',
      skillHostStatusPath,
      sha256(canonicalJson([query, result.observation])),
      result.proof,
    )
  )
}
