import type { ConversationCopyReceipt } from '@teloa/protocol'
import { teamRequest, TeamRequestError } from '../teams-client.ts'
import { useWorkbenchWrite } from '../use-workbench-write.ts'

export function useConversationCopy(scope: string) {
  const write = useWorkbenchWrite(scope, 'conversation-copy')
  async function copy(id: string, throughMessageId?: string) {
    const endpoint = '/api/work/conversations/' + encodeURIComponent(id) + '/copies'
    const anchor = throughMessageId ? { throughMessageId } : {}
    return write.withRequest(
      throughMessageId ? endpoint + '#' + throughMessageId : endpoint,
      { id, ...anchor },
      async (requestId, retrying) => {
        function check(receipt: ConversationCopyReceipt) {
          if (
            receipt.requestId !== requestId ||
            receipt.sourceConversationId !== id ||
            !receipt.conversationId ||
            receipt.conversationId === id
          )
            throw Error('conversation_copy_receipt_mismatch')
          return receipt
        }
        if (retrying) {
          try {
            return check(await teamRequest<ConversationCopyReceipt>(endpoint + '/' + requestId))
          } catch (error) {
            if (!(error instanceof TeamRequestError) || error.status !== 404) throw error
          }
        }
        return check(
          await teamRequest<ConversationCopyReceipt>(endpoint, 'POST', { requestId, ...anchor }),
        )
      },
    )
  }
  return { copy, busy: write.busy, error: write.error }
}
