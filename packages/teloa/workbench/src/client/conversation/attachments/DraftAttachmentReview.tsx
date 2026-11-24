import { useId, useRef, useState } from 'react'
import { useI18n } from '../../i18n/provider.tsx'
import type { useWorkbenchChat } from '../chat-client.ts'
import { ComposerPopover } from '../ComposerPopover.tsx'
import css from './DraftAttachmentReview.module.css'

type Chat = ReturnType<typeof useWorkbenchChat>
export function DraftAttachmentReview({ chat }: { chat: Chat }) {
  const review = chat.fileReview
  return review ? <ReceiptReview key={review.requestId} chat={chat} review={review} /> : null
}
function ReceiptReview({ chat, review }: { chat: Chat; review: NonNullable<Chat['fileReview']> }) {
  const { t } = useI18n(),
    anchor = useRef<HTMLButtonElement>(null),
    id = useId()
  const [open, setOpen] = useState(true)
  return (
    <div className={css.root}>
      <button
        type="button"
        ref={anchor}
        aria-haspopup="dialog"
        aria-controls={open ? id : undefined}
        aria-expanded={open}
        onClick={() => setOpen(!open)}
      >
        {t('messageFiles.review')}
      </button>
      {open && (
        <ComposerPopover
          anchor={anchor}
          id={id}
          label={t('messageFiles.review')}
          close={() => setOpen(false)}
        >
          <section className={css.content} data-attachment-review>
            <p role="status">
              {t(review.state === 'missing' ? 'messageFiles.missing' : 'messageFiles.changed')}
            </p>
            <ul>
              {review.files.map((file) => (
                <li key={file.id}>
                  <span className={css.name}>{file.name}</span>
                </li>
              ))}
            </ul>
            <div className={css.actions}>
              <button
                type="button"
                disabled={review.state === 'checking'}
                onClick={() => void chat.checkFileReceipt()}
              >
                {t('messageFiles.check')}
              </button>
              {review.state === 'missing' && (
                <button type="button" onClick={chat.keepCurrentDraft}>
                  {t('messageFiles.keep')}
                </button>
              )}
            </div>
          </section>
        </ComposerPopover>
      )}
    </div>
  )
}
