import { lazy, Suspense, useEffect, useRef } from 'react'
import type { DeploymentSession } from '@teloa/protocol'
import { groupLink } from '../groups/route.ts'
import { MessageSquare, Plus, UsersRound } from 'lucide-react'
import { useI18n } from '../i18n/provider.tsx'
import { ConversationPane } from './ConversationPane.tsx'
import { useWorkbenchChat } from './chat-client.ts'
import css from '../WorkbenchFrame.module.css'
import { conversationHeaderCopy } from '../conversation-header-copy.ts'
import { ConversationUsage } from '../models/ConversationUsage.tsx'
import { WorkHome } from '../work/WorkHome.tsx'
import { SideConversations } from '../side-chats/SideConversations.tsx'
import { SideLauncher } from '../side-chats/selection.tsx'
import { useTerminalLauncher } from '../terminals/use-terminal-launcher.ts'
import { useKeyboard, useKeyboardTarget } from '../shortcuts/use-shortcuts.ts'

const FilePanels = lazy(() => import('../files/FilePanels.tsx'))
export default function SignedInConversation({
  filesOpen,
  openFiles,
  closeFiles,
  newConversation,
  owner,
  home,
  onEngaged,
  onSessionLost,
  initialDraft,
  attentionCount,
}: {
  filesOpen: boolean
  openFiles: () => void
  closeFiles: () => void
  newConversation: () => void
  owner: Extract<DeploymentSession, { status: 'signed-in' }>
  home: boolean
  onEngaged: () => void
  onSessionLost: () => void
  initialDraft: string
  attentionCount: number | undefined
}) {
  const { locale, t } = useI18n()
  const chat = useWorkbenchChat(owner, onSessionLost, home)
  const launcher = useTerminalLauncher(owner.sessionId, chat.id, chat.place.data)
  useKeyboardTarget(useKeyboard(), 'terminal.new', () =>
    !home && launcher.available && !launcher.busy
      ? () => {
          openFiles()
          void launcher.launch()
        }
      : undefined,
  )
  const seed = useRef(initialDraft)
  useEffect(() => {
    if (!chat.id || !seed.current) return
    if (!chat.draft) chat.setDraft(seed.current)
    seed.current = ''
  }, [chat.id])
  function openConversation(id: string) {
    chat.select(id)
    onEngaged()
  }
  return (
    <SideConversations
      key={owner.sessionId + ':' + (chat.id ?? '')}
      session={owner.sessionId}
      parent={chat.id}
      access={
        chat.place.data?.environments
          .filter((e) => e.available)
          .map((e) => e.id)
          .join(',') ?? ''
      }
    >
      <div className={css.columns} data-authenticated-conversation>
        {!home && (
          <aside className={css.directory} aria-label={t('frame.directoryAria')}>
            <button type="button" className={css.navItem} onClick={newConversation}>
              <Plus size={16} />
              {t('navigation.newConversation')}
            </button>
            <button
              type="button"
              className={css.navItem}
              onClick={() => {
                location.hash = groupLink()
              }}
            >
              <UsersRound size={16} />
              {t('collaboration.directory.group')}
            </button>
            {chat.id && (
              <ConversationUsage
                key={chat.id}
                id={chat.id}
                owner={owner}
                onSessionRefresh={onSessionLost}
              />
            )}
            <SideLauncher />
            {chat.directory.map((item) => (
              <button
                type="button"
                className={css.navItem}
                key={item.id}
                aria-current={chat.id === item.id ? 'page' : undefined}
                onClick={() => openConversation(item.id)}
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
            <ConversationPane
              chat={chat}
              home={home}
              openConversation={openConversation}
              briefing={
                home && (
                  <WorkHome
                    owner={owner}
                    current={chat.id}
                    attentionCount={attentionCount}
                    onSessionRefresh={onSessionLost}
                    openConversation={openConversation}
                  />
                )
              }
            />
          </div>
        </div>
        {filesOpen && chat.id && chat.place.data && (
          <Suspense fallback={null}>
            <FilePanels
              key={chat.id}
              conversation={chat.id}
              place={chat.place.data}
              launcher={launcher}
              close={closeFiles}
            />
          </Suspense>
        )}
      </div>
    </SideConversations>
  )
}
