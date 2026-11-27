/** Composer takeover for one pending approval waterfall. */
import { useEffect, useRef, useState, type KeyboardEvent, type ReactNode } from 'react'
import { Button } from '../primitives/Button.tsx'
import { StateDot } from '../primitives/StateDot.tsx'
import type { TeloaTranslate } from '../../i18n/index.ts'
import css from './ApprovalPanel.module.css'

interface PendingApproval {
  key: string
  toolName: string
  answerable: boolean
  answer: (outcome: 'allowed-once' | 'rejected') => Promise<void>
}
export type ApprovalPresentation = {
  pending: PendingApproval
  reason: string
  detail: ReactNode
  t: TeloaTranslate
}
export function ApprovalPanel({ pending, reason, detail, t }: ApprovalPresentation) {
  const [answered, setAnswered] = useState(false)
  const waiting = useRef(false)
  const active = useRef(true)
  const composing = useRef(false)
  const compositionEnded = useRef(false)
  useEffect(() => {
    active.current = true
    return () => {
      active.current = false
    }
  }, [])
  const answer = (outcome: 'allowed-once' | 'rejected'): void => {
    if (waiting.current || !pending.answerable) return
    waiting.current = true
    setAnswered(true)
    void pending.answer(outcome).catch(() => {
      if (!active.current || !pending.answerable) return
      waiting.current = false
      setAnswered(false)
    })
  }
  const keydown = (event: KeyboardEvent<HTMLDivElement>): void => {
    const element = event.target as Element
    if (
      event.defaultPrevented ||
      !event.currentTarget.contains(document.activeElement) ||
      element.closest('input, textarea, select, [contenteditable="true"], [contenteditable=""]') !==
        null
    )
      return
    if (event.key !== 'Enter' && event.key !== 'Escape') return
    if (
      event.key === 'Enter' &&
      element.closest('button, summary, a[href], [role="button"]') !== null
    )
      return
    if (event.ctrlKey || event.metaKey || event.altKey || event.shiftKey) return
    event.preventDefault()
    event.stopPropagation()
    // oxlint-disable-next-line typescript/no-deprecated -- IME 229 covers engines without isComposing.
    if (
      event.repeat ||
      composing.current ||
      compositionEnded.current ||
      event.nativeEvent.isComposing ||
      event.keyCode === 229
    )
      return
    answer(event.key === 'Enter' ? 'allowed-once' : 'rejected')
  }
  return (
    <div
      className={css.root}
      data-approval-key={pending.key}
      aria-busy={answered}
      onKeyDown={keydown}
      onKeyUpCapture={() => {
        compositionEnded.current = false
      }}
      onCompositionStartCapture={() => {
        composing.current = true
      }}
      onCompositionEndCapture={() => {
        composing.current = false
        compositionEnded.current = true
      }}
    >
      <div className={css.card}>
        <div className={css.strip}>
          <StateDot state={answered ? 'ongoing' : 'warning'} />
          {t('approvalPrompt.waiting')}
        </div>
        <div
          className={css.body}
          data-approval-scroll=""
          tabIndex={0}
          role="group"
          aria-label={t('approvalPrompt.details')}
        >
          <div className={css.headline}>
            {reason ?? t('approvalPrompt.escalation', { toolName: pending.toolName })}
          </div>
          {detail !== null && <div className={css.command}>{detail}</div>}
        </div>
        <div className={css.actionRow}>
          <Button
            variant="outline"
            className={css.reject}
            disabled={answered}
            onClick={() => {
              answer('rejected')
            }}
          >
            {t('approvalPrompt.reject')}
          </Button>
          <Button
            variant="primary"
            disabled={answered}
            onClick={() => {
              answer('allowed-once')
            }}
          >
            {t('approvalPrompt.allowOnce')}
          </Button>
        </div>
      </div>
    </div>
  )
}
