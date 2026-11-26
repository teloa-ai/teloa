import { useMemo, useReducer, useState } from 'react'
import { FileText } from 'lucide-react'
import type { ReplyFile, ReplyFilePage, VisibleMessage } from '@teloa/protocol'
import { useI18n } from '../i18n/provider.tsx'
import { useConversationPages } from '../conversation/use-conversation-pages.ts'
import { ArtifactPanel } from './ArtifactPanel.tsx'
import { ConversationFileDetail } from './ConversationFiles.tsx'
import css from './ProducedFileCards.module.css'

function advances(next: string, prior: string | null) {
  return /^[0-9a-f]{8}(?:-[0-9a-f]{4}){3}-[0-9a-f]{12}$/.test(next) && (!prior || next > prior)
}

export function useReplyFiles(
  conversation: string | undefined,
  messages: VisibleMessage[],
  session: string,
  revision: number,
) {
  const [from, through] = useMemo(() => {
    const replies = messages.filter((m) => m.role === 'assistant' && m.executionId)
    return [replies[0]?.cursor, replies.at(-1)?.cursor]
  }, [messages])
  const path =
    conversation && from && through
      ? '/conversations/' + conversation + '/reply-files?' + new URLSearchParams({ from, through })
      : null
  const [attempt, retry] = useReducer((n: number) => n + 1, 0)
  const { pages, failed } = useConversationPages<ReplyFilePage>(
    path,
    session,
    revision + attempt,
    advances,
    conversation ?? null,
  )
  const byMessage = useMemo(() => {
    const byReply = new Map<string, ReplyFile[]>()
    for (const page of pages ?? []) {
      if (page.conversationId !== conversation) return new Map<string, ReplyFile[]>()
      for (const file of page.items) {
        const group = byReply.get(file.messageId) ?? []
        group.push(file)
        byReply.set(file.messageId, group)
      }
    }
    for (const group of byReply.values())
      group.sort((a, b) => a.linkedAt.localeCompare(b.linkedAt) || a.id.localeCompare(b.id))
    return byReply
  }, [pages, conversation])
  return { byMessage, failed, retry }
}

export function ReplyFiles({ message, files }: { message: VisibleMessage; files: ReplyFile[] }) {
  const { t } = useI18n()
  const [open, setOpen] = useState('')
  const entries = files.filter(
    (f) => f.messageId === message.id && f.executionId === message.executionId,
  )
  if (!entries.length) return null
  const selected = entries.find((file) => file.id === open)
  return (
    <>
      <section
        className={css.files}
        aria-label={t('producedFiles.aria')}
        data-reply-files={message.id}
      >
        <strong>{t('producedFiles.count', { count: entries.length })}</strong>
        <div className={css.list}>
          {entries.map((file) => (
            <div className={css.card} key={file.id}>
              <button type="button" aria-haspopup="dialog" onClick={() => setOpen(file.id)}>
                <FileText size={16} aria-hidden />
                <span>{file.title}</span>
              </button>
              <a
                download={file.title}
                href={'/api/files/' + file.id}
                aria-label={t('overview.downloadAria', { name: file.title })}
              >
                {t('artifactFiles.download')}
              </a>
            </div>
          ))}
        </div>
      </section>
      {selected && (
        <ArtifactPanel count={entries.length} close={() => setOpen('')}>
          <ConversationFileDetail key={selected.id} selected={selected} />
        </ArtifactPanel>
      )}
    </>
  )
}
