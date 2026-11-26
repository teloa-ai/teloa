import { useI18n } from '../i18n/provider.tsx'
import { IconDislikeOutlineRegular, IconLikeOutlineRegular } from './primitives/icons/index.tsx'
import { Tooltip } from './primitives/Tooltip.tsx'
import css from './MessageFeedbackActions.module.css'

export function MessageFeedbackActions({ open }: { open: (button: HTMLElement) => void }) {
  const { t } = useI18n()
  return (
    <>
      {(
        [
          ['feedback.goodResponse', IconLikeOutlineRegular],
          ['feedback.badResponse', IconDislikeOutlineRegular],
        ] as const
      ).map(([key, Icon]) => (
        <Tooltip key={key} label={t(key)} side="bottom">
          <button
            type="button"
            className={css.action}
            aria-label={t(key)}
            aria-haspopup="dialog"
            onClick={(event) => open(event.currentTarget)}
          >
            <Icon />
          </button>
        </Tooltip>
      ))}
    </>
  )
}
