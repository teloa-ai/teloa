import { useCallback, useRef, useState } from 'react'
import { canonicalJson } from '@teloa/protocol'
import type {
  DeploymentSession,
  PublicationFile,
  PublicationPage,
  PublicationPreview,
  PublicationSelection,
  PublicationSource,
  PublicationTarget,
} from '@teloa/protocol'
import { ContextDrawer } from '../ContextDrawer.tsx'
import { type DirectoryOwner, useWorkChanges } from '../work/directory-data.ts'
import { RequestStatus, useBusinessRead } from '../business/read.tsx'
import { useI18n } from '../i18n/provider.tsx'
import { teamRequest } from '../teams-client.ts'
import { useMousePress } from '../use-mouse-press.ts'
import { originId, publicationLink, usePublicationRequests } from './publication-requests.ts'
import { MarkdownPreview } from './knowledge-markdown.tsx'
import { PublicationRecovery } from './PublicationRecovery.tsx'
import { PublishedCopy } from './PublishedCopy.tsx'
import css from './ArtifactPublicationPanel.module.css'

export function ArtifactPublicationPanel({
  source,
  title,
  version,
  files = [],
  fields = {},
}: {
  source: PublicationSource
  title: string
  version: number
  files?: PublicationFile[]
  fields?: Record<string, string>
}) {
  const { t } = useI18n(),
    session = useBusinessRead<DeploymentSession>('/api/session'),
    targets = useBusinessRead<{ items: (PublicationTarget & { name: string })[] }>(
      '/api/publications/targets',
    )
  const requests = usePublicationRequests(session.data),
    busy = useRef(false)
  const [kind, setKind] = useState<PublicationTarget['kind']>('team'),
    [id, setId] = useState(''),
    [attachments, setAttachments] = useState<string[]>([]),
    [keys, setKeys] = useState<string[]>([]),
    [review, setReview] = useState<{
      input: PublicationSelection
      preview: PublicationPreview
    } | null>(null),
    [working, setWorking] = useState(false),
    [error, setError] = useState(''),
    [receipt, setReceipt] = useState('')
  const pending = requests.pending.find(
    (p) =>
      p.kind === 'publish' &&
      p.command.source.kind === source.kind &&
      originId(p.command.source) === originId(source),
  )
  const toggle = (selected: string[], key: string) =>
    selected.includes(key) ? selected.filter((x) => x !== key) : [...selected, key]
  async function perform(fn: () => Promise<void>) {
    if (busy.current) return
    busy.current = true
    setWorking(true)
    setError('')
    try {
      await fn()
    } catch (e) {
      setError((e as Error).message)
    } finally {
      busy.current = false
      setWorking(false)
    }
  }
  const check = () =>
    perform(async () => {
      const input = { source, target: { kind, id }, fields: keys, attachments }
      const preview = await teamRequest<PublicationPreview>(
        '/api/publications/preview',
        'POST',
        input,
      )
      setReview({ input, preview })
    })
  const publish = () =>
    perform(async () => {
      if (pending || !review) return
      const request = {
        kind: 'publish' as const,
        command: {
          ...review.input,
          requestId: crypto.randomUUID(),
          digest: review.preview.digest,
        },
      }
      const result = await requests.run(request)
      setReceipt(result)
      setReview(null)
    })
  if (session.data?.status !== 'signed-in' || !targets.data)
    return <RequestStatus error={session.error ?? targets.error} />
  return (
    <div className={css.panel}>
      {error && !pending && <p role="alert">{error}</p>}
      {pending ? (
        <section className={css.notice}>
          {pending.kind === 'publish' && (
            <>
              <h3>
                {canonicalJson(pending.command.source) === canonicalJson(source)
                  ? title + ' · v' + version
                  : pending.command.source.kind === 'report'
                    ? 'v' + pending.command.source.version
                    : pending.command.source.kind === 'record'
                      ? pending.command.source.factId
                      : pending.command.source.fileId}
              </h3>
              <p>
                {targets.data.items.find((target) => target.id === pending.command.target.id)
                  ?.name ?? pending.command.target.id}
              </p>
            </>
          )}
          <p>{t('artifact.publication.pending')}</p>
          <PublicationRecovery
            key={pending.command.requestId}
            item={pending}
            requests={requests}
            disabled={working}
            onResolved={(id) => {
              setReceipt(id)
              setReview(null)
              setError('')
            }}
          />
        </section>
      ) : receipt ? (
        <section className={css.copy}>
          <h3>{t('artifact.publication.success')}</h3>
          <button
            type="button"
            onClick={() => {
              setReceipt('')
              setId('')
              setKeys([])
              setAttachments([])
            }}
          >
            {t('artifact.publication.new')}
          </button>
        </section>
      ) : (
        <section className={css.form}>
          <h3>{t('artifact.publication.new')}</h3>
          <p>
            {review?.preview.title ?? title} · v{version}
          </p>
          {review ? (
            <section className={css.review}>
              <h4>{t('artifact.publication.reviewTitle')}</h4>
              <p>
                {review.preview.targetName} · {t('artifact.publication.sourceVersion', { version })}
              </p>
              <div className={css.content}>
                {review.preview.content.body && (
                  <MarkdownPreview markdown={review.preview.content.body} images={false} />
                )}
                <dl>
                  {Object.entries(review.preview.content.fields).map(([k, v]) => (
                    <div key={k}>
                      <dt>{fields[k] ?? k}</dt>
                      <dd>{typeof v === 'string' ? v : JSON.stringify(v)}</dd>
                    </div>
                  ))}
                </dl>
                <ul>
                  {review.preview.content.files.map((f) => (
                    <li key={f.id}>
                      {f.title} · {f.bytes} B · SHA-256 {f.digest}
                    </li>
                  ))}
                </ul>
              </div>
              <p>{t('artifact.publication.effect')}</p>
              <div className={css.actions}>
                <button
                  type="button"
                  disabled={working || !requests.ready}
                  onClick={() => void publish()}
                >
                  {t('artifact.publication.publish')}
                </button>
                <button type="button" disabled={working} onClick={() => setReview(null)}>
                  {t('artifact.publication.back')}
                </button>
              </div>
            </section>
          ) : (
            <>
              <fieldset disabled={working} className={css.fields}>
                <label>
                  {t('artifact.publication.kind')}
                  <select
                    aria-label={t('artifact.publication.kind')}
                    value={kind}
                    onChange={(e) => {
                      setKind(e.target.value as PublicationTarget['kind'])
                      setId('')
                    }}
                  >
                    <option value="team">{t('artifact.publication.team')}</option>
                    <option value="project">{t('artifact.publication.project')}</option>
                  </select>
                </label>
                <label>
                  {t(
                    kind === 'team'
                      ? 'artifact.publication.scope'
                      : 'artifact.publication.projectLabel',
                  )}
                  <select
                    aria-label={t(
                      kind === 'team'
                        ? 'artifact.publication.scope'
                        : 'artifact.publication.projectLabel',
                    )}
                    value={id}
                    onChange={(e) => setId(e.target.value)}
                  >
                    <option value="">{t('artifact.publication.choose')}</option>
                    {targets.data.items
                      .filter((a) => a.kind === kind)
                      .map((a) => (
                        <option value={a.id} key={a.id}>
                          {a.name}
                        </option>
                      ))}
                  </select>
                </label>
                {Object.entries(fields).map(([k, label]) => (
                  <label key={k} className={css.check}>
                    <input
                      type="checkbox"
                      checked={keys.includes(k)}
                      onChange={() => setKeys(toggle(keys, k))}
                    />
                    {label}
                  </label>
                ))}
                {files.map((f) => (
                  <label key={f.id} className={css.check}>
                    <input
                      type="checkbox"
                      checked={attachments.includes(f.id)}
                      onChange={() => setAttachments(toggle(attachments, f.id))}
                    />
                    {f.title}
                  </label>
                ))}
              </fieldset>
              <button
                type="button"
                disabled={
                  working || !requests.ready || !id || (source.kind === 'record' && !keys.length)
                }
                onClick={() => void check()}
              >
                {t('artifact.publication.review')}
              </button>
            </>
          )}
        </section>
      )}
      <SourcePublicationHistory owner={session.data} source={source} receipt={receipt} />
    </div>
  )
}

function SourcePublicationHistory({
  owner,
  source,
  receipt,
}: {
  owner: DirectoryOwner
  source: PublicationSource
  receipt: string
}) {
  const { t } = useI18n()
  const mouse = useMousePress()
  const [identityRevision, setIdentityRevision] = useState(0)
  const clear = useCallback(() => setIdentityRevision((n) => n + 1), [])
  const { revision, refresh } = useWorkChanges(owner, null, clear)
  const [opened, setOpened] = useState(''),
    [before, setBefore] = useState<string[]>([])
  const query = new URLSearchParams({ source: source.kind, origin: originId(source) })
  if (before.length) query.set('before', before.at(-1)!)
  const rows = useBusinessRead<PublicationPage>(
    '/api/publications?' + query,
    revision + identityRevision,
  )
  // The receipt and its directory row refer to one copy. Keep the same button while the row loads.
  const copies = new Map<string, PublicationPage['items'][number] | undefined>()
  if (receipt) copies.set(receipt, undefined)
  for (const row of rows.data?.items ?? []) copies.set(row.id, row)
  return (
    <section className={css.directory}>
      <header>
        <h3>{t('artifact.publication.directory')}</h3>
        <a href={publicationLink()}>{t('library.publications')}</a>
      </header>
      {Array.from(copies, ([id, row]) => (
        <article key={id} className={css.copy}>
          {row && (
            <>
              <h4>{row.title}</h4>
              <p>
                v{row.version} · {row.targetName}
                {row.withdrawnAt && ' · ' + t('artifact.publication.withdrawn')}
              </p>
            </>
          )}
          <button type="button" {...mouse} onClick={() => setOpened(id)}>
            {t('artifact.publication.open')}
          </button>
        </article>
      ))}
      {rows.data ? (
        <>
          {!copies.size && <p>{t('artifact.publication.empty')}</p>}
          {!!before.length && (
            <button type="button" onClick={() => setBefore((p) => p.slice(0, -1))}>
              {t('library.back')}
            </button>
          )}
          {rows.data.next && (
            <button type="button" onClick={() => setBefore((p) => [...p, rows.data!.next!])}>
              {t('artifact.publication.more')}
            </button>
          )}
        </>
      ) : (
        <RequestStatus error={rows.error} />
      )}
      {opened && (
        <ContextDrawer title={t('artifact.publication.open')} close={() => setOpened('')}>
          <PublishedCopy
            key={opened}
            id={opened}
            owner={owner}
            employee={null}
            revision={revision + identityRevision}
            refresh={refresh}
          />
        </ContextDrawer>
      )}
    </section>
  )
}
