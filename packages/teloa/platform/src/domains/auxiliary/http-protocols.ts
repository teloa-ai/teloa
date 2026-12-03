import { z } from 'zod'
import { turnUsage } from '@teloa/protocol'
import type { ModelAnswer } from './provider.ts'
const textBlock = z.object({ type: z.string(), text: z.string().optional() })
const response = z.object({
  model: z.string().max(240).optional(),
  status: z.string().optional(),
  stop_reason: z.string().nullish(),
  content: z.array(textBlock).optional(),
  output: z
    .array(z.object({ type: z.string(), content: z.array(textBlock).optional() }))
    .optional(),
  usage: z
    .object({
      input_tokens: z.number(),
      output_tokens: z.number(),
      cache_read_input_tokens: z.number().optional(),
      cache_creation_input_tokens: z.number().optional(),
      input_tokens_details: z.object({ cached_tokens: z.number().optional() }).nullish(),
    })
    .nullish(),
})
export function textAnswer(api: string, raw: unknown): ModelAnswer {
  const value = response.parse(raw)
  const tokens = value.usage
  const anthropic = api === 'anthropic-messages'
  const read = tokens?.cache_read_input_tokens ?? tokens?.input_tokens_details?.cached_tokens
  const write = tokens?.cache_creation_input_tokens
  const usage =
    tokens &&
    turnUsage.safeParse({
      input: tokens.input_tokens + (anthropic ? (read ?? 0) + (write ?? 0) : 0),
      output: tokens.output_tokens,
      ...(read !== undefined && { cacheRead: read }),
      ...(write !== undefined && { cacheWrite: write }),
    })
  const meta = {
    actualModel: value.model ?? null,
    billed: null,
    usage: usage && usage.success ? usage.data : null,
  }
  const blocks = anthropic
    ? value.content
    : value.output
        ?.filter((entry) => entry.type === 'message')
        .flatMap((entry) => entry.content ?? [])
  const text = blocks
    ?.filter((block) => block.type === (anthropic ? 'text' : 'output_text'))
    .map((b) => b.text ?? '')
    .join('')
    .trim()
  const complete = anthropic
    ? value.stop_reason === 'end_turn' || value.stop_reason === 'stop_sequence'
    : value.status === 'completed'
  return complete && text && text.length <= 65536
    ? { ...meta, outcome: 'ok', text }
    : { ...meta, outcome: 'failed', reason: 'model_response_incomplete' }
}
