import { z } from 'zod'

export const turnReviewSource = z.strictObject({
  conversationId: z.uuid(),
  messageId: z.uuid(),
  executionId: z.uuid(),
})
export const turnReviewMaxFiles = 8
export const turnReviewRetentionMs = 30 * 60 * 1000
export const turnReviewPage = z.strictObject({
  index: z
    .int()
    .min(0)
    .max(turnReviewMaxFiles - 1)
    .optional(),
})
const fileName = { path: z.string().min(1).max(1024), display: z.string().min(1).max(1024) }
const hunk = z.strictObject({
  oldStart: z.int().nonnegative(),
  oldLines: z.int().nonnegative(),
  newStart: z.int().nonnegative(),
  newLines: z.int().nonnegative(),
  lines: z.array(z.string()).max(5000),
})
const comparison = z.discriminatedUnion('kind', [
  z.strictObject({
    ...fileName,
    kind: z.literal('text'),
    before: z.boolean(),
    after: z.boolean(),
    hunks: z.array(hunk),
    coarse: z.boolean(),
  }),
  z.strictObject({ ...fileName, kind: z.literal('binary') }),
  z.strictObject({ ...fileName, kind: z.literal('oversized') }),
])
const file = z.strictObject({
  ...fileName,
  added: z.int().nonnegative(),
  deleted: z.int().nonnegative(),
  binary: z.literal(true).optional(),
  oversized: z.literal(true).optional(),
})
export const turnReviewCapture = z.strictObject({ file, comparison })
export const turnReviewResult = z.discriminatedUnion('kind', [
  z.strictObject({
    kind: z.literal('list'),
    files: z.array(file).max(turnReviewMaxFiles),
    total: z.int().nonnegative(),
  }),
  z.strictObject({ kind: z.literal('file'), comparison }),
])
export type TurnReviewSource = z.infer<typeof turnReviewSource>
export type TurnReviewPage = z.infer<typeof turnReviewPage>
export type TurnReviewCapture = z.infer<typeof turnReviewCapture>
export type TurnReviewResult = z.infer<typeof turnReviewResult>
