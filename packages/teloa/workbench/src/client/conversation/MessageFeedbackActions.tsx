import { useI18n } from '../i18n/provider.tsx'
import { ThumbsDown, ThumbsUp } from 'lucide-react'
import { Tooltip } from './primitives/Tooltip.tsx'

export function MessageFeedbackActions({ open }: { open: (button: HTMLElement) => void }) {
  const { t } = useI18n()
  return (
    <>
      {(
        [
          ['feedback.goodResponse', ThumbsUp],
          ['feedback.badResponse', ThumbsDown],
        ] as const
      ).map(([key, Icon]) => (
        <Tooltip key={key} label={t(key)} side="bottom" portal>
          <button
            type="button"
            aria-label={t(key)}
            aria-haspopup="dialog"
            onClick={(event) => open(event.currentTarget)}
          >
            <Icon aria-hidden />
          </button>
        </Tooltip>
      ))}
    </>
  )
}
