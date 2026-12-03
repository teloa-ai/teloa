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
const geminiResponse = z.object({
  modelVersion: z.string().optional(),
  candidates: z.array(
    z.object({
      finishReason: z.string().optional(),
      content: z
        .object({
          parts: z.array(
            z.object({ text: z.string().optional(), thought: z.boolean().optional() }),
          ),
        })
        .optional(),
    }),
  ),
  usageMetadata: z
    .object({
      promptTokenCount: z.number(),
      candidatesTokenCount: z.number().optional(),
      thoughtsTokenCount: z.number().optional(),
      cachedContentTokenCount: z.number().optional(),
    })
    .optional(),
})
export function geminiAnswer(raw: unknown): ModelAnswer {
  const result = geminiResponse.parse(raw),
    candidate = result.candidates[0],
    text = candidate?.content?.parts
      .filter((p) => !p.thought)
      .map((p) => p.text ?? '')
      .join('')
      .trim(),
    tokens = result.usageMetadata
  const usage =
    tokens &&
    turnUsage.safeParse({
      input: tokens.promptTokenCount,
      output: (tokens.candidatesTokenCount ?? 0) + (tokens.thoughtsTokenCount ?? 0),
      ...(tokens.cachedContentTokenCount !== undefined && {
        cacheRead: tokens.cachedContentTokenCount,
      }),
    })
  const meta = {
    actualModel: result.modelVersion ?? null,
    billed: null,
    usage: usage?.success ? usage.data : null,
  }
  return candidate?.finishReason === 'STOP' && text && text.length <= 65536
    ? { ...meta, outcome: 'ok', text }
    : { ...meta, outcome: 'failed', reason: 'model_response_incomplete' }
}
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
