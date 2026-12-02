import { useEffect, useRef, useState } from 'react'
import type { AuxiliaryReceipt, MemoryScope, MemorySource, MemoryVersion } from '@teloa/protocol'
import { ContextDrawer } from '../ContextDrawer.tsx'
import { RequestStatus, useBusinessRead } from '../business/read.tsx'
import { useI18n } from '../i18n/provider.tsx'
import { teamRequest } from '../teams-client.ts'
import { useWorkbenchWrite } from '../use-workbench-write.ts'
import { useSurfacePress } from '../use-surface-press.ts'
import { useMousePress } from '../use-mouse-press.ts'
import { useWorkChanges, type DirectoryOwner } from '../work/directory-data.ts'
import { MemoryEditor, type MemoryReader, type EditDraft } from './MemoryEditor.tsx'
import type { PrivatePreferenceChanges } from './PrivatePreferenceChanges.tsx'
import { MemoryEntry } from './MemoryEntry.tsx'
import { ShareMemoryForm } from './ProjectMemoryShares.tsx'
import { memoryRoot, useMemoryVersion } from './use-memory-version.ts'
import projectCss from '../projects/ProjectContextPanel.module.css'

const extractionStatus = {
  queued: 'status.waiting',
  running: 'status.running',
  waiting: 'status.waiting',
  completed: 'status.completed',
  failed: 'status.failed',
  'needs-review': 'attention.review',
} as const

type SourceSelection = { id: string; version: number; source: MemorySource | null }

export function MemoryPanel({
  owner,
  onSessionRefresh,
  scope,
  readers = [],
  archived = false,
  blockChanges = false,
  inPreferencesDrawer = false,
  privateChanges,
  privateRevision = 0,
}: {
  owner: DirectoryOwner
  onSessionRefresh: () => void
  scope: MemoryScope
  readers?: MemoryReader[]
  archived?: boolean
  blockChanges?: boolean
  inPreferencesDrawer?: boolean
  privateChanges?: PrivatePreferenceChanges
  privateRevision?: number
}) {
  const { t } = useI18n(),
    { revision, refresh } = useWorkChanges(owner, null, onSessionRefresh)
  const root = memoryRoot(scope)
  const title = t(
    scope.kind === 'private'
      ? 'memory.private'
      : scope.kind === 'employee'
        ? 'memory.employee'
        : 'memory.saved',
  )
  const [q, setQ] = useState(''),
    [pages, setPages] = useState<(string | null)[]>([null])
  // Keep only the open row IDs while the list rechecks the reader and its sources.
  const [expanded, setExpanded] = useState<ReadonlySet<string>>(() => new Set())
  function toggle(id: string) {
    setExpanded((current) => {
      const next = new Set(current)
      if (current.has(id)) next.delete(id)
      else next.add(id)
      return next
    })
  }
  const checkDraftOnOpen = useRef(!!privateChanges && !privateChanges.blocked)
  const [editor, setEditor] = useState<string | null>(null),
    [inspect, setInspect] = useState<SourceSelection | null>(null),
    [withdraw, setWithdraw] = useState<{ id: string; version: number } | null>(null),
    [share, setShare] = useState<{ id: string; version: number } | null>(null)
  const list = useBusinessRead<{ items: MemoryVersion[]; next: string | null }>(
    root + '?' + new URLSearchParams({ q, ...(pages.at(-1) ? { after: pages.at(-1)! } : {}) }),
    revision,
  )
  // Another tab may finish saving a draft while this drawer checks the owner's list.
  useEffect(() => {
    if (!checkDraftOnOpen.current || !list.data) return
    checkDraftOnOpen.current = false
    if (privateChanges?.draft && !privateChanges.blocked) setEditor(privateChanges.draft.target)
  }, [list.data, privateChanges?.blocked, privateChanges?.draft?.target])
  // A saved private edit may refer to an entry on a later page. Recheck its current visibility by ID.
  const currentEntry = useBusinessRead<MemoryVersion>(
    privateChanges && editor && editor !== 'new' ? root + '/entries/' + editor : null,
    revision,
  )
  const editRecord = privateChanges
      ? currentEntry.data
      : list.data?.items.find((row) => row.id === editor),
    openRecord = list.data?.items.find((row) => row.id === inspect?.id),
    withdrawRecord = list.data?.items.find((row) => row.id === withdraw?.id)
  const [extraction, setExtraction] = useState<string | null>(null)
  const job = useBusinessRead<AuxiliaryReceipt>(
    extraction ? root + '/extractions/' + extraction : null,
    revision,
  )
  const write = useWorkbenchWrite(owner.sessionId, 'memory')
  const withdrawalPress = useMousePress()
  useEffect(() => {
    if (privateRevision) refresh()
  }, [privateRevision, refresh])
  useEffect(() => {
    if (privateChanges?.blocked && !privateChanges.busy) {
      setEditor(null)
      setWithdraw(null)
    }
  }, [privateChanges?.blocked, privateChanges?.busy])
  const draft = useRef<EditDraft | null>(null)
  const press = useSurfacePress(owner.sessionId + ':' + root + ':' + blockChanges)
  const editsBlocked = blockChanges || privateChanges?.blocked || !!privateChanges?.draft
  function addMemory() {
    checkDraftOnOpen.current = false
    draft.current = null
    setEditor('new')
  }
  function correctMemory(id: string) {
    draft.current = null
    setEditor(id)
  }
  function closeEditor() {
    checkDraftOnOpen.current = false
    setEditor(null)
  }
  function inspectVersion(id: string, version: number) {
    setInspect({ id, version, source: null })
  }
  // Keep an editor draft while an authorized correction is in progress. Hide it during every live access check.
  useEffect(() => {
    if (
      editor &&
      (archived ||
        (editor !== 'new' &&
          (privateChanges ? currentEntry.failure === 'unavailable' : list.data && !editRecord)))
    ) {
      setEditor(null)
      draft.current = null
    }
  }, [editor, list.data, editRecord, archived, !!privateChanges, currentEntry.failure])
  useEffect(() => {
    if (inspect && ((list.data && !openRecord) || list.failure === 'unavailable')) setInspect(null)
  }, [inspect, list.data, list.failure, openRecord])
  useEffect(() => {
    if (list.data && withdraw && !withdrawRecord) setWithdraw(null)
  }, [withdraw, list.data, withdrawRecord])
  useEffect(() => {
    if (archived) setShare(null)
  }, [archived])
  return (
    <section
      {...press.surface}
      aria-label={title}
      className={scope.kind === 'project' ? projectCss.contextSection : undefined}
    >
      <header>
        {!inPreferencesDrawer && <h3>{title}</h3>}
        {!archived && (
          <button
            type="button"
            disabled={editsBlocked}
            onPointerDown={(event) => press.begin(event, addMemory)}
            onClick={addMemory}
          >
            {t('memory.add')}
          </button>
        )}
        {inPreferencesDrawer && (
          <button type="button" onClick={refresh}>
            {t('project.refresh')}
          </button>
        )}
      </header>
      {privateChanges?.feedback}
      {privateChanges?.draft && !privateChanges.blocked && !editor && (
        <div>
          <button
            type="button"
            onClick={() => {
              checkDraftOnOpen.current = false
              draft.current = null
              setEditor(privateChanges.draft!.target)
            }}
          >
            {t('memory.resumeDraft')}
          </button>
          <button
            type="button"
            onClick={() => privateChanges.rememberDraft(null, privateChanges.draft)}
          >
            {t('roleMemory.edit.discard')}
          </button>
        </div>
      )}
      {share && scope.kind === 'project' && !archived && (
        <ShareMemoryForm
          key={share.id + ':' + share.version}
          entry={share}
          project={scope.id}
          session={owner.sessionId}
          revision={revision}
          refresh={refresh}
          close={() => setShare(null)}
        />
      )}
      {extraction && (
        <p role="status">
          {t('workspaceModel.extract')} ·{' '}
          {job.data
            ? t(
                job.data.reason === 'model_credential_only_on_node'
                  ? 'workspaceModel.needPlatformKey'
                  : extractionStatus[job.data.status],
              )
            : job.error || '…'}
        </p>
      )}
      {(!!q ||
        pages.length > 1 ||
        (inPreferencesDrawer
          ? !!list.data?.next
          : scope.kind !== 'project' || !!list.data?.items.length)) && (
        <input
          type="search"
          aria-label={t('memory.search')}
          placeholder={t('memory.search')}
          value={q}
          maxLength={240}
          onChange={(e) => {
            setQ(e.target.value)
            setPages([null])
          }}
        />
      )}
      {list.data ? (
        <>
          {list.data.items.map((entry) => (
            <MemoryEntry
              key={entry.id}
              entry={entry}
              expanded={expanded.has(entry.id)}
              toggle={toggle}
            >
              <button
                onPointerDown={(event) => {
                  const { id, version } = entry
                  press.begin(event, () => inspectVersion(id, version))
                }}
                onClick={() => inspectVersion(entry.id, entry.version)}
              >
                {t('memory.source')}
              </button>
              {!archived && (
                <button
                  disabled={editsBlocked}
                  onPointerDown={(event) => {
                    const { id } = entry
                    press.begin(event, () => correctMemory(id))
                  }}
                  onClick={() => correctMemory(entry.id)}
                >
                  {t('memory.correct')}
                </button>
              )}
              {scope.kind === 'project' && !archived && (
                <button
                  disabled={blockChanges}
                  onClick={() => setShare({ id: entry.id, version: entry.version })}
                >
                  {t('project.memory.share')}
                </button>
              )}
              <button
                disabled={editsBlocked}
                onClick={() => setWithdraw({ id: entry.id, version: entry.version })}
              >
                {t('memory.withdraw')}
              </button>
            </MemoryEntry>
          ))}
          {!list.data.items.length && (
            <p className={scope.kind === 'project' ? projectCss.hint : undefined}>
              {t(scope.kind === 'project' && !q ? 'project.context.empty' : 'memory.empty')}
            </p>
          )}
          {pages.length > 1 && (
            <button onClick={() => setPages((p) => p.slice(0, -1))}>{t('library.back')}</button>
          )}
          {list.data.next && (
            <button onClick={() => setPages((p) => [...p, list.data!.next])}>
              {t('plan.directory.more')}
            </button>
          )}
        </>
      ) : (
        <RequestStatus error={list.error} />
      )}
      {!archived && editor && (
        <ContextDrawer
          key={editor}
          title={t(editor === 'new' ? 'memory.add' : 'memory.correct')}
          close={closeEditor}
          canClose={!write.busy && !privateChanges?.busy}
          padded
        >
          {(editor === 'new' ? !privateChanges || !list.error : !!editRecord) ? (
            <MemoryEditor
              onExtraction={(id) => {
                setEditor(null)
                setExtraction(id)
                refresh()
              }}
              draft={draft}
              {...(privateChanges ? { privateChanges } : {})}
              root={root}
              write={write}
              scope={scope}
              readers={readers}
              entry={editRecord ?? null}
              revision={revision}
              close={closeEditor}
              finish={() => {
                setEditor(null)
                refresh()
              }}
            />
          ) : (
            <RequestStatus
              error={editor === 'new' || !privateChanges ? list.error : currentEntry.error}
            />
          )}
        </ContextDrawer>
      )}
      {inspect && (
        <ContextDrawer title={t('memory.source')} close={() => setInspect(null)} padded>
          {openRecord ? (
            <MemorySources
              key={openRecord.id}
              selection={inspect}
              select={(version, source) => setInspect({ id: openRecord.id, version, source })}
              scope={scope}
              entry={openRecord}
              revision={revision}
              share={
                scope.kind === 'project' && !archived && !blockChanges
                  ? (version) => {
                      setInspect(null)
                      setShare({ id: openRecord.id, version })
                    }
                  : undefined
              }
            />
          ) : (
            <RequestStatus error={list.error} />
          )}
        </ContextDrawer>
      )}
      {withdraw && (
        <ContextDrawer title={t('memory.withdraw')} close={() => setWithdraw(null)} padded>
          {withdrawRecord ? (
            withdrawRecord.version === withdraw.version ? (
              <p>
                {withdrawRecord.title} · v{withdrawRecord.version}
              </p>
            ) : (
              <p role="alert">{t('error.conflict')}</p>
            )
          ) : (
            <RequestStatus error={list.error} retry={refresh} />
          )}
          <button disabled={write.busy || privateChanges?.busy} onClick={() => setWithdraw(null)}>
            {t('market.common.cancel')}
          </button>
          <button
            {...withdrawalPress}
            disabled={
              write.busy || privateChanges?.blocked || withdrawRecord?.version !== withdraw.version
            }
            onClick={() => {
              if (withdrawRecord?.version !== withdraw.version) return
              const payload = {
                action: 'withdraw',
                expectedVersion: withdraw.version,
              }
              const request = privateChanges
                ? privateChanges.submit(withdraw.id, payload)
                : write.send(root + '/' + withdraw.id + '/changes', payload)
              void request.then((saved) => {
                if (saved) {
                  setWithdraw(null)
                  refresh()
                }
              })
            }}
          >
            {t('memory.withdraw')}
          </button>
          {write.error && <p role="alert">{write.error}</p>}
        </ContextDrawer>
      )}
    </section>
  )
}
function MemorySources({
  scope,
  entry,
  selection,
  select,
  revision,
  share,
}: {
  scope: MemoryScope
  entry: MemoryVersion
  selection: SourceSelection
  select: (version: number, source: MemorySource | null) => void
  revision: number
  share?: ((version: number) => void) | undefined
}) {
  const { t } = useI18n()
  const { version: n, source: pick } = selection
  const root = memoryRoot(scope)
  const version = useMemoryVersion(scope, entry.id, n, revision)
  const checked = version.data?.evidence
    .flat()
    .find((s) => JSON.stringify(s) === JSON.stringify(pick))
  const key = checked ? JSON.stringify([entry.id, n, checked, revision]) : ''
  const [result, setResult] = useState<{ key: string; body?: string; error?: string }>()
  useEffect(() => {
    if (!key || !checked) return
    const controller = new AbortController()
    void teamRequest<{ body: string }>(
      root + '/' + entry.id + '/versions/' + n + '/source',
      'POST',
      checked,
      controller.signal,
    ).then(
      (value) => {
        if (!controller.signal.aborted) setResult({ key, body: value.body })
      },
      (e) => {
        if (!controller.signal.aborted) setResult({ key, error: (e as Error).message })
      },
    )
    return () => controller.abort()
  }, [key, checked, n, root, entry.id])
  return version.data ? (
    <>
      <h3>
        {version.data.title} · v{n}
      </h3>
      <p>{version.data.body}</p>
      {share && <button onClick={() => share(n)}>{t('project.memory.share')}</button>}
      {n > 1 && (
        <button onClick={() => select(n - 1, null)}>{t('roleMemory.edit.previous')}</button>
      )}
      {n < entry.version && (
        <button onClick={() => select(entry.version, null)}>{t('roleMemory.edit.current')}</button>
      )}
      {version.data.evidence.map((set, i) => (
        <ul key={i}>
          {set.map((s, j) => (
            <li key={j}>
              <button onClick={() => select(n, s)}>
                {t(
                  s.kind === 'owner'
                    ? 'memory.ownerSource'
                    : s.kind === 'material'
                      ? 'material.version'
                      : s.kind === 'report'
                        ? 'memory.reportSource'
                        : s.kind === 'project-retrospective'
                          ? 'project.retrospective.title'
                          : 'memory.messageSource',
                )}
                {'version' in s ? ' · v' + s.version : ''}
              </button>
            </li>
          ))}
        </ul>
      ))}
      {key &&
        (result?.key === key && result.body !== undefined ? (
          <pre>{result.body}</pre>
        ) : (
          <RequestStatus error={result?.key === key ? result.error : undefined} />
        ))}
    </>
  ) : (
    <RequestStatus error={version.error} retry={version.retry} />
  )
}
