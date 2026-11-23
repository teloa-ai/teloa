import { useEffect, useRef, useState } from 'react'
import { FileText, Plus, Search } from 'lucide-react'
import { MaterialEditTarget } from './MaterialEditTarget.tsx'
import { ScopedMaterialLibrary } from './ScopedMaterialLibrary.tsx'
import { scopedLibraryLink, useMaterialRoute } from './scoped-route.ts'
import { authoringLink } from '../resource-drafts/links.ts'
import { useWorkChanges, type DirectoryOwner } from '../work/directory-data.ts'
import { TrackedFileSetup } from './TrackedFileSetup.tsx'
import { TrackedFileDetails } from './TrackedFileDetails.tsx'
import { teamRequest } from '../teams-client.ts'
import { checkedBody } from './checked-body.ts'
import type { MaterialDocument, MaterialVersion, TrackedMaterialState } from '@teloa/protocol'
import { useI18n } from '../i18n/provider.tsx'
import { RequestStatus, useBusinessRead } from '../business/read.tsx'
import { MarkdownPreview } from '../artifacts/knowledge-markdown.tsx'
import { DetailsMenu } from '../artifacts/DetailsMenu.tsx'
import { ArtifactPublicationDirectory } from '../artifacts/ArtifactPublicationDirectory.tsx'
import { publicationLink } from '../artifacts/publication-requests.ts'
import { MaterialEditor, type DraftMaterial } from './MaterialEditor.tsx'
import { MaterialAccess } from './MaterialAccess.tsx'
import { LibraryReaderHeader } from './LibraryReaderHeader.tsx'
import css from './ResourceManager.module.css'
import reader from './KnowledgeDocument.module.css'

const newMaterial = (): DraftMaterial => ({
  title: '',
  body: '',
  format: 'markdown',
  source: { kind: 'authored' },
})
const locationRef = () => {
  const query = new URLSearchParams(
    location.hash.startsWith('#materials?') ? location.hash.slice(11) : '',
  )
  const id = query.get('id') ?? '',
    n = query.get('version') ?? ''
  return { id, version: /^[1-9][0-9]{0,8}$/.test(n) ? Number(n) : 0 }
}
export default function MaterialLibrary({
  owner,
  onSessionRefresh,
}: {
  owner: DirectoryOwner
  onSessionRefresh: () => void
}) {
  const route = useMaterialRoute()
  const { t } = useI18n()
  if (route.get('view') === 'publications') {
    const employee = route.get('employee'),
      team = route.get('team')
    if (employee === '') return <RequestStatus error={t('library.sourceReadFailed')} />
    return (
      <section className={css.page}>
        <div className={css.resourceContent}>
          {(!employee || team) && (
            <a href={team ? scopedLibraryLink(team, employee) : '#materials'}>
              {t('library.back')}
            </a>
          )}
          <ArtifactPublicationDirectory
            key={owner.sessionId + '/' + employee}
            owner={owner}
            employee={employee}
            team={team}
            selected={route.get('id')}
            onSessionRefresh={onSessionRefresh}
          />
        </div>
      </section>
    )
  }
  if (route.has('team') || route.has('employee')) {
    const team = route.get('team'),
      employee = route.get('employee')
    if (
      !team ||
      (!employee && route.get('view') !== 'team') ||
      (!employee && route.has('employee'))
    )
      return <RequestStatus error={t('library.sourceReadFailed')} />
    return (
      <ScopedMaterialLibrary
        key={team + '/' + employee}
        owner={owner}
        onSessionRefresh={onSessionRefresh}
        team={team}
        employee={employee}
        task={route.get('task')}
        documentId={route.get('id') ?? ''}
        version={Number(route.get('version') ?? 0)}
      />
    )
  }
  return <OwnerMaterialLibrary owner={owner} onSessionRefresh={onSessionRefresh} />
}
function OwnerMaterialLibrary({
  owner,
  onSessionRefresh,
}: {
  owner: DirectoryOwner
  onSessionRefresh: () => void
}) {
  const { t, dateTime } = useI18n()
  const [selected, setSelected] = useState(locationRef),
    [draft, setDraft] = useState<DraftMaterial | null>(null)
  const events = useWorkChanges(owner, null, onSessionRefresh)
  const isTracking = () => location.hash === '#materials?view=track'
  const [tracking, setTracking] = useState(isTracking)
  const sourceControls = useRef<HTMLDivElement>(null)
  const [localRevision, setRevision] = useState(0),
    [error, setError] = useState(''),
    [query, setQuery] = useState(''),
    [cursors, setCursors] = useState<(string | null)[]>([null])
  const revision = events.revision + localRevision
  const [historyPage, setHistoryPage] = useState<{ id: string; before: (number | null)[] }>({
    id: '',
    before: [null],
  })
  const file = useRef<HTMLInputElement>(null),
    search = useRef<HTMLInputElement>(null),
    readFileGeneration = useRef(0)
  useEffect(() => {
    const changed = () => {
      setSelected(locationRef())
      setDraft(null)
      setTracking(isTracking())
    }
    window.addEventListener('hashchange', changed)
    return () => {
      window.removeEventListener('hashchange', changed)
      readFileGeneration.current++
    }
  }, [])
  const before = cursors.at(-1),
    params = new URLSearchParams()
  if (before) params.set('before', before)
  if (query.trim()) params.set('q', query.trim())
  const list = useBusinessRead<{ items: MaterialDocument[]; next: string | null }>(
    '/api/materials' + (params.size ? '?' + params : ''),
    revision,
    true,
  )
  const base = selected.id
    ? '/api/materials/' + encodeURIComponent(selected.id) + '/versions'
    : null
  const history = historyPage.id === selected.id ? historyPage.before : [null],
    older = history.at(-1)
  const versions = useBusinessRead<{
    source: MaterialDocument['source']
    head: number
    versions: MaterialVersion[]
    next: number | null
  }>(base && older ? base + '?before=' + older : base, revision, true)
  const requested = selected.version || versions.data?.head
  const version = useBusinessRead<MaterialVersion & { body: string; packageVersion?: string }>(
    base && requested ? base + '/' + requested : null,
    revision,
    true,
  )
  const body = version.data && checkedBody(version.data) ? version.data : null
  const tracked = versions.data?.source.kind === 'tracked-markdown'
  const fileState = useBusinessRead<TrackedMaterialState>(
    tracked ? '/api/materials/' + selected.id + '/file-source' : null,
    revision,
    true,
  )
  function editBody(copy = false) {
    if (!body) return
    setDraft({
      title: body.title,
      body: body.body,
      format: body.format,
      source: { kind: 'authored' },
      ...(copy ? {} : { documentId: body.documentId, version: body.version }),
    })
  }
  const open = (id: string, n: number) => {
    setTracking(false)
    setDraft(null)
    setError('')
    setSelected({ id, version: n })
    readFileGeneration.current++
    location.hash = id
      ? 'materials?' + new URLSearchParams({ id, version: String(n) })
      : 'materials'
  }
  const back = () => {
    open('', 0)
    requestAnimationFrame(() => search.current?.focus())
  }
  async function importFile(item: File) {
    const seq = ++readFileGeneration.current
    try {
      if (!/\.(md|txt)$/i.test(item.name) || item.size > 512000)
        throw new Error(t('material.importError'))
      const body = new TextDecoder('utf-8', { fatal: true, ignoreBOM: true }).decode(
        await item.arrayBuffer(),
      )
      if (seq === readFileGeneration.current) {
        setError('')
        setTracking(false)
        setDraft({
          title: item.name,
          body,
          format: /\.md$/i.test(item.name) ? 'markdown' : 'text',
          source: { kind: 'file-import', name: item.name },
        })
      }
    } catch {
      if (seq === readFileGeneration.current) setError(t('material.importError'))
    }
  }
  const reading = !!selected.id || !!draft || tracking
  return (
    <section
      className={css.page}
      data-reading={reading ? 'true' : undefined}
      data-mobile-detail={reading ? 'open' : 'directory'}
      aria-label={t('library.title')}
    >
      <h1 className={css.srOnly}>{t('library.title')}</h1>
      <div className={css.workspace}>
        <div className={css.directoryColumn}>
          <div className={css.libraryToolbar}>
            <a href={authoringLink(null, 'library')}>{t('resourceDraft.create')}</a>
            <a href={publicationLink()}>{t('library.publications')}</a>
            <label data-teloa-field-shell className={css.librarySearch}>
              <Search size={16} />
              <input
                ref={search}
                type="search"
                aria-label={t('library.search')}
                value={query}
                placeholder={t('library.search')}
                onChange={(e) => {
                  setQuery(e.target.value)
                  setCursors([null])
                }}
              />
            </label>
            <DetailsMenu className={css.addMenu} resetKey={String(reading)} closeOnSelect>
              <summary aria-label={t('library.add')}>
                <Plus size={16} />
              </summary>
              <div>
                <button
                  type="button"
                  onClick={() => {
                    setError('')
                    setTracking(false)
                    setDraft(newMaterial())
                  }}
                >
                  <FileText size={16} />
                  {t('material.write')}
                </button>
                <button type="button" onClick={() => file.current?.click()}>
                  {t('material.import')}
                </button>
                <button
                  type="button"
                  onClick={() => {
                    setDraft(null)
                    setError('')
                    location.hash = 'materials?view=track'
                    setTracking(true)
                  }}
                >
                  <FileText size={16} />
                  {t('knowledge.local.track')}
                </button>
              </div>
            </DetailsMenu>
            <input
              type="file"
              accept=".md,.txt"
              hidden
              ref={file}
              onChange={(e) => {
                const picked = e.target.files?.[0]
                e.target.value = ''
                if (picked) void importFile(picked)
              }}
            />
          </div>
        </div>
        <div className={css.mainColumn}>
          <div className={css.resourceContent}>
            {error && <p role="alert">{error}</p>}
            {tracking ? (
              <TrackedFileSetup
                session={owner.sessionId}
                revision={revision}
                cancel={back}
                finish={(id, n) => {
                  setRevision((r) => r + 1)
                  open(id, n)
                }}
              />
            ) : draft ? (
              <MaterialEditor
                key={draft.documentId ?? draft.source.kind}
                initial={draft}
                cancel={() => {
                  setDraft(null)
                  if (!selected.id) back()
                }}
                finish={(id, n) => {
                  setRevision((r) => r + 1)
                  open(id, n)
                }}
              />
            ) : selected.id ? (
              <section className={reader.document} data-library-reader>
                <LibraryReaderHeader
                  title={body?.title ?? t('library.loading')}
                  navigation={<button onClick={back}>{t('library.back')}</button>}
                >
                  {body?.packageVersion && versions.data && versions.data.head !== body.version && (
                    <button
                      onClick={() =>
                        void teamRequest('/api/materials/' + body.documentId + '/head', 'PUT', {
                          expectedHead: versions.data!.head,
                          version: body.version,
                        }).then(
                          () => setRevision((r) => r + 1),
                          (e: Error) => setError(e.message),
                        )
                      }
                    >
                      {t('material.adoptEdition', { version: body.packageVersion })}
                    </button>
                  )}
                  {body && versions.data?.head === body.version && (!tracked || fileState.data) && (
                    <MaterialEditTarget
                      edition={body}
                      editOriginal={() =>
                        fileState.data?.active ? sourceControls.current?.focus() : editBody()
                      }
                    />
                  )}
                </LibraryReaderHeader>
                {versions.data && (
                  <label>
                    {t('material.version')}
                    <select
                      aria-label={t('material.version')}
                      value={requested ?? ''}
                      onChange={(e) => open(selected.id, Number(e.target.value))}
                    >
                      {requested &&
                        !versions.data.versions.some((v) => v.version === requested) && (
                          <option value={requested}>v{requested}</option>
                        )}
                      {versions.data.versions.map((v) => (
                        <option key={v.version} value={v.version}>
                          v{v.version} · {v.title}
                        </option>
                      ))}
                    </select>
                  </label>
                )}
                {history.length > 1 && (
                  <button
                    onClick={() =>
                      setHistoryPage({ id: selected.id, before: history.slice(0, -1) })
                    }
                  >
                    {t('library.back')}
                  </button>
                )}
                {versions.data?.next && (
                  <button
                    onClick={() =>
                      setHistoryPage({ id: selected.id, before: [...history, versions.data!.next] })
                    }
                  >
                    {t('plan.directory.more')}
                  </button>
                )}
                {body ? (
                  <div className={reader.body}>
                    <main className={reader.canvas}>
                      {body.format === 'markdown' ? (
                        <MarkdownPreview markdown={body.body} images={false} />
                      ) : (
                        <pre>{body.body}</pre>
                      )}
                      <p>
                        {versions.data?.source.kind === 'file-import'
                          ? versions.data.source.name
                          : versions.data?.source.kind === 'package'
                            ? versions.data.source.source + '/' + versions.data.source.key
                            : tracked
                              ? t('knowledge.local.track')
                              : t('material.write')}{' '}
                        · SHA-256 {body.digest}
                      </p>
                      {tracked && (
                        <div tabIndex={-1} ref={sourceControls}>
                          {fileState.data ? (
                            <TrackedFileDetails
                              key={body.documentId}
                              documentId={body.documentId}
                              source={fileState.data}
                              latest={body.version === fileState.data.head}
                              edit={() => editBody()}
                              copy={() => editBody(true)}
                              refresh={() => setRevision((r) => r + 1)}
                            />
                          ) : (
                            <RequestStatus error={fileState.error} />
                          )}
                        </div>
                      )}
                      <MaterialAccess
                        version={body}
                        followSource={tracked && fileState.data?.active === true}
                        onChange={() => setRevision((r) => r + 1)}
                      />
                    </main>
                  </div>
                ) : (
                  <RequestStatus
                    error={
                      versions.error ??
                      version.error ??
                      (version.data ? t('library.sourceReadFailed') : undefined)
                    }
                  />
                )}
              </section>
            ) : list.data ? (
              <>
                <h2>{t('library.mine')}</h2>
                <div className={css.tableScroll}>
                  <table className={css.fileTable} aria-label={t('library.views')}>
                    <thead>
                      <tr>
                        <th scope="col">{t('library.name')}</th>
                        <th scope="col">{t('material.version')}</th>
                        <th scope="col">{t('material.updated')}</th>
                      </tr>
                    </thead>
                    <tbody>
                      {list.data.items.map((d) => (
                        <tr key={d.id}>
                          <td>
                            <button onClick={() => open(d.id, d.latest.version)}>
                              <FileText size={16} />
                              {d.latest.title}
                            </button>
                          </td>
                          <td>v{d.latest.version}</td>
                          <td>{dateTime(d.latest.createdAt)}</td>
                        </tr>
                      ))}
                    </tbody>
                  </table>
                </div>
                {!list.data.items.length && <p>{t('library.empty')}</p>}
                {cursors.length > 1 && (
                  <button onClick={() => setCursors((p) => p.slice(0, -1))}>
                    {t('library.back')}
                  </button>
                )}
                {list.data.next && (
                  <button onClick={() => setCursors((p) => [...p, list.data!.next])}>
                    {t('plan.directory.more')}
                  </button>
                )}
              </>
            ) : (
              <RequestStatus error={list.error} />
            )}
          </div>
        </div>
      </div>
    </section>
  )
}
