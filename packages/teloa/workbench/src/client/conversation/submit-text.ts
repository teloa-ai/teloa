import { teamRequest } from '../teams-client.ts'

export interface AssistantText {
  requestId: string
  text: string
  attachments?: string[]
  contextRevision?: number
}
export function submitAssistantText(conversationId: string, input: AssistantText) {
  return teamRequest(
    '/conversations/' + encodeURIComponent(conversationId) + '/messages',
    'POST',
    input,
  )
}
