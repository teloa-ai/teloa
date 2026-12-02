import { z } from 'zod'
import {
  turnReviewPage,
  turnReviewResult,
  turnReviewSource,
} from '../workbench/turn-file-review.ts'

export const turnReviewProtocolVersion = 21
export const turnReviewCapability = 'private-turn-review-v1'
export const turnReviewQuery = z.strictObject({
  type: z.literal('turnReviewQuery'),
  id: z.uuid(),
  source: turnReviewSource,
  page: turnReviewPage,
})
export const turnReviewReply = z.strictObject({
  type: z.literal('turnReviewReply'),
  id: z.uuid(),
  result: z.union([
    z.strictObject({ error: z.enum(['turn_review_unavailable', 'turn_review_busy']) }),
    z.strictObject({ source: turnReviewSource, page: turnReviewPage, review: turnReviewResult }),
  ]),
})
