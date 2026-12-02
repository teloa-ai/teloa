import { useEffect, useMemo, useState } from 'react'
import { turnReviewResult, type TurnReviewResult, type VisibleMessage } from '@teloa/protocol'
import { ContextDrawer } from '../../ContextDrawer.tsx'
import type { WorkingFileLocation } from '../../artifacts/ReplyWorkingFiles.tsx'
import { useI18n } from '../../i18n/provider.tsx'
import { teamRequest, TeamRequestError } from '../../teams-client.ts'
import { ReviewTab } from './ReviewTab.tsx'
import type { FileReviewSource, ReviewLabels } from './change-review.ts'
import { zh, en, turnReviewLabels } from './locales.ts'

export default function TurnReview({
  conversation,
  message,
  close,
  openWorkingFile,
}: {
  conversation: string
  message: VisibleMessage
  close: () => void
  openWorkingFile: (file: WorkingFileLocation) => void
}) {
  const { locale } = useI18n(),
    labels = turnReviewLabels(locale)
  const [selected, select] = useState(0),
    [attempt, retry] = useState(0)
  const [result, setResult] = useState<
    Extract<TurnReviewResult, { kind: 'list' }> | { error: string }
  >()
  const endpoint = `/conversations/${conversation}/messages/${message.id}/executions/${message.executionId}/turn-review`
  useEffect(() => {
    const controller = new AbortController()
    const signal = controller.signal
    setResult(undefined)
    teamRequest(endpoint, 'POST', {}, signal)
      .then((body) => {
        const reviewed = turnReviewResult.parse(body)
        if (reviewed.kind !== 'list') throw Error('turn_review_unavailable')
        if (!signal.aborted) setResult(reviewed)
      })
      .catch((error: unknown) => {
        if (!signal.aborted)
          setResult({
            error: error instanceof TeamRequestError ? error.message : 'turn_review_failed',
          })
      })
    return () => controller.abort()
  }, [endpoint, attempt])
  const dictionary = locale.startsWith('zh') ? zh : en
  const t: ReviewLabels['t'] = (key, values = {}) =>
    dictionary[key].replace(/\{(\w+)\}/g, (_, name: string) => values[name] ?? '')
  const source = useMemo<FileReviewSource | undefined>(() => {
    if (!result || !('files' in result) || !result.files.length) return undefined
    const { files, total } = result
    return {
      id: endpoint,
      summary: {
        turn: 1,
        total,
        added: 0,
        deleted: 0,
        files: files.map(({ binary, oversized, ...file }) => ({
          ...file,
          ...(binary && { binary }),
          ...(oversized && { oversized }),
        })),
      },
      async read(index, signal) {
        try {
          const detail = turnReviewResult.parse(
            await teamRequest(endpoint, 'POST', { index }, signal),
          )
          if (detail.kind !== 'file') throw Error('turn_review_unavailable')
          return detail.comparison
        } catch (error) {
          if (error instanceof TeamRequestError && error.status === 404) return null
          throw error
        }
      },
    }
  }, [endpoint, result])
  const environment = message.workingFiles?.environmentId
  return (
    <ContextDrawer compact={false} title={labels.title} close={close} padded>
      {!result ? (
        <p role="status">{t('diff.loading')}</p>
      ) : 'error' in result ? (
        <div role="status">
          <p>
            {result.error === 'node_offline'
              ? labels.offline
              : result.error === 'turn_review_unavailable'
                ? labels.unavailable
                : t('diff.error')}
          </p>
          {result.error !== 'turn_review_unavailable' && (
            <button type="button" onClick={() => retry((n) => n + 1)}>
              {t('presented.retry')}
            </button>
          )}
        </div>
      ) : source ? (
        <ReviewTab
          source={source}
          selected={selected}
          select={select}
          t={t}
          openFile={
            environment
              ? ({ path, display }) => {
                  close()
                  openWorkingFile({ environment, path, title: display })
                }
              : undefined
          }
        />
      ) : (
        <p>{labels.empty}</p>
      )}
      {source && source.summary.total > source.summary.files.length && <p>{labels.limit}</p>}
      <p>{labels.scope}</p>
    </ContextDrawer>
  )
}
