import { ArrowRight, ArrowUp, Mic, Monitor, Paperclip } from 'lucide-react'
import { useId } from 'react'
import { ConversationWelcome } from './ConversationWelcome.tsx'
import { guestCopy } from './guest-copy.ts'
import { useI18n } from './i18n/provider.tsx'
import home from './HomeNativeConversation.module.css'
import input from './conversation/InputBar.module.css'
import work from './work/WorkHome.module.css'
import css from './GuestWorkbench.module.css'

export function GuestHome({
  prompt,
  maxLength,
  pending,
  signedOut,
  notice,
  change,
  start,
  openAccount,
}: {
  prompt: string
  maxLength: number | undefined
  pending: boolean
  signedOut: boolean
  notice: string | undefined
  change: (value: string) => void
  start: () => void
  openAccount: () => void
}) {
  const { locale, t } = useI18n()
  const copy = guestCopy(locale)
  const resumeHeading = useId()
  return (
    <section className={home.home} data-guest-home>
      <div className={css.hero}>
        <ConversationWelcome subtitle={signedOut ? copy.welcome : undefined} />
        <form
          className={`${input.hero} ${input.card} ${css.draft}`}
          data-composer-card
          aria-busy={pending}
          onSubmit={(event) => {
            event.preventDefault()
            start()
          }}
        >
          <textarea
            className={input.input}
            aria-label={copy.prompt}
            placeholder={copy.placeholder}
            maxLength={maxLength}
            value={prompt}
            onChange={(event) => change(event.currentTarget.value)}
          />
          <div className={input.row}>
            {signedOut && (
              <div className={css.guestTools}>
                <button
                  type="button"
                  aria-description={copy.attach}
                  title={copy.attach}
                  aria-disabled={pending || undefined}
                  onClick={openAccount}
                >
                  <Paperclip size={15} aria-hidden="true" />
                  {t('collaboration.attachment.add')}
                </button>
                <button
                  type="button"
                  aria-description={copy.environment}
                  title={copy.environment}
                  aria-disabled={pending || undefined}
                  onClick={openAccount}
                >
                  <Monitor size={15} aria-hidden="true" />
                  {t('place.environment')}
                </button>
              </div>
            )}
            <div className={input.trailing}>
              {signedOut && (
                <button
                  type="button"
                  className={css.guestVoice}
                  aria-label={t('composer.voice')}
                  title={copy.voice}
                  aria-description={copy.voice}
                  onClick={openAccount}
                >
                  <Mic size={16} aria-hidden="true" />
                </button>
              )}
              <button
                type="submit"
                className={input.primary}
                aria-label={copy.start}
                title={copy.start}
                disabled={!prompt.trim()}
                aria-disabled={pending || undefined}
              >
                <ArrowUp size={16} aria-hidden="true" />
              </button>
            </div>
          </div>
        </form>
        {notice && (
          <p className={css.notice} role="status">
            {notice}
          </p>
        )}
      </div>
      {signedOut && (
        <div className={work.content}>
          <section className={work.attentionStrip} aria-labelledby={resumeHeading}>
            <div className={work.attentionSummary}>
              <strong id={resumeHeading}>{t('home.continue')}</strong>
              <span className={work.attentionMeta}>{copy.resume}</span>
            </div>
            <button
              type="button"
              className={work.secondaryButton}
              aria-disabled={pending || undefined}
              onClick={openAccount}
            >
              {copy.login}
              <ArrowRight size={14} aria-hidden="true" />
            </button>
          </section>
        </div>
      )}
    </section>
  )
}
