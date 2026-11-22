import { useLayoutEffect, useRef } from 'react'
import clsx from 'clsx'
import type { VisibleMessage } from '@teloa/protocol'
import { useI18n } from '../i18n/provider.tsx'
import { ConversationWelcome } from '../ConversationWelcome.tsx'
import { Composer } from './Composer.tsx'
import { MarkdownText } from './primitives/markdown/MarkdownText.tsx'
import { markdownLabels } from './markdown-labels.ts'
import type { useWorkbenchChat } from './chat-client.ts'
import shell from '../HomeNativeConversation.module.css'
import css from './ConversationRoot.module.css'
import flow from './ChatView.module.css'
import message from './MessageItem.module.css'
import assistant from './AssistantMarkdown.module.css'
import './design-platform.css'

function Row({
  id,
  role,
  text,
  streaming = false,
}: {
  id: string
  role: VisibleMessage['role']
  text: string
  streaming?: boolean
}) {
  const { locale } = useI18n()
  return (
    <div
      className={flow.flowItem}
      data-message-id={id}
      data-chat-group-part={role === 'user' ? 'trigger' : 'response'}
    >
      {role === 'user' ? (
        <div className={message.userRow}>
          <div className={message.userStack}>
            <div className={message.bubble}>{text}</div>
          </div>
        </div>
      ) : (
        <div className={assistant.root} data-streaming={streaming || undefined}>
          <div className={assistant.body}>
            <MarkdownText
              text={text}
              streaming={streaming}
              labels={markdownLabels[locale.startsWith('zh') ? 'zh' : 'en']}
            />
          </div>
        </div>
      )}
    </div>
  )
}
export function ConversationPane({
  chat,
  home,
}: {
  chat: ReturnType<typeof useWorkbenchChat>
  home: boolean
}) {
  const { locale } = useI18n()
  const hero = !chat.messages.length && !chat.preview.length
  const scroller = useRef<HTMLDivElement>(null)
  const nearEnd = useRef(true)
  useLayoutEffect(() => {
    const el = scroller.current
    if (el && nearEnd.current) el.scrollTop = el.scrollHeight
  }, [chat.messages, chat.preview])
  const status =
    chat.error || (['failed', 'cancelled', 'needs-review'].includes(chat.state) ? chat.state : '')
  const zh = locale.startsWith('zh')
  const problems: Record<string, string> = zh
    ? {
        environment_unavailable: '所选执行环境不可用。',
        node_offline: '执行环境离线。',
        failed: '本次执行失败。',
        cancelled: '本次执行已取消。',
        'needs-review': '执行结果待核对。',
      }
    : {
        environment_unavailable: 'The selected environment is unavailable.',
        node_offline: 'Execution environment offline.',
        failed: 'Execution failed.',
        cancelled: 'Execution cancelled.',
        'needs-review': 'Execution needs review.',
      }
  return (
    <section
      className={hero && home ? shell.home : shell.conversation}
      data-teloa-home={home || undefined}
    >
      <div
        className={hero && home ? shell.homeConversation : shell.body}
        data-teloa-home-input={(hero && home) || undefined}
      >
        <div className={css.root} data-phase={hero ? 'hero' : 'active'}>
          <div
            className={css.body}
            data-conversation-content=""
            data-conversation-session={chat.id}
            data-conversation-region="chat"
            data-content-phase={hero ? 'hero' : 'active'}
          >
            <div
              className={css.scrollBody}
              data-conversation-scroll=""
              ref={scroller}
              onScroll={(e) => {
                const el = e.currentTarget
                nearEnd.current = el.scrollHeight - el.scrollTop - el.clientHeight < 48
              }}
            >
              {!hero && (
                <div className={flow.root}>
                  <div className={flow.column} role="log" aria-live="off">
                    {chat.messages.map((item) => (
                      <Row key={item.id} id={item.id} role={item.role} text={item.body} />
                    ))}
                    {chat.preview
                      .filter((item) => !chat.messages.some((m) => m.id === item.id))
                      .map((item) => (
                        <Row
                          key={item.id}
                          id={item.id}
                          role="assistant"
                          text={item.text}
                          streaming
                        />
                      ))}
                  </div>
                </div>
              )}
              <div
                className={css.composerSeat}
                data-composer-seat=""
                data-conversation-region="composer"
              >
                <div className={clsx(css.composerStack, hero && css.composerHero)}>
                  {hero && <ConversationWelcome />}
                  {status && (
                    <div role="status" className={shell.notice}>
                      {problems[status] ??
                        (zh
                          ? '请求未完成，可以重试。'
                          : 'Request did not complete. You can retry.')}
                    </div>
                  )}
                  <Composer
                    locale={locale}
                    enabled={!!chat.id && !chat.sending}
                    hero={hero}
                    text={chat.draft}
                    change={chat.setDraft}
                    submit={(text) => {
                      void chat.send(text)
                    }}
                  />
                </div>
              </div>
            </div>
          </div>
        </div>
      </div>
    </section>
  )
}
