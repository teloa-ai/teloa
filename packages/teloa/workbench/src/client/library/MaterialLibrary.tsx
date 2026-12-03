import { ResourceMessageDrawer } from './ResourceMessageDrawer.tsx'
import { ResourceUsage } from './ResourceUsage.tsx'
import { useEffect, useRef, useState } from 'react'
import { FileText, Info, MoreHorizontal, Plus, Search, Star, X } from 'lucide-react'
import { MaterialEditTarget } from './MaterialEditTarget.tsx'
import { LibraryCopyDocument, MaterialCopySource } from './LibraryCopyDocument.tsx'
import { ScopedMaterialLibrary } from './ScopedMaterialLibrary.tsx'
import { scopedLibraryLink, showMaterialInfo, useMaterialRoute } from './scoped-route.ts'
import { useMousePress } from '../use-mouse-press.ts'
import { authoringLink } from '../resource-drafts/links.ts'
import { useWorkChanges, type DirectoryOwner } from '../work/directory-data.ts'
import { TrackedFileSetup } from './TrackedFileSetup.tsx'
import { TrackedFileDetails } from './TrackedFileDetails.tsx'
import { teamRequest } from '../teams-client.ts'
import { matchesMaterialHistory, verifiedEdition } from './checked-body.ts'
import {
  libraryView,
  type LibraryDirectory,
  type LibraryItem,
  type LibraryView,
  type MaterialHistoryPage,
  type MaterialVersion,
  type TrackedMaterialState,
} from '@teloa/protocol'
import { useI18n } from '../i18n/provider.tsx'
import { RequestStatus, useBusinessRead } from '../business/read.tsx'
import { MarkdownPreview } from '../artifacts/knowledge-markdown.tsx'
import { DetailsMenu } from '../artifacts/DetailsMenu.tsx'
import { ArrowLeft } from 'lucide-react'
import { ArtifactPublicationDirectory } from '../artifacts/ArtifactPublicationDirectory.tsx'
import { MaterialEditor, type DraftMaterial } from './MaterialEditor.tsx'
import { MaterialAccess } from './MaterialAccess.tsx'
import { LibraryReaderHeader } from './LibraryReaderHeader.tsx'
import { LibraryViews, LibraryList } from './LibraryList.tsx'
import { RetrievalManagement } from './retrieval/RetrievalManagement.tsx'
import { EmployeeMaterialRegistration } from './retrieval/EmployeeMaterialRegistration.tsx'
import { LibraryFileTree } from './LibraryFileTree.tsx'
import { LibraryFolderEditor, type FolderEdit } from './LibraryFolderEditor.tsx'
import { useWorkbenchWrite } from '../use-workbench-write.ts'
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
      <section className={css.publicationViewport}>
        <div className={css.publicationPage}>
          {(!employee || team) && (
            <a
              className={css.publicationBack}
              href={team ? scopedLibraryLink(team, employee) : '#materials'}
            >
              <ArrowLeft size={14} aria-hidden="true" />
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
  const linkedVersion = route.get('version')
  if (route.has('id') && linkedVersion !== null && !/^[1-9][0-9]{0,8}$/.test(linkedVersion))
    return <RequestStatus error={t('library.sourceReadFailed')} />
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
        passage={route.get('passage')}
        digest={route.get('digest')}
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
  const { t } = useI18n()
  const route = useMaterialRoute()
  const view = libraryView.safeParse(route.get('view')).data ?? 'recent'
  const folder = view === 'space' ? route.get('folder') : null
  const write = useWorkbenchWrite(owner.sessionId, 'material-library')
  const [editFolder, setEditFolder] = useState<FolderEdit | null>(null)
  const [selected, setSelected] = useState(locationRef),
    [draft, setDraft] = useState<DraftMaterial | null>(null)
  const [inspectSearch, setInspectSearch] = useState(false)
  const [employeeActionSlot, setEmployeeActionSlot] = useState<HTMLSpanElement | null>(null)
  const events = useWorkChanges(owner, null, onSessionRefresh)
  const isTracking = () => location.hash === '#materials?view=track'
  const [tracking, setTracking] = useState(isTracking)
  const sourceControls = useRef<HTMLDivElement>(null)
  const [localRevision, setRevision] = useState(0),
    [error, setError] = useState(''),
    [query, setQuery] = useState(() => route.get('q') ?? '')
  const refresh = () => setRevision((r) => r + 1)
  const addToggle = useRef<HTMLElement>(null)
  const listKey = JSON.stringify([view, folder, query])
  const [paging, setPaging] = useState<{ key: string; values: (string | null)[] }>({
    key: listKey,
    values: [null],
  })
  const cursors = paging.key === listKey ? paging.values : [null]
  const [visitRetry, setVisitRetry] = useState(0),
    [visitError, setVisitError] = useState('')
  const lastVisit = useRef<{ key: string; requestId: string; sent: boolean } | null>(null)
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
      setQuery(new URLSearchParams(location.hash.split('?')[1]).get('q') ?? '')
      setTracking(isTracking())
      setEditFolder(null)
    }
    window.addEventListener('hashchange', changed)
    return () => {
      window.removeEventListener('hashchange', changed)
      readFileGeneration.current++
    }
  }, [])
  const before = cursors.at(-1),
    params = new URLSearchParams({ view })
  if (before) params.set('cursor', before)
  if (folder) params.set('folder', folder)
  if (query.trim()) params.set('q', query.trim())
  const list = useBusinessRead<{ items: LibraryItem[]; next: string | null }>(
    '/api/material-library/items?' + params,
    revision,
    true,
  )
  const directory = useBusinessRead<LibraryDirectory>('/api/material-library', revision, true)
  const entry = useBusinessRead<Pick<LibraryItem, 'folder' | 'favorite'>>(
    selected.id ? '/api/material-library/items/' + encodeURIComponent(selected.id) : null,
    revision,
    true,
  )
  const base = selected.id
    ? '/api/materials/' + encodeURIComponent(selected.id) + '/versions'
    : null
  const history = historyPage.id === selected.id ? historyPage.before : [null],
    older = history.at(-1)
  const historyRead = useBusinessRead<MaterialHistoryPage>(
    base && older ? base + '?before=' + older : base,
    revision,
    true,
  )
  const versions =
    historyRead.data && !matchesMaterialHistory(historyRead.data, selected.id)
      ? { data: undefined, error: t('library.sourceReadFailed') }
      : historyRead
  const requested = selected.version || versions.data?.head
  const version = useBusinessRead<MaterialVersion & { body: string; packageVersion?: string }>(
    base && requested ? base + '/' + requested : null,
    revision,
    true,
  )
  const candidate = requested ? verifiedEdition(version.data, selected.id, requested) : undefined
  const listed = versions.data?.versions.find((row) => row.version === requested)
  const edition = !listed || listed.digest === candidate?.digest ? candidate : undefined
  const body = versions.data && edition
  const infoButton = useRef<HTMLButtonElement>(null)
  const infoPress = useMousePress()
  const showInfo = !!body && route.get('info') === '1'
  useEffect(() => {
    if (!showInfo) return
    function escape(event: KeyboardEvent) {
      if (
        event.key !== 'Escape' ||
        event.defaultPrevented ||
        document.querySelector('dialog:modal')
      )
        return
      event.preventDefault()
      showMaterialInfo(false)
      infoButton.current?.focus()
    }
    document.addEventListener('keydown', escape)
    return () => document.removeEventListener('keydown', escape)
  }, [showInfo])
  const readId = body?.documentId,
    readVersion = body?.version
  useEffect(() => {
    setVisitError('')
    if (!readId || !readVersion) {
      if (!selected.id) lastVisit.current = null
      return
    }
    const key = [owner.sessionId, readId, readVersion].join('/')
    const visit =
      lastVisit.current?.key === key
        ? lastVisit.current
        : { key, requestId: crypto.randomUUID(), sent: false }
    lastVisit.current = visit
    if (visit.sent) return
    let active = true
    void teamRequest('/api/material-library/items/' + readId + '/visits', 'POST', {
      requestId: visit.requestId,
      version: readVersion,
    }).then(
      () => {
        visit.sent = true
        if (active) setRevision((r) => r + 1)
      },
      (e: Error) => {
        if (active) setVisitError(e.message)
      },
    )
    return () => {
      active = false
    }
  }, [owner.sessionId, selected.id, readId, readVersion, visitRetry])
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
      ...(copy
        ? {
            copyOrigin: {
              kind: 'edition-copy' as const,
              documentId: body.documentId,
              version: body.version,
              digest: body.digest,
              bytes: body.bytes,
              title: body.title,
              ...(tracked && fileState.data
                ? { location: fileState.data.path }
                : versions.data?.source.kind === 'file-import'
                  ? { location: versions.data.source.name }
                  : {}),
            },
          }
        : { documentId: body.documentId, version: body.version }),
    })
  }
  const open = (id: string, n: number) => {
    setTracking(false)
    setDraft(null)
    setError('')
    setSelected({ id, version: n })
    readFileGeneration.current++
    // A view change can update the address before React receives the hashchange.
    const current = new URLSearchParams(location.hash.split('?')[1])
    const currentView = libraryView.safeParse(current.get('view')).data ?? 'recent'
    const target = new URLSearchParams({ view: currentView })
    const currentFolder = currentView === 'space' ? current.get('folder') : null
    const searchQuery = current.get('q')
    if (currentFolder) target.set('folder', currentFolder)
    if (searchQuery) target.set('q', searchQuery)
    if (id) {
      target.set('id', id)
      target.set('version', String(n))
    }
    location.hash = 'materials?' + target
  }
  function chooseView(target: LibraryView, destination: string | null = null) {
    const next = new URLSearchParams({ view: target })
    if (destination) next.set('folder', destination)
    if (query) next.set('q', query)
    location.hash = 'materials?' + next
  }
  function changeQuery(value: string) {
    setQuery(value)
    const next = new URLSearchParams(location.hash.split('?')[1])
    if (value) next.set('q', value)
    else next.delete('q')
    window.history.replaceState(
      window.history.state,
      '',
      '#materials' + (next.size ? '?' + next : ''),
    )
  }
  async function favorite(document: string, value: boolean) {
    if (!directory.data) return
    await write.send('/api/material-library/changes', {
      expectedRevision: directory.data.revision,
      change: { kind: 'favorite', document, favorite: value },
    })
    refresh()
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
      {inspectSearch && (
        <RetrievalManagement revision={revision} close={() => setInspectSearch(false)} />
      )}
      <div className={css.workspace}>
        <div className={css.directoryColumn}>
          <div className={css.libraryToolbar}>
            <label data-teloa-field-shell className={css.librarySearch}>
              <Search size={16} />
              <input
                ref={search}
                type="search"
                aria-label={t('library.search')}
                value={query}
                placeholder={t('navigation.search')}
                title={t('library.search')}
                maxLength={240}
                onChange={(e) => changeQuery(e.target.value)}
              />
            </label>
            <DetailsMenu className={css.addMenu} resetKey={String(reading)} closeOnSelect>
              <summary ref={addToggle} aria-label={t('library.add')}>
                <Plus size={16} />
              </summary>
              <div data-teloa-menu-surface>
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
            <DetailsMenu
              className={`${css.addMenu} ${css.libraryMore}`}
              resetKey={String(reading)}
              closeOnSelect
            >
              <summary aria-label={t('retrieval.keyword.moreDetails')}>
                <MoreHorizontal size={16} />
              </summary>
              <div data-teloa-menu-surface>
                <button type="button" onClick={() => setInspectSearch(true)}>
                  {t('retrieval.keyword.manager')}
                </button>
                <a href={authoringLink(null, 'library')}>{t('resourceDraft.create')}</a>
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
          <div className={css.registrationSeat}>
            <EmployeeMaterialRegistration
              documentId={body?.documentId ?? ''}
              scope={owner.userId + '/' + owner.workspace.id}
              revision={revision}
              slot={employeeActionSlot}
              onRetry={refresh}
            />
          </div>
          <LibraryFileTree
            directory={directory.data}
            error={directory.error}
            revision={revision}
            current={view === 'space' ? folder : undefined}
            selected={selected.id}
            select={(id) => chooseView('space', id)}
            open={open}
            create={() => setEditFolder({ kind: 'createFolder', parent: folder })}
            refresh={refresh}
            draft={() => {
              location.hash = authoringLink(null, 'library')
            }}
          />
        </div>
        <div className={css.mainColumn}>
          {!reading && <LibraryViews view={view} choose={chooseView} />}
          <div className={css.resourceContent}>
            {error && <p role="alert">{error}</p>}
            {write.error && <p role="alert">{write.error}</p>}
            {editFolder && directory.data && (
              <LibraryFolderEditor
                edit={editFolder}
                directory={directory.data}
                session={owner.sessionId}
                close={() => setEditFolder(null)}
                refresh={refresh}
                saved={(id) => {
                  setEditFolder(null)
                  refresh()
                  if (editFolder.kind !== 'place') chooseView('space', id)
                }}
              />
            )}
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
            ) : draft?.copyOrigin ? (
              <LibraryCopyDocument
                key={draft.copyOrigin.documentId + '/' + draft.copyOrigin.version}
                scope={owner.sessionId + ':' + owner.workspace.id}
                origin={draft.copyOrigin}
                body={draft.body}
                format={draft.format}
                close={() => setDraft(null)}
                finish={(id) => {
                  setRevision((r) => r + 1)
                  open(id, 1)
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
                  <span ref={setEmployeeActionSlot} style={{ display: 'contents' }} />
                  {body && (
                    <button
                      ref={infoButton}
                      {...infoPress}
                      type="button"
                      aria-label={t('knowledge.ui.025')}
                      title={t('knowledge.ui.025')}
                      aria-expanded={showInfo}
                      aria-controls={showInfo ? 'material-info-' + body.documentId : undefined}
                      onClick={() => showMaterialInfo(!showInfo)}
                    >
                      <Info size={16} />
                    </button>
                  )}
                  {body && entry.data && (
                    <>
                      <button
                        type="button"
                        aria-pressed={entry.data.favorite}
                        disabled={write.busy || !directory.data}
                        aria-label={t(
                          entry.data.favorite ? 'library.unfavorite' : 'library.favorite',
                          { name: body.title },
                        )}
                        onClick={() => void favorite(body.documentId, !entry.data!.favorite)}
                      >
                        <Star size={16} fill={entry.data.favorite ? 'currentColor' : 'none'} />
                      </button>
                      <button
                        type="button"
                        disabled={!directory.data}
                        onClick={() =>
                          setEditFolder({
                            kind: 'place',
                            id: body.documentId,
                            folder: entry.data!.folder,
                          })
                        }
                      >
                        {t('knowledge.manager.move')}
                      </button>
                    </>
                  )}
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
                  {body && !tracked && (
                    <button type="button" onClick={() => editBody(true)}>
                      {t('tracked.copy')}
                    </button>
                  )}
                  {body && versions.data?.head === body.version && (!tracked || fileState.data) && (
                    <MaterialEditTarget
                      key={owner.sessionId + '/' + body.documentId + '/' + body.version}
                      edition={body}
                      editOriginal={() =>
                        fileState.data?.active ? sourceControls.current?.focus() : editBody()
                      }
                    />
                  )}
                </LibraryReaderHeader>
                {visitError && (
                  <div role="alert">
                    {t('library.storage')}{' '}
                    <button type="button" onClick={() => setVisitRetry((r) => r + 1)}>
                      {t('common.retry')}
                    </button>
                  </div>
                )}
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
                  <div
                    className={[reader.body, showInfo ? reader.bodyWithInspector : ''].join(' ')}
                  >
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
                              : versions.data?.source.kind === 'edition-copy'
                                ? t('library.copy.independent')
                                : versions.data?.source.kind === 'project-retrospective'
                                  ? t('project.retrospective.title')
                                  : t('material.write')}{' '}
                        · SHA-256 {body.digest}
                      </p>
                      {versions.data && 'message' in versions.data.source && (
                        <ResourceMessageDrawer
                          key={body.documentId}
                          documentId={body.documentId}
                          origin={versions.data.source.message}
                          revision={revision}
                        />
                      )}
                      {versions.data?.source.kind === 'edition-copy' && (
                        <MaterialCopySource origin={versions.data.source} link />
                      )}
                      {versions.data?.source.kind === 'project-retrospective' && (
                        <a
                          href={
                            '#attention?' +
                            new URLSearchParams({ item: versions.data.source.retrospectiveId })
                          }
                        >
                          {t('project.retrospective.title')}
                        </a>
                      )}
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
                    {showInfo && (
                      <aside
                        id={'material-info-' + body.documentId}
                        className={reader.history}
                        aria-label={t('knowledge.ui.052')}
                      >
                        <header>
                          <Info size={16} />
                          <div>
                            <strong>{t('knowledge.ui.025')}</strong>
                            <small>{t('knowledge.ui.053')}</small>
                          </div>
                          <button
                            type="button"
                            aria-label={t('market.common.close')}
                            onClick={() => {
                              showMaterialInfo(false)
                              infoButton.current?.focus()
                            }}
                          >
                            <X size={16} />
                          </button>
                        </header>
                        <dl className={reader.pageFacts}>
                          <div>
                            <dt>{t('material.version')}</dt>
                            <dd>v{body.version}</dd>
                          </div>
                          <div>
                            <dt>SHA-256</dt>
                            <dd>{body.digest}</dd>
                          </div>
                        </dl>
                        <ResourceUsage
                          key={body.documentId}
                          documentId={body.documentId}
                          revision={revision}
                          localFile={tracked || versions.data?.source.kind === 'file-import'}
                        />
                      </aside>
                    )}
                  </div>
                ) : (
                  <RequestStatus
                    error={
                      versions.error ??
                      version.error ??
                      (version.data && !edition ? t('library.sourceReadFailed') : undefined)
                    }
                    retry={refresh}
                  />
                )}
              </section>
            ) : list.data ? (
              <section
                data-teloa-pane="detail"
                tabIndex={-1}
                className={css.detail}
                aria-label={t('knowledge.manager.detailAria')}
              >
                <h2 className={css.listTitle}>
                  {view === 'space'
                    ? (directory.data?.folders.find((f) => f.id === folder)?.name ??
                      t('navigation.resources'))
                    : t(`library.${view}`)}
                </h2>
                {view === 'space' && folder && directory.data && (
                  <div className={css.governance}>
                    <button
                      type="button"
                      onClick={() => setEditFolder({ kind: 'renameFolder', id: folder })}
                    >
                      {t('knowledge.manager.rename')}
                    </button>
                    <button
                      type="button"
                      onClick={() => setEditFolder({ kind: 'moveFolder', id: folder })}
                    >
                      {t('knowledge.manager.move')}
                    </button>
                  </div>
                )}
                <LibraryList
                  items={list.data.items}
                  view={view}
                  query={query}
                  open={open}
                  favorite={(item) => void favorite(item.id, !item.favorite)}
                  busy={write.busy || !directory.data}
                  clear={() => changeQuery('')}
                  browseAll={() => chooseView('mine')}
                  add={() => addToggle.current?.click()}
                />
                {cursors.length > 1 && (
                  <button onClick={() => setPaging({ key: listKey, values: cursors.slice(0, -1) })}>
                    {t('library.back')}
                  </button>
                )}
                {list.data.next && (
                  <button
                    onClick={() =>
                      setPaging({ key: listKey, values: [...cursors, list.data!.next] })
                    }
                  >
                    {t('plan.directory.more')}
                  </button>
                )}
              </section>
            ) : (
              <div>
                <RequestStatus error={list.error} />
                {list.error && (
                  <button type="button" className={css.button} onClick={refresh}>
                    {t('common.retry')}
                  </button>
                )}
              </div>
            )}
          </div>
        </div>
      </div>
    </section>
  )
}
