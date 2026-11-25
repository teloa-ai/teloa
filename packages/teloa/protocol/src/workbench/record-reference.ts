import { z } from 'zod'

const referenceId = z.uuid().toLowerCase()
/** Each reference cites one observed edition without copying its fields. */
export const conversationRecordReference = z.strictObject({
  teamId: referenceId,
  typeId: referenceId,
  recordId: referenceId,
  versionId: referenceId,
  factId: referenceId,
})
export type ConversationRecordReference = z.infer<typeof conversationRecordReference>
export type ConversationRecordCard = {
  reference: ConversationRecordReference
  title: string
  version: number
}

export const prepareRecordConversation = z.strictObject({
  requestId: z.uuid(),
  reference: conversationRecordReference,
  mode: z.enum(['recent', 'new']),
})
const uuid = '[a-f0-9]{8}-[a-f0-9]{4}-[a-f0-9]{4}-[a-f0-9]{4}-[a-f0-9]{12}'
const pattern = new RegExp(
  '\\[teloa-record:' +
    Array(5)
      .fill('(' + uuid + ')')
      .join(':') +
    '\\]',
  'gi',
)

export function recordReferenceText(ref: ConversationRecordReference) {
  const { teamId, typeId, recordId, versionId, factId } = conversationRecordReference.parse(ref)
  return '[teloa-record:' + [teamId, typeId, recordId, versionId, factId].join(':') + ']'
}

export function recordReferenceParts(text: string) {
  const parts: { text: string; reference?: ConversationRecordReference }[] = []
  let previous = 0
  for (const match of text.matchAll(pattern)) {
    const [token, teamId, typeId, recordId, versionId, factId] = match
    const candidate = conversationRecordReference.safeParse({
      teamId,
      typeId,
      recordId,
      versionId,
      factId,
    })
    if (!candidate.success) continue
    if (previous < match.index!) parts.push({ text: text.slice(previous, match.index) })
    parts.push({ text: token, reference: candidate.data })
    previous = match.index! + token.length
  }
  if (previous < text.length) parts.push({ text: text.slice(previous) })
  return parts
}
