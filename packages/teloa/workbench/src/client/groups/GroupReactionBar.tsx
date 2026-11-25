import { useState } from 'react'
import { Smile } from 'lucide-react'
import type { GroupReactionEmoji, GroupReactionSummary } from '@teloa/protocol'
import { useI18n } from '../i18n/provider.tsx'
import { GroupEmojiPicker } from './GroupEmojiPicker.tsx'
import css from './GroupReactionBar.module.css'

export function GroupReactionBar({
  messageId,
  items,
  readOnly,
  busy,
  change,
}: {
  messageId: string
  items: GroupReactionSummary[]
  readOnly: boolean
  busy: boolean
  change: (emoji: GroupReactionEmoji, active: boolean) => void
}) {
  const { t, locale } = useI18n()
  const [opener, setOpener] = useState<HTMLButtonElement | null>(null)
  const title = (item: GroupReactionSummary) => {
    const known = item.actors.flatMap((actor) =>
      actor.kind === 'owner' ? [t('collaboration.message.self')] : actor.name ? [actor.name] : [],
    )
    const overflow = item.count - known.length
    const listed = new Intl.ListFormat(locale, { type: 'conjunction', style: 'narrow' }).format(
      known,
    )
    const names = [listed, overflow ? '+' + overflow : ''].filter(Boolean).join(' ')
    const by = t('group.reaction.by', { names })
    return item.mine ? t('group.reaction.mine') + '\n' + by : by
  }
  function close() {
    setOpener(null)
    if (opener?.isConnected && !opener.disabled) opener.focus({ preventScroll: true })
  }
  return (
    <div className={css.bar} data-message-id={messageId}>
      {items.map((item) => (
        <button
          type="button"
          key={item.emoji}
          className={css.chip}
          aria-pressed={item.mine}
          disabled={readOnly || busy}
          title={title(item)}
          onClick={() => change(item.emoji, !item.mine)}
        >
          <span>{item.emoji}</span>
          <span>{item.count}</span>
        </button>
      ))}
      {!readOnly && (
        <div className={css.addAnchor}>
          <button
            type="button"
            className={css.add}
            aria-label={t('group.reaction.add')}
            aria-haspopup="listbox"
            aria-expanded={!!opener}
            disabled={busy}
            onClick={(e) => setOpener(opener ? null : e.currentTarget)}
          >
            <Smile size={14} />
          </button>
          {opener && (
            <GroupEmojiPicker
              labelKey="group.reaction.pick"
              onClose={close}
              onPick={(emoji) => {
                close()
                change(emoji, !items.some((item) => item.emoji === emoji && item.mine))
              }}
            />
          )}
        </div>
      )}
    </div>
  )
}
