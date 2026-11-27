import { z } from 'zod'

export const continuationProtocolVersion = 10
export const manualContinuationProtocolVersion = 11
const historyDigest = z.string().regex(/^[0-9a-f]{64}$/u)
export const engineSessionId = z.string().regex(/^[a-zA-Z0-9][a-zA-Z0-9_.:-]{0,159}$/u)
export const nativeInputCheckpoint = z.strictObject({
  sessionId: engineSessionId,
  messageSeq: z.int().nonnegative(),
  prefixSha256: historyDigest,
})
export const continuationQuery = z.strictObject({
  type: z.literal('continuationQuery'),
  id: z.uuid(),
  conversationId: z.uuid(),
  executionId: z.uuid(),
})
export const continuationResult = z.strictObject({
  conversationId: z.uuid(),
  executionId: z.uuid(),
  prefixSha256: historyDigest.nullable(),
})
export const continuationResponse = z.strictObject({
  type: z.literal('continuationResponse'),
  id: z.uuid(),
  result: z.union([continuationResult, z.strictObject({ error: z.literal('continuation_busy') })]),
})
export type NativeInputCheckpoint = z.infer<typeof nativeInputCheckpoint>
export const checkedContinuation = z.strictObject({
  anchor: nativeInputCheckpoint,
  prefixSha256: historyDigest,
})
export type CheckedContinuation = z.infer<typeof checkedContinuation>
export const continuationSource = z.strictObject({
  executionId: z.uuid(),
  prefixSha256: historyDigest,
})
export type ContinuationResult = z.infer<typeof continuationResult>
