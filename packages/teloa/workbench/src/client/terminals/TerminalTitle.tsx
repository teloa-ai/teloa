import { useLayoutEffect, useRef, useState } from 'react'
import { useI18n } from '../i18n/provider.tsx'
import { TerminalIcon } from './TerminalIcon.tsx'
import css from './TerminalTitle.module.css'

export function TerminalTitle({
  title,
  active,
  open,
  rename,
}: {
  title: string
  active: boolean
  open: () => void
  rename: (next: string) => void
}) {
  const { t } = useI18n(),
    [editing, edit] = useState(false),
    input = useRef<HTMLInputElement>(null),
    cancelled = useRef(false)
  useLayoutEffect(() => {
    if (editing) {
      input.current?.focus()
      input.current?.select()
    }
  }, [editing])
  if (editing)
    return (
      <input
        ref={input}
        className={css.name}
        defaultValue={title}
        maxLength={120}
        aria-label={t('pty.rename')}
        onBlur={(event) => {
          edit(false)
          const next = event.currentTarget.value.trim()
          if (!cancelled.current && next && next !== title) rename(next)
        }}
        onKeyDown={(event) => {
          if (event.nativeEvent.isComposing) return
          if (event.key === 'Escape') {
            cancelled.current = true
            event.currentTarget.blur()
          } else if (event.key === 'Enter') event.currentTarget.blur()
        }}
      />
    )
  function start() {
    cancelled.current = false
    edit(true)
  }
  return (
    <button
      type="button"
      role="tab"
      aria-selected={active}
      tabIndex={active ? 0 : -1}
      onClick={open}
      onDoubleClick={start}
      onKeyDown={(event) => {
        if (event.key === 'F2') {
          event.preventDefault()
          start()
        }
      }}
    >
      <TerminalIcon />
      <span className={css.title}>{title}</span>
    </button>
  )
}
