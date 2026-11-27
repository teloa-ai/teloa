import { useI18n } from '../../i18n/provider.tsx'
import css from './CapabilitiesToolCard.module.css'

interface CapabilityLabel {
  name: string
  description: string
}

type CapabilityObservation =
  | { state: 'pending' }
  | { state: 'failed' | 'unreadable'; visibleDetail?: string }
  | {
      state: 'observed'
      observedAt: string
      skills: readonly CapabilityLabel[]
      /** Omitted when this observation contains no connection directory. */
      connections?: readonly CapabilityLabel[] | undefined
    }

interface CardProps {
  observation: CapabilityObservation
  onOpenConversation?: () => void
  onInspect?: () => void
  openFailed?: boolean
}

/** Displays the visible entries of one private conversation's saved observation. */
export function CapabilitiesToolCard({
  observation,
  onOpenConversation,
  onInspect,
  openFailed,
}: CardProps) {
  const { t, dateTime } = useI18n()
  const { state } = observation
  return (
    <section className={css.toolCard} aria-label={t('capabilities.tool.aria')}>
      <strong>
        {t(
          state === 'pending'
            ? 'capabilities.tool.loading'
            : state === 'failed'
              ? 'capabilities.tool.failed'
              : 'capabilities.tool.result',
        )}
      </strong>
      {state === 'observed' && (
        <>
          <p>{t('capabilities.tool.summary', { count: observation.skills.length })}</p>
          {observation.skills.length > 0 && (
            <ul>
              {observation.skills.map((skill) => (
                <li key={skill.name}>
                  {skill.name} · {skill.description}
                </li>
              ))}
            </ul>
          )}
          <p className={css.muted}>
            {t('capabilities.tool.observed', {
              time: dateTime(observation.observedAt, { dateStyle: 'medium', timeStyle: 'short' }),
            })}
          </p>
          <div className={css.notConnected}>
            <strong>{t('capabilities.connections.title')}</strong>
            {observation.connections?.length ? (
              <ul className={css.list}>
                {observation.connections.map((tool) => (
                  <li key={tool.name}>
                    <strong>{tool.name}</strong>
                    <p>{tool.description}</p>
                  </li>
                ))}
              </ul>
            ) : (
              <p>
                {t(
                  observation.connections
                    ? 'capabilities.connections.empty'
                    : 'capabilities.connections.missing',
                )}
              </p>
            )}
            <small className={css.muted}>{t('capabilities.connections.boundary')}</small>
          </div>
          {onOpenConversation && (
            <button type="button" className={css.trigger} onClick={onOpenConversation}>
              {t('capabilities.tool.open')}
            </button>
          )}
        </>
      )}
      {(state === 'failed' || state === 'unreadable') && observation.visibleDetail && (
        <details>
          <summary>{t('capabilities.tool.failureDetails')}</summary>
          <pre>{observation.visibleDetail}</pre>
        </details>
      )}
      {openFailed && <p role="alert">{t('objectConversations.unavailable')}</p>}
      {onInspect && (
        <button type="button" className={css.trigger} onClick={onInspect}>
          {t('capabilities.tool.inspect')}
        </button>
      )}
    </section>
  )
}
