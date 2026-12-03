import { MessageCircleQuestion, MessagesSquare } from 'lucide-react'
import { createContext, useContext, useRef, type ReactNode, type SyntheticEvent } from 'react'
import type { SideSource } from '@teloa/protocol'
import { useI18n } from '../i18n/provider.tsx'
import css from './SideActions.module.css'

export type Origin =
  | Extract<SideSource, { kind: 'message' }>
  | Extract<SideSource, { kind: 'terminal' }>
  | Omit<Extract<SideSource, { kind: 'file' }>, 'offset'>
  | { kind: 'return'; messageId: string; fileEnvironmentId?: string }
export interface PickText {
  origin: Origin
  text: string
  start: number
  end: number
}
export const SideSelection = createContext<{
  group: boolean
  pick: (value: PickText) => void
  openList: (trigger?: HTMLElement) => void
} | null>(null)

// A highlighted line can contain several DOM spans and a CRLF may be displayed as one LF.
function afterDisplayedText(source: string, offset: number, displayed: string) {
  for (let i = 0; i < displayed.length; i++) {
    if (source[offset] === displayed[i]) {
      offset++
    } else if (displayed[i] === '\n' && source[offset] === '\r') {
      offset += source[offset + 1] === '\n' ? 2 : 1
    } else return -1
  }
  return offset
}

export function SideLauncher({ className }: { className: string | undefined }) {
  const context = useContext(SideSelection),
    { t } = useI18n()
  return context ? (
    <button
      className={className}
      type="button"
      aria-haspopup="dialog"
      aria-label={t('side.history')}
      title={t('side.history')}
      onClick={(event) => context.openList(event.currentTarget)}
    >
      <MessagesSquare size={16} aria-hidden />
    </button>
  ) : null
}
export function QuoteRegion({
  origin,
  text,
  children,
  compact = false,
  actions,
}: {
  origin: Origin
  text: string
  children: ReactNode | ((controls: ReactNode) => ReactNode)
  compact?: boolean
  actions?: ReactNode
}) {
  const context = useContext(SideSelection),
    { t } = useI18n(),
    body = useRef<HTMLDivElement>(null),
    saved = useRef<{ start: number; end: number } | null>(null)
  const renderControls = typeof children === 'function' ? children : undefined
  const content = typeof children === 'function' ? null : children
  if (!context || !text)
    return renderControls ? (
      renderControls(
        compact ? (
          <div className={css.inlineTools} data-message-tools data-quote-actions="inline">
            {actions}
          </div>
        ) : (
          actions
        ),
      )
    ) : (
      <>
        {content}
        {actions}
      </>
    )
  function selected() {
    const selection = window.getSelection(),
      code =
        origin.kind === 'file'
          ? body.current?.querySelector('[data-code-preview] [data-code-block-content] code')
          : null,
      el = code ?? body.current?.querySelector('[data-message-body]') ?? body.current
    if (!el || !selection?.rangeCount || selection.isCollapsed) return null
    const range = selection.getRangeAt(0)
    if (!el.contains(range.startContainer) || !el.contains(range.endContainer)) return null
    const quote = range.toString()
    if (!quote.trim() || quote.length > 8192) return null
    const prefix = range.cloneRange()
    prefix.selectNodeContents(el)
    prefix.setEnd(range.startContainer, range.startOffset)
    if (code) {
      const start = afterDisplayedText(text, 0, prefix.toString())
      const end = start < 0 ? -1 : afterDisplayedText(text, start, quote)
      return start >= 0 && end > start && end - start <= 8192 ? { start, end } : null
    }
    const index = prefix.toString().length,
      first = text.indexOf(quote)
    const start = text.startsWith(quote, index)
      ? index
      : first >= 0 && text.indexOf(quote, first + 1) < 0
        ? first
        : -1
    return start < 0 ? null : { start, end: start + quote.length }
  }
  const capture = (event: SyntheticEvent) => {
    if (event.target instanceof Element && event.target.closest('[data-quote-actions]')) return
    saved.current = selected()
  }
  const controls = (
    <div
      className={compact && renderControls ? css.inlineTools : css.messageActions}
      data-message-tools={compact || undefined}
      data-quote-actions={renderControls ? 'inline' : 'overlay'}
    >
      {actions}
      <button
        title={compact ? t('side.ask') : undefined}
        type="button"
        onPointerDown={(e) => {
          if (selected()) e.preventDefault()
        }}
        onClick={() => {
          const span = selected() ?? saved.current
          context.pick({ origin, text, ...(span ?? { start: 0, end: 0 }) })
        }}
      >
        {compact && <MessageCircleQuestion size={15} aria-hidden="true" />}
        <span>
          {t(
            origin.kind === 'return'
              ? context.group
                ? 'side.bringGroup'
                : 'side.bring'
              : 'side.ask',
          )}
        </span>
      </button>
    </div>
  )
  return (
    <div className={css.region} data-side-source={origin.kind}>
      <div ref={body} onPointerUp={capture} onKeyUp={capture}>
        {renderControls ? renderControls(controls) : content}
      </div>
      {renderControls ? null : controls}
    </div>
  )
}
