import { randomUUID, type KeyObject } from 'node:crypto'
import {
  personalNodeIdentity,
  personalNodeOffer,
  type PersonalNodeOffer,
  type PersonalNodeReview,
} from '../workbench/node-enrollment.ts'
import type { EnvironmentProfile } from '../workbench/environments.ts'
import { checkRequestProof, requestProof, sha256 } from './files.ts'
import { canonicalJson } from './operation.ts'
import { publicIdentity } from './proof.ts'

const resource = '/api/nodes/pairing'

/** The signed description can be copied through a browser; the private key stays in the Node journal. */
export function makePersonalNodeOffer(
  key: KeyObject,
  machine: string,
  profile: EnvironmentProfile,
): PersonalNodeOffer {
  const claims = personalNodeIdentity.parse({
    format: 'teloa-node-identity/v1',
    nonce: randomUUID(),
    nodeKey: publicIdentity(key),
    machine,
    profile,
  })
  const digest = sha256(canonicalJson(claims))
  return { ...claims, proof: requestProof(key, claims.nonce, 'ENROLL', resource, digest) }
}

export function reviewPersonalNode(input: unknown): PersonalNodeReview | null {
  const parsed = personalNodeOffer.safeParse(input)
  if (!parsed.success) return null
  const { proof, ...claims } = parsed.data
  const digest = sha256(canonicalJson(claims))
  if (!checkRequestProof(claims.nodeKey, claims.nonce, 'ENROLL', resource, digest, proof))
    return null
  return { digest, nodeKey: claims.nodeKey, machine: claims.machine, profile: claims.profile }
}
