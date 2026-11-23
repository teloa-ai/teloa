import { createContext, useContext, useRef, type ReactNode } from 'react'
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
  openList: () => void
} | null>(null)

export function SideLauncher() {
  const context = useContext(SideSelection),
    { t } = useI18n()
  return context ? (
    <button className={css.launch} type="button" onClick={context.openList}>
      {t('side.history')}
    </button>
  ) : null
}
export function QuoteRegion({
  origin,
  text,
  children,
  actions,
}: {
  origin: Origin
  text: string
  children: ReactNode
  actions?: ReactNode
}) {
  const context = useContext(SideSelection),
    { t } = useI18n(),
    body = useRef<HTMLDivElement>(null),
    saved = useRef<{ start: number; end: number } | null>(null)
  if (!context || !text)
    return (
      <>
        {children}
        {actions}
      </>
    )
  function selected() {
    const selection = window.getSelection(),
      el = body.current
    if (!el || !selection?.rangeCount || selection.isCollapsed) return null
    const range = selection.getRangeAt(0)
    if (!el.contains(range.startContainer) || !el.contains(range.endContainer)) return null
    const quote = range.toString()
    if (!quote.trim() || quote.length > 8192) return null
    const prefix = range.cloneRange()
    prefix.selectNodeContents(el)
    prefix.setEnd(range.startContainer, range.startOffset)
    const index = prefix.toString().length,
      first = text.indexOf(quote)
    const start = text.startsWith(quote, index)
      ? index
      : first >= 0 && text.indexOf(quote, first + 1) < 0
        ? first
        : -1
    return start < 0 ? null : { start, end: start + quote.length }
  }
  const capture = () => {
    saved.current = selected()
  }
  return (
    <div className={css.region} data-side-source={origin.kind}>
      <div ref={body} onPointerUp={capture} onKeyUp={capture}>
        {children}
      </div>
      <div className={css.messageActions}>
        {actions}
        <button
          type="button"
          onPointerDown={(e) => {
            if (selected()) e.preventDefault()
          }}
          onClick={() => {
            const span = selected() ?? saved.current
            context.pick({ origin, text, ...(span ?? { start: 0, end: 0 }) })
          }}
        >
          {t(
            origin.kind === 'return'
              ? context.group
                ? 'side.bringGroup'
                : 'side.bring'
              : 'side.ask',
          )}
        </button>
      </div>
    </div>
  )
}
