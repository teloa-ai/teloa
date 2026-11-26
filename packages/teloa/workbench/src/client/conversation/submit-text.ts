import { teamRequest } from '../teams-client.ts'
import type { AssistantMode } from '@teloa/protocol'

export interface AssistantText {
  requestId: string
  text: string
  attachments?: string[]
  contextRevision?: number
  expectedAssistantMode?: AssistantMode
}
export function submitAssistantText(conversationId: string, input: AssistantText) {
  return teamRequest(
    '/conversations/' + encodeURIComponent(conversationId) + '/messages',
    'POST',
    input,
  )
}
