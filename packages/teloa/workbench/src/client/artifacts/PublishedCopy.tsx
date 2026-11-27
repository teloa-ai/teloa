import { useRef, useState } from 'react'
import type { DeploymentSession, PublicationDetail } from '@teloa/protocol'
import { RequestStatus, scopePath, useBusinessRead } from '../business/read.tsx'
import { useI18n } from '../i18n/provider.tsx'
import { usePublicationRequests } from './publication-requests.ts'
import { useMousePress } from '../use-mouse-press.ts'
import { PublishedContent } from './PublishedContent.tsx'
import { PublicationRecovery } from './PublicationRecovery.tsx'
import css from './ArtifactPublicationPanel.module.css'

export function PublishedCopy({
  id,
  employee,
  owner,
  revision,
  refresh,
}: {
  id: string
  employee: string | null
  owner: DeploymentSession
  revision: number
  refresh: () => void
}) {
  const { t, dateTime } = useI18n()
  const base = '/api/publications/' + encodeURIComponent(id)
  const detail = useBusinessRead<PublicationDetail>(scopePath(base, employee), revision, !employee)
  const requests = usePublicationRequests(employee ? undefined : owner)
  const [file, setFile] = useState(''),
    [confirm, setConfirm] = useState(false)
  const [working, setWorking] = useState(false),
    [error, setError] = useState('')
  const busy = useRef(false)
  const mouse = useMousePress()
  const value = detail.data
  const pending = requests.pending.find((r) => r.kind === 'withdraw' && r.id === id)
  if (!value) return <RequestStatus error={detail.error} />
  const { content, digest } = value
  const checking = detail.revision !== revision
  async function withdraw() {
    if (employee || busy.current || !confirm || pending) return
    busy.current = true
    setError('')
    setWorking(true)
    try {
      await requests.run({
        kind: 'withdraw',
        id,
        command: { requestId: crypto.randomUUID(), digest, reason: '' },
      })
      setConfirm(false)
      refresh()
    } catch (e) {
      setError((e as Error).message)
    } finally {
      busy.current = false
      setWorking(false)
    }
  }
  const filePath = (key: string) => scopePath(base + '/files/' + encodeURIComponent(key), employee)
  return (
    <article className={css.panel} data-published-copy={id}>
      {checking ? (
        <RequestStatus />
      ) : (
        <>
          <header>
            <h3>{value.title}</h3>
            <p>
              {t('artifact.publication.sourceVersion', { version: value.version })} ·{' '}
              {value.targetName} · {dateTime(new Date(value.publishedAt))}
            </p>
          </header>
          {content ? (
            <PublishedContent content={content} file={file} setFile={setFile} filePath={filePath} />
          ) : (
            <p role="status">
              {t('artifact.publication.withdrawn')} ·{' '}
              {value.withdrawnAt && dateTime(new Date(value.withdrawnAt))}
              {value.withdrawalReason && ' · ' + value.withdrawalReason}
            </p>
          )}
        </>
      )}
      {error && !pending && <p role="alert">{error}</p>}
      {pending ? (
        <section className={css.notice}>
          <p>{t('artifact.directory.withdrawPending')}</p>
          <PublicationRecovery
            key={pending.command.requestId}
            item={pending}
            requests={requests}
            disabled={working}
            onResolved={() => {
              setConfirm(false)
              setError('')
              refresh()
            }}
          />
        </section>
      ) : (
        !employee &&
        content &&
        (confirm ? (
          <section className={css.notice}>
            <p>{t('artifact.publication.withdrawInfo')}</p>
            <div className={css.actions}>
              <button type="button" disabled={working} onClick={() => setConfirm(false)}>
                {t('market.common.cancel')}
              </button>
              <button type="button" {...mouse} disabled={working} onClick={() => void withdraw()}>
                {t('artifact.publication.withdrawConfirm')}
              </button>
            </div>
          </section>
        ) : (
          <button type="button" {...mouse} onClick={() => setConfirm(true)}>
            {t('artifact.publication.withdraw')}
          </button>
        ))
      )}
    </article>
  )
}
