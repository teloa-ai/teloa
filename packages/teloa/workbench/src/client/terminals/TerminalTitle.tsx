import { useLayoutEffect, useRef, useState } from 'react'
import { useI18n } from '../i18n/provider.tsx'
import { TerminalIcon } from './TerminalIcon.tsx'
import css from './TerminalTitle.module.css'

export function TerminalTitle({
  title,
  rename,
}: {
  title: string
  rename: (next: string) => void
}) {
  const { t } = useI18n(),
    [editing, edit] = useState(false),
    input = useRef<HTMLInputElement>(null),
    titleRef = useRef<HTMLSpanElement>(null),
    cancelled = useRef(false)
  useLayoutEffect(() => {
    const tab = titleRef.current?.closest('[role=tab]')
    if (!tab) return
    const renameTitle = () => {
      cancelled.current = false
      edit(true)
    }
    const key = (event: Event) => {
      if ((event as KeyboardEvent).key !== 'F2') return
      event.preventDefault()
      renameTitle()
    }
    tab.addEventListener('keydown', key)
    tab.addEventListener('dblclick', renameTitle)
    return () => {
      tab.removeEventListener('keydown', key)
      tab.removeEventListener('dblclick', renameTitle)
    }
  }, [editing])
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
        onPointerDown={(event) => event.stopPropagation()}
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
  return (
    <span ref={titleRef} className={css.label}>
      <TerminalIcon />
      <span className={css.title}>{title}</span>
    </span>
  )
}
