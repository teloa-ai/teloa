import type { RetrievalBatchSnapshot } from './employee-retrieval-batch.ts'
import { employeeRetrievalBatchCopy } from './employee-retrieval-batch-copy.ts'
import { useI18n } from '../../i18n/provider.tsx'
import { useMousePress } from '../../use-mouse-press.ts'
import css from './EmployeeRetrievalBatch.module.css'

export function EmployeeRetrievalBatch({
  snapshot,
  roleName,
  titles,
  canReview,
  checking = false,
  cancel,
  review,
}: {
  snapshot: RetrievalBatchSnapshot
  roleName: string
  titles: ReadonlyMap<string, string>
  canReview: boolean
  checking?: boolean
  cancel: () => void
  review: () => void
}) {
  const { locale, t } = useI18n()
  const reviewPress = useMousePress()
  const copy = employeeRetrievalBatchCopy(locale),
    counts = Object.fromEntries(
      Object.keys(copy.states).map((state) => [
        state,
        snapshot.items.filter((row) => row.state === state).length,
      ]),
    )
  if (snapshot.progress) {
    for (const [state, n] of Object.entries(snapshot.progress.priorCounts))
      counts[state] = (counts[state] ?? 0) + (n ?? 0)
    const remaining = snapshot.cancelRequested
      ? 'cancelled'
      : snapshot.running
        ? 'queued'
        : 'unattempted'
    counts[remaining] = (counts[remaining] ?? 0) + snapshot.progress.remaining
  }
  const unknown = snapshot.items.some((row) => row.state === 'unknown')
  return (
    <section className={css.batch} aria-label={copy.title(roleName)} data-retrieval-batch>
      <header>
        <strong>{copy.title(roleName)}</strong>
        {snapshot.running && !snapshot.cancelRequested && (
          <button type="button" onClick={cancel}>
            {copy.cancel}
          </button>
        )}
      </header>
      <p role="status" aria-live="polite">
        {snapshot.running ? (snapshot.cancelRequested ? copy.cancelling : copy.running) : copy.done}
      </p>
      {snapshot.progress && (
        <p>
          {copy.progress(
            snapshot.progress.offset + 1,
            snapshot.progress.offset + snapshot.items.length,
            snapshot.progress.total,
            snapshot.progress.remaining,
          )}
        </p>
      )}
      <p>{checking ? t('library.loading') : copy.summary(counts)}</p>
      <p className={css.hint}>{copy.boundary}</p>
      {snapshot.restored && <p role="status">{copy.restored}</p>}
      {snapshot.storageBlocked && <p role="alert">{copy.storage}</p>}
      {snapshot.error !== undefined && <p role="alert">{t('library.sourceReadFailed')}</p>}
      <ul aria-label={copy.done}>
        {snapshot.items.map((row) => (
          <li key={row.sourceId} data-batch-state={row.state}>
            <strong>{titles.get(row.sourceId) ?? t('library.loading')}</strong>
            <span>{copy.states[row.state]}</span>
            {row.error !== undefined && <small>{t('library.enrollmentCheck')}</small>}
          </li>
        ))}
      </ul>
      {unknown && <p role="alert">{copy.unknown}</p>}
      {(canReview || (snapshot.storageBlocked && snapshot.items.length > 0)) && (
        <button
          type="button"
          {...reviewPress}
          disabled={snapshot.running || snapshot.reviewing}
          onClick={review}
        >
          {snapshot.reviewing ? copy.reviewing : copy.review}
        </button>
      )}
    </section>
  )
}
