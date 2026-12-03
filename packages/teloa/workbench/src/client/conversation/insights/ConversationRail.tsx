import { useCallback, useLayoutEffect, useMemo, useState, type RefObject } from 'react'
import { createPortal } from 'react-dom'
import type { VisibleMessage } from '@teloa/protocol'
import { useI18n } from '../../i18n/provider.tsx'
import { TurnNavigator } from './TurnNavigator.tsx'
import { visibleTurns, type RailTranslate, type TurnRailItem } from './turn-rail.ts'
import css from './TurnNavigator.module.css'

export function ConversationRail({
  messages,
  scroll,
  mobileHost,
}: {
  messages: readonly VisibleMessage[]
  scroll: RefObject<HTMLDivElement>
  mobileHost: HTMLDivElement | null
}) {
  const { t } = useI18n()
  const items = useMemo(() => visibleTurns(messages), [messages])
  const [active, setActive] = useState(1)
  const label: RailTranslate = (key, values) =>
    key === 'chat.turnNavigation.label'
      ? t('insights.navigator')
      : t(key === 'chat.turnNavigation.turn' ? 'insights.turn' : 'insights.jump', {
          turn: values?.turn ?? 1,
        })
  const navigate = useCallback(
    (item: TurnRailItem) => {
      const row = scroll.current?.querySelector<HTMLElement>(
        '[data-message-id="' + CSS.escape(item.anchor.key) + '"]',
      )
      if (!row) return
      row.focus({ preventScroll: true })
      row.scrollIntoView({ block: 'start', behavior: 'instant' })
      setActive(item.turn)
    },
    [scroll],
  )
  useLayoutEffect(() => {
    const root = scroll.current
    if (!root || items.length < 2) return
    const seat = root.querySelector<HTMLElement>('[data-composer-stack]')
    const rows = new Map(
      Array.from(root.querySelectorAll<HTMLElement>('[data-message-id]'), (el) => [
        el.dataset.messageId,
        el,
      ]),
    )
    const marks = items.flatMap((item) => {
      const el = rows.get(item.anchor.key)
      return el ? [{ turn: item.turn, el }] : []
    })
    const measure = () => {
      const height = root.clientHeight,
        composer = seat?.offsetHeight ?? 0
      root.style.setProperty('--turn-rail-usable', Math.max(0, height - composer) + 'px')
      const line = root.getBoundingClientRect().top + Math.max(0, height - composer) * 0.3
      let lo = 0,
        hi = marks.length
      while (lo < hi) {
        const mid = Math.floor((lo + hi) / 2)
        if (marks[mid]!.el.getBoundingClientRect().top <= line) lo = mid + 1
        else hi = mid
      }
      const last = root.scrollHeight - height - root.scrollTop < 3
      setActive((last ? marks.at(-1) : marks[Math.max(0, lo - 1)])?.turn ?? 1)
    }
    const observer = new ResizeObserver(measure)
    observer.observe(root)
    if (seat) observer.observe(seat)
    const log = root.querySelector('[role="log"]')
    if (log) observer.observe(log)
    measure()
    root.addEventListener('scroll', measure, { passive: true })
    return () => {
      observer.disconnect()
      root.removeEventListener('scroll', measure)
    }
  }, [items, scroll])
  if (items.length < 2) return null
  const picker = (
    <div className={css.mobile} data-in-toolbar={mobileHost ? true : undefined}>
      <select
        aria-label={t('insights.navigator')}
        value={active}
        onChange={(event) => {
          const item = items[Number(event.target.value) - 1]
          if (item) navigate(item)
        }}
      >
        {items.map((item) => (
          <option key={item.anchor.key} value={item.turn}>
            {t('insights.turn', { turn: item.turn })}
            {item.prompt && ' · ' + item.prompt}
          </option>
        ))}
      </select>
    </div>
  )
  return (
    <>
      <TurnNavigator
        items={items}
        activeTurn={active}
        busyTurn={null}
        onNavigate={navigate}
        t={label}
      />
      {mobileHost ? createPortal(picker, mobileHost) : picker}
    </>
  )
}
