import { useEffect, useId, useRef, useState } from 'react'
import { useI18n } from '../i18n/provider.tsx'
import css from './GroupEmojiPicker.module.css'

export const groupReactionEmojis = [
  '👍',
  '👎',
  '✅',
  '❌',
  '👀',
  '🎉',
  '❤️',
  '🙏',
  '🤔',
  '🚀',
  '⚠️',
  '📌',
] as const
type GroupReactionEmoji = (typeof groupReactionEmojis)[number]
const gridColumns = 6

export function GroupEmojiPicker({
  onPick,
  onClose,
  labelKey,
}: {
  onPick: (emoji: GroupReactionEmoji) => void
  onClose: () => void
  labelKey: 'group.reaction.pick' | 'collaboration.composer.emoji'
}) {
  const { t } = useI18n()
  const id = useId()
  const [active, setActive] = useState(0)
  const list = useRef<HTMLUListElement>(null)
  useEffect(() => {
    list.current?.focus({ preventScroll: true })
  }, [])
  const move = (delta: number) =>
    setActive(
      (current) => (current + delta + groupReactionEmojis.length) % groupReactionEmojis.length,
    )
  const optionId = (index: number) => id + '-option-' + index
  const onKeyDown = (event: React.KeyboardEvent<HTMLUListElement>) => {
    if (event.key === 'Escape') {
      event.preventDefault()
      event.stopPropagation()
      onClose()
      return
    }
    if (event.key === 'ArrowRight') {
      event.preventDefault()
      move(1)
      return
    }
    if (event.key === 'ArrowLeft') {
      event.preventDefault()
      move(-1)
      return
    }
    if (event.key === 'ArrowDown') {
      event.preventDefault()
      move(gridColumns)
      return
    }
    if (event.key === 'ArrowUp') {
      event.preventDefault()
      move(-gridColumns)
      return
    }
    if (event.key === 'Enter') {
      event.preventDefault()
      onPick(groupReactionEmojis[active]!)
    }
  }
  return (
    <ul
      ref={list}
      tabIndex={-1}
      role="listbox"
      aria-label={t(labelKey)}
      aria-activedescendant={optionId(active)}
      className={css.emojiOptions}
      onKeyDown={onKeyDown}
      onBlur={onClose}
    >
      {groupReactionEmojis.map((emoji, index) => (
        <li
          key={emoji}
          id={optionId(index)}
          role="option"
          aria-selected={index === active}
          onMouseDown={(event: React.MouseEvent<HTMLLIElement>) => {
            event.preventDefault()
            onPick(emoji)
          }}
        >
          {emoji}
        </li>
      ))}
    </ul>
  )
}
