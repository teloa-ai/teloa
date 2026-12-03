import { useCallback, useEffect, useRef, useState, type ReactNode } from 'react'
import { useI18n } from '../i18n/provider.tsx'
import { Check, Copy } from 'lucide-react'
import { Tooltip } from './primitives/Tooltip.tsx'
import { writeClipboard } from './primitives/clipboard.ts'
import css from './MessageIconActions.module.css'

/** Copy the confirmed source, including Markdown. The platform supplies the message time. */
export function MessageIconActions({
  text,
  time,
  className,
  extraActions,
  info,
}: {
  text: string
  time: { label: string; dateTime: string }
  extraActions?: ReactNode
  info?: ReactNode
  className?: string | undefined
}) {
  const { t } = useI18n()
  // Same success chrome as CodeBlock: a short check swap after the write,
  // gated so re-clicks during the window neither re-copy nor stack timers.
  const [copied, setCopied] = useState(false)
  const copyPending = useRef(false)
  const copyTimer = useRef<number | null>(null)
  const copyEpoch = useRef(0)
  useEffect(
    () => () => {
      copyEpoch.current += 1
      copyPending.current = false
      if (copyTimer.current !== null) clearTimeout(copyTimer.current)
    },
    [],
  )
  const onCopy = useCallback(() => {
    if (copied || copyPending.current) return
    const epoch = copyEpoch.current
    copyPending.current = true
    void writeClipboard(text).then((ok) => {
      if (epoch !== copyEpoch.current) return
      copyPending.current = false
      if (!ok) return
      setCopied(true)
      copyTimer.current = window.setTimeout(() => {
        copyTimer.current = null
        setCopied(false)
      }, 1000)
    })
  }, [copied, text])
  const label = t(
    copied ? 'collaboration.markdown.code.copiedLabel' : 'collaboration.markdown.code.copyLabel',
  )
  return (
    <div
      className={className === undefined ? css.actions : css.actions + ' ' + className}
      data-clock="end"
    >
      {text.length > 0 && (
        <Tooltip label={label} side="bottom" portal>
          <button type="button" aria-label={label} onClick={onCopy}>
            {copied ? <Check aria-hidden /> : <Copy aria-hidden />}
          </button>
        </Tooltip>
      )}
      {extraActions}
      <span className={css.metadata}>
        {info}
        <time dateTime={time.dateTime}>{time.label}</time>
      </span>
    </div>
  )
}
