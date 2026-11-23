import { useState } from 'react'
import type { GroupReplyDraft } from '@teloa/protocol'
import { useI18n } from '../../i18n/provider.tsx'
import composer from './ReplyComposer.module.css'
import css from './ReplyWorkspace.module.css'

export function ReplyReview({
  draft,
  disabled,
  onReturn,
  onSend,
}: {
  draft: GroupReplyDraft
  disabled: boolean
  onReturn: (reason: string) => void
  onSend: () => void
}) {
  const { t } = useI18n()
  const [returning, setReturning] = useState(false)
  const [reason, setReason] = useState('')
  const [confirmed, confirm] = useState(false)
  return (
    <section className={css.detail}>
      <h4>
        {t('reply.saved')} · v{draft.revision}
      </h4>
      {draft.body && (
        <>
          <blockquote>{draft.body}</blockquote>
          <button
            type="button"
            disabled={disabled}
            onClick={() => {
              setReturning(!returning)
              confirm(false)
            }}
          >
            {t('reply.return')}
          </button>
          {returning && (
            <div className={css.returning}>
              <label>
                {t('reply.reason')}
                <textarea
                  value={reason}
                  maxLength={2000}
                  onChange={(e) => setReason(e.target.value)}
                />
              </label>
              <button
                type="button"
                disabled={disabled || !reason.trim()}
                onClick={() => onReturn(reason.trim())}
              >
                {t('reply.returnConfirm')}
              </button>
            </div>
          )}
          {draft.state === 'draft' && !returning && (
            <div className={css.adopt}>
              <label>
                <input
                  type="checkbox"
                  checked={confirmed}
                  disabled={disabled}
                  onChange={(e) => confirm(e.target.checked)}
                />
                {t('reply.confirm', { name: draft.groupName })}
              </label>
              <button
                type="button"
                className={composer.primary}
                disabled={disabled || !confirmed}
                onClick={onSend}
              >
                {t('reply.send')}
              </button>
            </div>
          )}
        </>
      )}
    </section>
  )
}
