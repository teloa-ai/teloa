import { useEffect, useState } from 'react'
import { useI18n } from '../i18n/provider.tsx'
import type { useWorkbenchChat } from './chat-client.ts'
import dock from './inspection/ComposerDock.module.css'

export function HomeSubmissionNotice({ chat }: { chat: ReturnType<typeof useWorkbenchChat> }) {
  const { t } = useI18n()
  const [online, setOnline] = useState(() => navigator.onLine)
  useEffect(() => {
    const update = () => setOnline(navigator.onLine)
    window.addEventListener('online', update)
    window.addEventListener('offline', update)
    update()
    return () => {
      window.removeEventListener('online', update)
      window.removeEventListener('offline', update)
    }
  }, [])
  const state = chat.textReceipt
  if (!chat.id || (online && !state)) return null
  const message = state === 'missing' ? 'messageFiles.missing' : 'place.messageUnconfirmed'
  return (
    <div className={dock.strip + ' ' + dock.warn} role="alert" data-submission-review>
      <p>
        {t(online ? message : 'place.offlineDraft')}{' '}
        <button
          type="button"
          disabled={state === 'checking'}
          onClick={() => void chat.checkSubmissionReceipt()}
        >
          {t(online ? 'messageFiles.check' : 'common.retry')}
        </button>
        {online && state === 'missing' && (
          <button type="button" onClick={chat.keepCurrentDraft}>
            {t('messageFiles.keep')}
          </button>
        )}
      </p>
      {!online && state && <p>{t(message)}</p>}
    </div>
  )
}
