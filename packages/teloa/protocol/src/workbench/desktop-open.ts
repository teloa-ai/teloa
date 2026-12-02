import { z } from 'zod'
import { environmentPath } from './environments.ts'

export const desktopProofPath = '/desktop/proof'
export const desktopLaunchPath = '/desktop/open'
export const desktopPort = z.int().min(1024).max(65535)
export const desktopOperatingSystem = z.enum(['macos', 'windows', 'linux'])
const origin = z
  .url()
  .max(512)
  .refine((value) => {
    const url = new URL(value)
    return (url.protocol === 'https:' || url.protocol === 'http:') && url.origin === value
  })
const signature = z.string().regex(/^[A-Za-z0-9_-]{86}$/)
const target = z.object({ nodeId: z.uuid(), environmentId: z.uuid(), origin })
export const desktopChallenge = target
  .extend({
    nonce: z.uuid(),
    sessionDigest: z.string().regex(/^[0-9a-f]{64}$/),
    expiry: z.int().positive(),
  })
  .strict()
export const desktopChallengeTicket = z.strictObject({ challenge: desktopChallenge, signature })
export const desktopChallengeOffer = desktopChallengeTicket.extend({
  port: desktopPort,
  operatingSystem: desktopOperatingSystem,
})
export const desktopProof = desktopChallengeTicket.extend({ nodeSignature: signature })
export const desktopPathIntent = z.strictObject({
  path: environmentPath,
  kind: z.enum(['file', 'directory']),
  operation: z.enum(['default', 'reveal']),
})
export const desktopOpenRequest = z.strictObject({ proof: desktopProof, target: desktopPathIntent })
export const desktopLaunch = target
  .extend({ nonce: z.uuid(), expiry: z.int().positive(), target: desktopPathIntent })
  .strict()
export const desktopLaunchTicket = z.strictObject({ command: desktopLaunch, signature })

export type DesktopPathIntent = z.infer<typeof desktopPathIntent>
export type DesktopOperatingSystem = z.infer<typeof desktopOperatingSystem>

export const desktopVerification = z.strictObject({
  port: desktopPort,
  operatingSystem: desktopOperatingSystem,
})
export const desktopLaunchOffer = z.strictObject({ port: desktopPort, ticket: desktopLaunchTicket })
