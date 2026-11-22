import { useEffect, useRef } from 'react'
import type { DeploymentSession } from '@teloa/protocol'
import { MessageSquare, Plus } from 'lucide-react'
import { useI18n } from '../i18n/provider.tsx'
import { ConversationPane } from './ConversationPane.tsx'
import { useWorkbenchChat } from './chat-client.ts'
import css from '../WorkbenchFrame.module.css'
import { conversationHeaderCopy } from '../conversation-header-copy.ts'

export default function SignedInConversation({
  owner,
  home,
  onEngaged,
  onSessionLost,
  initialDraft,
}: {
  owner: Extract<DeploymentSession, { status: 'signed-in' }>
  home: boolean
  onEngaged: () => void
  onSessionLost: () => void
  initialDraft: string
}) {
  const { locale, t } = useI18n()
  const chat = useWorkbenchChat(owner, onSessionLost)
  const seed = useRef(initialDraft)
  useEffect(() => {
    if (!chat.id || !seed.current) return
    if (!chat.draft) chat.setDraft(seed.current)
    seed.current = ''
  }, [chat.id])
  const before = useRef<number>()
  useEffect(() => {
    if (home && before.current !== undefined && before.current === 0 && chat.messages.length)
      onEngaged()
    before.current = chat.messages.length
  }, [chat.messages.length, home])
  return (
    <div className={css.columns} data-authenticated-conversation>
      {!home && (
        <aside className={css.directory} aria-label={t('frame.directoryAria')}>
          <button type="button" className={css.navItem} onClick={() => void chat.create()}>
            <Plus size={16} />
            {t('navigation.newConversation')}
          </button>
          {chat.directory.map((item) => (
            <button
              type="button"
              className={css.navItem}
              key={item.id}
              aria-current={chat.id === item.id ? 'page' : undefined}
              onClick={() => chat.select(item.id)}
            >
              <MessageSquare size={16} />
              <span>
                {item.title ??
                  (item.isPrimary
                    ? conversationHeaderCopy(locale, 'main')
                    : t('navigation.newConversation'))}
              </span>
            </button>
          ))}
        </aside>
      )}
      <div className={css.main}>
        <div className={css.nativeConversation}>
          <ConversationPane chat={chat} home={home} />
        </div>
      </div>
    </div>
  )
}
