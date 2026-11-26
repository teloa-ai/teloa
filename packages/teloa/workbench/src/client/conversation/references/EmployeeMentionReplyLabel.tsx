import type { VisibleMessage } from '@teloa/protocol'
import css from './EmployeeMentionReplyLabel.module.css'

type Reply = Pick<VisibleMessage, 'id' | 'executionId' | 'role'>
type VisibleAuthor = {
  conversationId: string
  executionId: string
  messageId: string
  name: string
}

/** A streaming preview has no confirmed message. Its predecessor's signature cannot carry over. */
export function EmployeeMentionReplyLabel({
  conversationId,
  reply,
  author,
}: {
  conversationId: string
  reply?: Reply
  author?: VisibleAuthor
}) {
  if (
    !author ||
    reply?.role !== 'assistant' ||
    author.conversationId !== conversationId ||
    author.executionId !== reply.executionId ||
    author.messageId !== reply.id ||
    !author.name.trim()
  )
    return null
  return <span className={css.label}>{author.name}</span>
}
