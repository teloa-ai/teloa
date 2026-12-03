import { useEffect, useRef, useState } from 'react'
import type { BackgroundCommand, BackgroundStatus, DeploymentSession } from '@teloa/protocol'
import { Pause, Play } from 'lucide-react'
import { useI18n } from '../i18n/provider.tsx'
import { observeWorkbench } from '../feeds/shared-events.ts'
import { useBusinessRead, usePollAfterRead } from '../business/read.tsx'
import { teamRequest, TeamRequestError } from '../teams-client.ts'
import css from '../WorkbenchFrame.module.css'

/** One owner switch covers new admissions; pending external work keeps its independently observed status. */
export default function BackgroundControl({
  owner,
}: {
  owner: Extract<DeploymentSession, { status: 'signed-in' }>
}) {
  const { t } = useI18n(),
    [revision, setRevision] = useState(0),
    [busy, setBusy] = useState(false),
    [failure, setFailure] = useState('')
  const command = useRef<BackgroundCommand>()
  const path = '/api/background-control'
  const status = useBusinessRead<BackgroundStatus>(path, revision, true)
  const { data, error } = status
  const refresh = () => setRevision((current) => current + 1)
  const inFlight = data ? data.modelCalls + data.applications + data.sourceReads : 0
  useEffect(() => {
    const feed = observeWorkbench(owner, {
      snapshot: refresh,
      refresh,
      clear: refresh,
      notice: (n) => {
        if (n.type === 'reset' || (n.type === 'change' && n.change.kind === 'backgroundChanged'))
          refresh()
      },
    })
    return () => feed.close()
  }, [owner])
  usePollAfterRead(status, revision, !!data?.paused && inFlight > 0, 1500, setRevision)
  async function toggle() {
    if (!data || busy) return
    const pending = command.current ?? {
      requestId: crypto.randomUUID(),
      expectedVersion: data.version,
      action: data.paused ? 'resume' : 'pause',
      reason: '',
    }
    command.current = pending
    setBusy(true)
    setFailure('')
    try {
      await teamRequest(path, 'POST', pending)
      command.current = undefined
    } catch (e) {
      if (e instanceof TeamRequestError && e.status < 500) command.current = undefined
      setFailure(t('background.changeFailed'))
    } finally {
      setBusy(false)
      refresh()
    }
  }
  const actionLabel =
    command.current && failure
      ? t('task.directory.retry')
      : t(data?.paused ? 'background.resume' : 'background.pause')
  return (
    <div className={css.backgroundControl}>
      {data?.paused && (
        <span role="status">
          {inFlight ? t('background.stopping', { count: inFlight }) : t('background.paused')}
          {data.needsReview ? ' · ' + t('background.review', { count: data.needsReview }) : ''}
        </span>
      )}
      {failure || error ? (
        <span role="alert">{failure || t('background.changeFailed')}</span>
      ) : null}
      <button
        type="button"
        className={css.hubTab}
        aria-label={actionLabel}
        title={actionLabel}
        disabled={!data || busy}
        onClick={() => void toggle()}
      >
        {data?.paused ? <Play size={14} /> : <Pause size={14} />}
        <span>{actionLabel}</span>
      </button>
    </div>
  )
}
