import type { Session, SidebandOutcome } from 'solaris-agent'
import { WorkError } from '@teloa/contract'

export const COMPOSER_SUGGESTIONS_SCHEMA: Record<string, unknown> = {
  type: 'object',
  additionalProperties: false,
  properties: {
    suggestions: {
      type: 'array',
      items: { type: 'string' },
    },
  },
  required: ['suggestions'],
}

export const PROJECT_MEMORY_EXTRACTION_SCHEMA: Record<string, unknown> = {
  type: 'object',
  additionalProperties: false,
  properties: {
    memories: {
      type: 'array',
      items: {
        type: 'object',
        additionalProperties: false,
        properties: {
          topic: { type: 'string' },
          fact: { type: 'string' },
          confidence: { type: 'string', enum: ['high', 'medium'] },
        },
        required: ['topic', 'fact', 'confidence'],
      },
    },
  },
  required: ['memories'],
}

export type ExtractedProjectMemory = Readonly<{
  topic: string
  fact: string
  confidence: 'high' | 'medium'
}>

/**
 * Composer "下一条建议" powered by Solaris `conv.probe()`.
 * Shares the exact conversation Prefix KV Cache without mutating durable message history.
 */
export async function suggestNextUserInput(
  session: Session,
  options: { conversationId?: string; maxSuggestions?: number; model?: string } = {},
): Promise<string[]> {
  const convId = options.conversationId ?? 'main'
  const conv = session.getConversation(convId)
  if (!conv) throw new WorkError('teloa/not-found', `Conversation ${convId} not found`)
  const max = Math.min(5, Math.max(1, options.maxSuggestions ?? 3))
  const res = await conv.probe<{ suggestions: string[] }>({
    prompt: `Based on the conversation so far, suggest up to ${max} concise, actionable next user messages in the same language as the user. Return JSON { "suggestions": [...] }.`,
    outputSchema: COMPOSER_SUGGESTIONS_SCHEMA,
    toolsMode: 'inherit',
    maxOutputTokens: 256,
    ...(options.model !== undefined ? { model: options.model } : {}),
  })
  return (res.output?.suggestions ?? []).map(s => s.trim()).filter(Boolean).slice(0, max)
}

/**
 * Project Memory extraction powered by Solaris `conv.probe()`.
 * Extracts high-signal durable project facts/decisions without altering conversation messages.
 */
export async function extractProjectMemories(
  session: Session,
  options: { conversationId?: string; projectName?: string; model?: string } = {},
): Promise<ExtractedProjectMemory[]> {
  const convId = options.conversationId ?? 'main'
  const conv = session.getConversation(convId)
  if (!conv) throw new WorkError('teloa/not-found', `Conversation ${convId} not found`)
  const res = await conv.probe<{ memories: ExtractedProjectMemory[] }>({
    prompt: [
      `Extract durable decisions, constraints, or verified facts worth saving into project memory${options.projectName ? ` for project "${options.projectName}"` : ''}.`,
      'Omit ephemeral small talk or unverified speculation. Return JSON { "memories": [{ "topic", "fact", "confidence" }] }.',
    ].join('\n'),
    outputSchema: PROJECT_MEMORY_EXTRACTION_SCHEMA,
    toolsMode: 'inherit',
    maxOutputTokens: 512,
    ...(options.model !== undefined ? { model: options.model } : {}),
  })
  return (res.output?.memories ?? []).filter(m => m.topic.trim().length > 0 && m.fact.trim().length > 0)
}

/**
 * Automatic conversation title generation powered by Solaris `conv.sideband()`.
 * Uses `toolsMode: 'inherit'` (sending `toolChoice: 'none'` on the wire to preserve Prefix KV Cache)
 * and atomically writes `meta.teloa.title` via `SidebandCommit.setConversationMeta` without
 * polluting message history.
 */
export async function generateConversationTitle(
  session: Session,
  options: { conversationId?: string; model?: string } = {},
): Promise<{ title: string; outcome: SidebandOutcome<string> }> {
  const convId = options.conversationId ?? 'main'
  const conv = session.getConversation(convId)
  if (!conv) throw new WorkError('teloa/not-found', `Conversation ${convId} not found`)

  let finalTitle = ''
  const outcome = await conv.sideband<string>({
    kind: 'teloa_session_title',
    directivePrompt:
      'Generate a concise, descriptive title (max 24 characters, no quotes or trailing punctuation) summarizing this conversation in the user’s primary language. Output only the title.',
    toolsMode: 'inherit',
    maxOutputTokens: 64,
    ...(options.model !== undefined ? { model: options.model } : {}),
    onComplete: (rawTitle, commit) => {
      const cleaned = rawTitle
        .trim()
        .replace(/^["'「『《]+|["'」』》.。!！?？]+$/g, '')
        .slice(0, 60)
      finalTitle = cleaned || '新对话'
      commit.setConversationMeta('teloa', {
        title: finalTitle,
        titledAt: new Date().toISOString(),
      })
    },
  })

  return { title: finalTitle || outcome.rawText.trim(), outcome }
}
