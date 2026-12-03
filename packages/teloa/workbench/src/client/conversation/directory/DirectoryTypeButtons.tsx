import { useLayoutEffect, useRef } from 'react'
import { useI18n } from '../../i18n/provider.tsx'
import type { DirectoryType } from './type-navigation.ts'
import css from './DialogueDirectory.module.css'

const types = ['assistant', 'employee', 'group'] as const
const labels = {
  assistant: 'conversationDirectory.chats',
  employee: 'business.scope.stat.staff',
  group: 'conversationDirectory.groups',
} as const
export function DirectoryTypeButtons({
  active,
  focusOnMount,
  choose,
  prepare,
}: {
  active: DirectoryType
  focusOnMount: boolean
  choose: (value: DirectoryType, keyboard: boolean) => void
  prepare: (value: DirectoryType) => void
}) {
  const { t } = useI18n()
  const group = useRef<HTMLDivElement>(null)
  const initialFocus = useRef(focusOnMount)
  useLayoutEffect(() => {
    if (initialFocus.current)
      group.current?.querySelector<HTMLButtonElement>('[aria-pressed="true"]')?.focus()
  }, [])
  return (
    <div
      ref={group}
      className={css.types}
      data-directory-types={active}
      role="group"
      aria-label={t('shell.conversationDirectory')}
      onKeyDown={(event) => {
        if (!['ArrowRight', 'ArrowLeft', 'Home', 'End'].includes(event.key)) return
        const buttons = Array.from(event.currentTarget.querySelectorAll('button'))
        const index = buttons.indexOf(event.target as HTMLButtonElement)
        if (index < 0) return
        event.preventDefault()
        const next =
          event.key === 'Home'
            ? 0
            : event.key === 'End'
              ? types.length - 1
              : (index + (event.key === 'ArrowRight' ? 1 : -1) + types.length) % types.length
        buttons[next]?.focus()
        choose(types[next]!, true)
      }}
    >
      {types.map((type) => (
        <button
          key={type}
          type="button"
          aria-pressed={active === type}
          onPointerEnter={() => prepare(type)}
          onFocus={() => prepare(type)}
          onClick={(event) => choose(type, event.detail === 0)}
        >
          {t(labels[type])}
        </button>
      ))}
    </div>
  )
}
