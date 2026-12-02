import { z } from 'zod'
import { engineSessionId } from './continuation.ts'
import {
  privateToolDetailName,
  shellDetailSource,
  shellDetailResponse,
} from '../workbench/shell-detail.ts'

export const shellDetailProtocolVersion = 13
export const privateFileDetailProtocolVersion = 20
const digest = z.string().regex(/^[a-f0-9]{64}$/u)
// Local to the paired Node. Native session identifiers never enter the browser request.
export const nativeShellSource = z
  .strictObject({
    sessionId: engineSessionId,
    name: privateToolDetailName,
    callSeq: z.int().nonnegative(),
    resultSeq: z.int().positive(),
    inputDigest: digest,
    outputDigest: digest,
  })
  .refine((s) => s.resultSeq > s.callSeq)
export type NativeShellSource = z.infer<typeof nativeShellSource>
export const shellDetailQuery = z.strictObject({
  type: z.literal('shellDetailQuery'),
  id: z.uuid(),
  source: shellDetailSource,
})
export const shellDetailReply = z.strictObject({
  type: z.literal('shellDetailReply'),
  id: z.uuid(),
  result: z.union([
    shellDetailResponse,
    z.strictObject({ error: z.enum(['shell_detail_busy', 'shell_detail_unavailable']) }),
  ]),
})
