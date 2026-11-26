import { z } from 'zod'
import { environmentProfile, type EnvironmentProfile } from './environments.ts'
import type { Pairing } from '../node/wire.ts'

export const personalNodeOfferLimit = 32 * 1024
export const personalNodeIdentity = z.strictObject({
  format: z.literal('teloa-node-identity/v1'),
  nonce: z.uuid(),
  nodeKey: z.string().regex(/^[A-Za-z0-9_-]{43}$/u),
  machine: z.string().min(1).max(180),
  profile: environmentProfile.omit({ shells: true }),
})
export const personalNodeOffer = personalNodeIdentity.extend({
  proof: z.string().regex(/^[A-Za-z0-9_-]{86}$/u),
})
export type PersonalNodeOffer = z.infer<typeof personalNodeOffer>
export interface PersonalNodeReview {
  digest: string
  nodeKey: string
  machine: string
  profile: EnvironmentProfile
}
export interface PersonalNodeRegistration {
  nodeId: string
  environmentId: string
  teamId: string | null
  teamName?: string | null
  name: string | null
  machine: string | null
  online: boolean
  revokedAt: string | null
  profile: EnvironmentProfile | null
  endpoint: string | null
}
export type PersonalNodePairing = Pairing
