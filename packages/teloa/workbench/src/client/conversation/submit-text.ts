import { teamRequest, TeamRequestError } from '../teams-client.ts'
import {
  storedMessageReceipt,
  submittedMessageReceipt,
  type AssistantMode,
  type ApplicationConnectionChoice,
} from '@teloa/protocol'

export interface AssistantText {
  requestId: string
  text: string
  attachments?: string[]
  contextRevision?: number
  expectedAssistantMode?: AssistantMode
  taskDraftIds?: string[]
  reviewFiles?: true
  applicationConnections?: ApplicationConnectionChoice[]
}
// Reusing this payload would keep an obsolete context or selection even after the user reviews it.
const stalePayload = new Set([
  'invalid_assistant_message',
  'too_many_record_references',
  'too_many_conversation_references',
  'private_reference_unavailable',
  'private_reference_required',
  'composer_command_attachments',
  'record_conversation_team_changed',
  'record_version_missing',
  'context_revision_changed',
  'assistant_mode_changed',
  'task_draft_source_changed',
  'node_turn_review_capability_required',
  'turn_review_context_unavailable',
  'application_connection_not_authorized',
  'employee_application_connection_required',
])
// All these errors precede admission. An unavailable environment can accept the same request later.
const admissionErrors = new Set([
  ...stalePayload,
  'employee_unavailable',
  'node_composer_commands_required',
  'node_creator_capability_required',
  'node_attachment_capability_required',
  'node_employee_dialogue_capability_required',
  'node_workspace_capability_required',
  'node_model_capability_required',
  'environment_profile_pending',
  'environment_unavailable',
  'execution_model_unavailable',
])
export class PromptRejection extends TeamRequestError {
  get requiresNewRequest() {
    return stalePayload.has(this.message)
  }
}

export async function checkSubmittedMessage(
  conversation: string,
  original: {
    requestId: string
    text: string
    fileRequestIds?: string[]
    taskDraftIds?: string[]
    reviewFiles?: true
    applicationConnections?: ApplicationConnectionChoice[]
  },
): Promise<'accepted' | 'missing'> {
  let body: unknown
  try {
    body = await teamRequest(
      '/conversations/' + conversation + '/message-requests/' + original.requestId,
    )
  } catch (error) {
    if (
      error instanceof TeamRequestError &&
      error.status === 404 &&
      error.message === 'message_receipt_not_found'
    )
      return 'missing'
    throw error
  }
  const receipt = storedMessageReceipt.safeParse(body)
  if (
    !receipt.success ||
    receipt.data.conversationId !== conversation ||
    receipt.data.requestId !== original.requestId ||
    receipt.data.text !== original.text ||
    Boolean(receipt.data.reviewFiles) !== Boolean(original.reviewFiles) ||
    JSON.stringify(receipt.data.applicationConnections ?? []) !==
      JSON.stringify(original.applicationConnections ?? []) ||
    JSON.stringify(receipt.data.fileRequestIds) !== JSON.stringify(original.fileRequestIds ?? []) ||
    JSON.stringify(receipt.data.taskDraftIds ?? []) !== JSON.stringify(original.taskDraftIds ?? [])
  )
    throw new Error('message_receipt_unconfirmed')
  return 'accepted'
}

export async function submitAssistantText(conversationId: string, input: AssistantText) {
  try {
    const body = await teamRequest(
      '/conversations/' + encodeURIComponent(conversationId) + '/messages',
      'POST',
      input,
    )
    const receipt = submittedMessageReceipt.parse(body)
    if (receipt.conversationId !== conversationId || receipt.requestId !== input.requestId)
      throw new Error('message_receipt_unconfirmed')
    return receipt
  } catch (error) {
    if (
      error instanceof TeamRequestError &&
      ((error.status >= 400 && error.status < 500 && admissionErrors.has(error.message)) ||
        (error.status === 503 && error.message === 'node_offline'))
    )
      throw new PromptRejection(error.status, error.message)
    if (
      !(error instanceof TeamRequestError) ||
      error.status >= 500 ||
      error.message === 'request_conflict'
    )
      throw new Error('message_receipt_unconfirmed', { cause: error })
    throw error
  }
}
