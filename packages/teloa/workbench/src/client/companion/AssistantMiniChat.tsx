import { environmentLabel } from '../environments/environment-label.ts'
import {
  useEffect,
  useLayoutEffect,
  useRef,
  useState,
  useSyncExternalStore,
  type CSSProperties,
  type KeyboardEvent,
  type RefObject,
} from 'react'
import { ArrowUp, Maximize2, X } from 'lucide-react'
import icon from '../../brand/companion/icon.webp'
import { useI18n } from '../i18n/provider.tsx'
import { HostNotice } from '../conversation/HomeComposerContext.tsx'
import { MarkdownPreview } from '../artifacts/knowledge-markdown.tsx'
import css from '../side-chats/AssistantMiniChat.module.css'
import type { AssistantMiniChatMessage, AssistantMiniChatPort } from './assistant-mini-chat.js'

import type { QuickChatLabel } from '../i18n/locales/companion.ts'

export type AssistantMiniChatProps = {
  chat: AssistantMiniChatPort
  name: string
  status: string
  style: CSSProperties
  containerRef: RefObject<HTMLDivElement>
  /** 复用小松鼠原“继续对话”流程；成功返回 true。 */
  openConversation: () => Promise<boolean>
  opening: boolean
  openFailed: boolean
  /** 完整会话已接管当前草稿后关闭小窗。 */
  onExpanded: () => void
  onClose: () => void
}

/** 非模态小窗：同一原主聊的阅读、文字发送与跳到完整会话；审批和工具详情仍在完整会话。 */
export function AssistantMiniChat({
  chat,
  name,
  status,
  style,
  containerRef,
  openConversation,
  opening,
  openFailed,
  onExpanded,
  onClose,
}: AssistantMiniChatProps) {
  const { number, t } = useI18n()
  const text = (key: QuickChatLabel, params?: Record<string, string>) =>
    t(`companion.quick.${key}`, params)
  const snapshot = useSyncExternalStore(chat.subscribe, chat.getSnapshot, chat.getSnapshot)
  const [handoff, setHandoff] = useState<'preserved' | 'blocked' | null>(null)
  const log = useRef<HTMLDivElement>(null),
    input = useRef<HTMLTextAreaElement>(null),
    pinned = useRef(true),
    olderHeight = useRef<number | null>(null)
  const editable = !!snapshot.sessionId && !snapshot.sending
  const canSend =
    snapshot.phase === 'ready' &&
    (!snapshot.block || snapshot.pendingText === snapshot.draft.trim()) &&
    !snapshot.sending &&
    snapshot.draft.trim() !== ''
  const last = snapshot.messages.at(-1),
    streaming = last?.state === 'streaming'
  useEffect(() => {
    ;(input.current && !input.current.disabled ? input.current : containerRef.current)?.focus({
      preventScroll: true,
    })
  }, [])
  // 身份核验晚于窗口出现时，焦点仍停在窗口本身才移入输入框，不抢用户已移走的焦点。
  useEffect(() => {
    if (editable && document.activeElement === containerRef.current)
      input.current?.focus({ preventScroll: true })
  }, [editable])
  useEffect(() => {
    if (!snapshot.draft) setHandoff(null)
  }, [snapshot.draft])
  useLayoutEffect(() => {
    const element = log.current
    if (!element) return
    if (olderHeight.current !== null) {
      element.scrollTop += element.scrollHeight - olderHeight.current
      olderHeight.current = null
      return
    }
    if (pinned.current) element.scrollTop = element.scrollHeight
  }, [snapshot.messages, snapshot.running, snapshot.phase])
  async function expand() {
    if (!(await openConversation())) return
    const result = chat.handoffDraft()
    if (result === 'applied' || result === 'empty') onExpanded()
    else setHandoff(result)
  }
  function keyDown(event: KeyboardEvent<HTMLTextAreaElement>) {
    if (
      event.key !== 'Enter' ||
      event.shiftKey ||
      event.nativeEvent.isComposing ||
      event.keyCode === 229
    )
      return
    event.preventDefault()
    if (canSend) void chat.send()
  }
  const message = (row: AssistantMiniChatMessage) => (
    <article
      key={row.key}
      data-message-id={row.key}
      className={css.message}
      data-role={row.role}
      data-state={row.state}
    >
      {/* 模型回复按不可信正文渲染：链接加固、远程图片不加载；完整排版与工具卡在完整会话。 */}
      {row.role === 'assistant' ? (
        <div className={css.markdown}>
          <MarkdownPreview markdown={row.text} images={false} />
        </div>
      ) : (
        <p className={css.bubble}>{row.text}</p>
      )}
      {row.images > 0 && <small>{text('images', { count: number(row.images) })}</small>}
      {row.state !== 'sent' && <small>{text(row.state)}</small>}
    </article>
  )
  const body = () => {
    switch (snapshot.phase) {
      case 'ready':
        return (
          <>
            {snapshot.olderFailed && (
              <p className={css.state} role="alert">
                {t('business.records.readError')}
              </p>
            )}
            {snapshot.hasMore && (
              <button
                type="button"
                className={css.older}
                disabled={snapshot.loadingOlder}
                onClick={() => {
                  olderHeight.current = log.current?.scrollHeight ?? null
                  void chat.loadOlder()
                }}
              >
                {text(
                  snapshot.loadingOlder ? 'loadingOlder' : snapshot.olderFailed ? 'retry' : 'older',
                )}
              </button>
            )}
            {snapshot.messages.length ? (
              snapshot.messages.map(message)
            ) : (
              <p className={css.state}>{text('empty', { name })}</p>
            )}
            {snapshot.running && !streaming && (
              <p className={css.working} role="status">
                {text('working')}
              </p>
            )}
          </>
        )
      case 'missing':
        return <p className={css.state}>{text('missing', { name })}</p>
      case 'unavailable':
        return (
          <div className={css.state}>
            <p role="alert">{text('unavailable')}</p>
            <button type="button" onClick={() => chat.open()}>
              {text('retry')}
            </button>
          </div>
        )
      case 'offline':
        return (
          <p className={css.state} role="status">
            {text('offline')}
          </p>
        )
      default:
        return (
          <p className={css.state} role="status">
            {text(snapshot.phase === 'checking' ? 'checking' : 'loading')}
          </p>
        )
    }
  }
  const notice = openFailed
    ? text('openFailed')
    : handoff === 'preserved'
      ? text('kept')
      : snapshot.contextChanged
        ? t('place.changed')
        : snapshot.sendFailed || handoff === 'blocked'
          ? text('sendFailed')
          : snapshot.waiting
            ? text('waiting')
            : (snapshot.block ?? (snapshot.agentFailed ? text('agentFailed') : undefined))
  const offerFull =
    !openFailed && (snapshot.waiting || snapshot.agentFailed || snapshot.phase === 'missing')
  return (
    <div
      ref={containerRef}
      className={css.window}
      role="dialog"
      aria-modal="false"
      aria-label={name + ' · ' + text('title')}
      tabIndex={-1}
      style={style}
      data-assistant-mini-chat
      data-phase={snapshot.phase}
    >
      <header className={css.header}>
        <img src={icon} alt="" draggable={false} />
        <div>
          <strong>{name}</strong>
          <span>{opening ? text('opening') : status}</span>
        </div>
        <button
          type="button"
          className={css.icon}
          aria-label={text('openFull')}
          title={text('openFull')}
          disabled={opening}
          onClick={() => void expand()}
        >
          <Maximize2 size={14} />
        </button>
        <button
          type="button"
          className={css.icon}
          aria-label={text('close')}
          title={text('close')}
          onClick={onClose}
        >
          <X size={16} />
        </button>
      </header>
      <div
        ref={log}
        className={css.log}
        role="log"
        aria-live="polite"
        aria-busy={snapshot.phase === 'loading' || snapshot.phase === 'checking' || streaming}
        aria-label={text('title')}
        onScroll={(event) => {
          const element = event.currentTarget
          pinned.current = element.scrollHeight - element.scrollTop - element.clientHeight < 24
        }}
      >
        {body()}
      </div>
      {(notice || offerFull) && (
        <div className={css.notice} role={openFailed || snapshot.sendFailed ? 'alert' : 'status'}>
          {notice && <p>{notice}</p>}
          {offerFull && (
            <button type="button" disabled={opening} onClick={() => void expand()}>
              {text('openFull')}
            </button>
          )}
        </div>
      )}
      {snapshot.environment?.profile && snapshot.environment.profile.kind !== 'container' && (
        <HostNotice key={snapshot.environment.id} environment={snapshot.environment} />
      )}
      {snapshot.environment?.profile?.kind === 'container' && (
        <small className={css.target}>
          {t('place.environment')} · {environmentLabel(t, snapshot.environment)}
        </small>
      )}
      <form
        className={css.composer}
        onSubmit={(event) => {
          event.preventDefault()
          if (canSend) void chat.send()
        }}
      >
        <textarea
          ref={input}
          rows={1}
          value={snapshot.draft}
          disabled={!editable}
          aria-label={text('input', { name })}
          placeholder={text('input', { name })}
          onChange={(event) => chat.setDraft(event.currentTarget.value)}
          onKeyDown={keyDown}
        />
        <button
          type="submit"
          className={css.send}
          aria-label={snapshot.sending ? text('sending') : text('send')}
          title={text('send')}
          disabled={!canSend}
          aria-busy={snapshot.sending}
        >
          <ArrowUp size={16} />
        </button>
      </form>
    </div>
  )
}
