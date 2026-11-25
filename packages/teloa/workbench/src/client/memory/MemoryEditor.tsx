import { useEffect, useState, type FormEvent, type MutableRefObject } from 'react'
import type { FixedMaterialRef, MemoryScope, MemorySource, MemoryVersion } from '@teloa/protocol'
import { ContextDrawer } from '../ContextDrawer.tsx'
import { useI18n } from '../i18n/provider.tsx'
import { useBusinessRead, scopePath } from '../business/read.tsx'
import type { useWorkbenchWrite } from '../use-workbench-write.ts'
import css from '../work/TaskPage.module.css'

export type MemoryReader = { id: string; name: string; teamId: string }
export type EditDraft = { title: string; body: string; base: number }
export function MemoryEditor({
  draft,
  root,
  scope,
  readers,
  entry,
  close,
  finish,
  onExtraction,
  revision,
  write,
}: {
  draft: MutableRefObject<EditDraft | null>
  root: string
  scope: MemoryScope
  readers: MemoryReader[]
  entry: MemoryVersion | null
  close: () => void
  finish: () => void
  onExtraction: (id: string) => void
  revision: number
  write: ReturnType<typeof useWorkbenchWrite>
}) {
  const { t } = useI18n()
  const [title, setTitle] = useState(draft.current?.title ?? entry?.title ?? ''),
    [body, setBody] = useState(draft.current?.body ?? entry?.body ?? '')
  const [kind, setKind] = useState<'owner' | 'material' | 'message'>('owner'),
    [readerId, setReaderId] = useState(readers[0]?.id ?? ''),
    [selectedSource, setSelectedSource] = useState<Extract<
      MemorySource,
      { kind: 'message' | 'material' }
    > | null>(null)
  const [pages, setPages] = useState<(string | null)[]>([null])
  const [materialScope, setMaterialScope] = useState<'project' | 'team'>(
    scope.kind === 'project' ? 'project' : 'team',
  )
  const [base, setBase] = useState(draft.current?.base ?? entry?.version ?? 0)
  const reader = readers.find((r) => r.id === readerId)
  const project = materialScope === 'project' && scope.kind === 'project' ? scope.id : null
  const materialKey = (m: FixedMaterialRef) =>
    project ? m.documentId + ':' + m.version + ':' + m.digest : m.documentId
  const choices = useBusinessRead<{
    items: (FixedMaterialRef & { title: string })[]
    next: string | null
  }>(
    kind === 'material' && reader
      ? scopePath(
          project
            ? '/api/projects/' + project + '/materials'
            : '/api/teams/' + reader.teamId + '/materials',
          reader.id,
          {
            [project ? 'cursor' : 'before']: pages.at(-1) ?? null,
          },
        )
      : null,
    revision,
  )
  const messages = useBusinessRead<{
    items: { conversationId: string; messageId: string; preview: string }[]
    next: string | null
  }>(
    kind === 'message' && scope.kind === 'private'
      ? root + '/message-sources' + (pages.at(-1) ? '?before=' + pages.at(-1) : '')
      : null,
    revision,
  )
  // Keep only the exact identity chosen by the user while refreshing the access-controlled previews.
  function currentSource(): MemorySource | null {
    if (kind === 'owner') return { kind: 'owner' }
    if (selectedSource?.kind !== kind) return null
    if (selectedSource.kind === 'message') {
      if (
        messages.error ||
        (messages.data &&
          !messages.data.items.some(
            (m) =>
              m.messageId === selectedSource.messageId &&
              m.conversationId === selectedSource.conversationId,
          ))
      )
        return null
    } else if (
      !reader ||
      choices.error ||
      (choices.data &&
        !choices.data.items.some(
          (m) =>
            m.documentId === selectedSource.documentId &&
            m.version === selectedSource.version &&
            m.digest === selectedSource.digest,
        ))
    )
      return null
    return selectedSource
  }
  const source = currentSource()
  useEffect(() => {
    if (selectedSource && !source) setSelectedSource(null)
  }, [selectedSource, source])
  function turnPage(next?: string | null) {
    setSelectedSource(null)
    setPages((p) => (next ? [...p, next] : p.slice(0, -1)))
  }
  async function extract() {
    if (!source || source.kind === 'owner' || write.busy) return
    const job = await write.send<{ id: string }>(root + '/extractions', {
      sources: [source],
      ...(scope.kind === 'project' ? { contributorId: readerId } : {}),
    })
    if (job) onExtraction(job.id)
  }
  async function save(e: FormEvent) {
    e.preventDefault()
    if (!title.trim() || !body.trim() || !source) return
    const evidence = [[source]]
    const payload = entry
      ? { action: 'correct', expectedVersion: base, title, body }
      : {
          title,
          body,
          evidence,
          ...(kind === 'material' && scope.kind === 'project' ? { contributorId: readerId } : {}),
        }
    if (await write.send(entry ? root + '/' + entry.id + '/changes' : root, payload)) finish()
  }
  return (
    <ContextDrawer
      title={t(entry ? 'memory.correct' : 'memory.add')}
      close={close}
      canClose={!write.busy}
      padded
    >
      <form className={css.form} onSubmit={(e) => void save(e)}>
        <label>
          {t('roleMemory.edit.title')}
          <input
            aria-label={t('roleMemory.edit.title')}
            maxLength={240}
            required
            value={title}
            onChange={(e) => {
              setTitle(e.target.value)
              draft.current = { title: e.target.value, body, base }
            }}
          />
        </label>
        <label>
          {t('roleMemory.edit.body')}
          <textarea
            aria-label={t('roleMemory.edit.body')}
            rows={8}
            maxLength={8192}
            required
            value={body}
            onChange={(e) => {
              setBody(e.target.value)
              draft.current = { title, body: e.target.value, base }
            }}
          />
        </label>
        {!entry && (readers.length > 0 || scope.kind === 'private') && (
          <>
            <label>
              {t('memory.basis')}
              <select
                aria-label={t('memory.basis')}
                value={kind}
                onChange={(e) => {
                  setKind(
                    e.target.value === 'message'
                      ? 'message'
                      : e.target.value === 'material'
                        ? 'material'
                        : 'owner',
                  )
                  setSelectedSource(null)
                  setPages([null])
                }}
              >
                <option value="owner">{t('memory.ownerSource')}</option>
                {readers.length > 0 && <option value="material">{t('material.version')}</option>}
                {scope.kind === 'private' && (
                  <option value="message">{t('memory.messageSource')}</option>
                )}
              </select>
            </label>
            {kind === 'message' && (
              <>
                <label>
                  {t('memory.messageSource')}
                  <select
                    aria-label={t('memory.messageSource')}
                    value={source?.kind === 'message' ? source.messageId : ''}
                    onChange={(e) => {
                      const message = messages.data?.items.find(
                        (m) => m.messageId === e.target.value,
                      )
                      setSelectedSource(
                        message
                          ? {
                              kind: 'message',
                              messageId: message.messageId,
                              conversationId: message.conversationId,
                            }
                          : null,
                      )
                    }}
                  >
                    <option value="">—</option>
                    {messages.data?.items.map((m) => (
                      <option key={m.messageId} value={m.messageId}>
                        {m.preview}
                      </option>
                    ))}
                  </select>
                </label>
                {pages.length > 1 && (
                  <button type="button" onClick={() => turnPage()}>
                    {t('library.back')}
                  </button>
                )}
                {messages.data?.next && (
                  <button type="button" onClick={() => turnPage(messages.data?.next)}>
                    {t('plan.directory.more')}
                  </button>
                )}
              </>
            )}
            {kind === 'material' && (
              <>
                {readers.length > 1 && (
                  <label>
                    {t('memory.sourceEmployee')}
                    <select
                      aria-label={t('memory.sourceEmployee')}
                      value={readerId}
                      onChange={(e) => {
                        setReaderId(e.target.value)
                        setSelectedSource(null)
                        setPages([null])
                      }}
                    >
                      {readers.map((r) => (
                        <option key={r.id} value={r.id}>
                          {r.name}
                        </option>
                      ))}
                    </select>
                  </label>
                )}
                {scope.kind === 'project' && (
                  <label>
                    {t('memory.materialScope')}
                    <select
                      value={materialScope}
                      onChange={(event) => {
                        setMaterialScope(event.target.value === 'team' ? 'team' : 'project')
                        setSelectedSource(null)
                        setPages([null])
                      }}
                    >
                      <option value="project">{t('memory.projectMaterials')}</option>
                      <option value="team">{t('memory.teamMaterials')}</option>
                    </select>
                  </label>
                )}
                <label>
                  {t('material.selectReference')}
                  <select
                    aria-label={t('material.selectReference')}
                    value={source?.kind === 'material' ? materialKey(source) : ''}
                    onChange={(e) => {
                      const material = choices.data?.items.find(
                        (m) => materialKey(m) === e.target.value,
                      )
                      setSelectedSource(
                        material
                          ? {
                              kind: 'material',
                              documentId: material.documentId,
                              version: material.version,
                              digest: material.digest,
                            }
                          : null,
                      )
                    }}
                  >
                    <option value="">—</option>
                    {choices.data?.items.map((m) => (
                      <option key={materialKey(m)} value={materialKey(m)}>
                        {m.title} · v{m.version} · {m.digest.slice(0, 8)}
                      </option>
                    ))}
                  </select>
                </label>
                {choices.error && (
                  <p role="alert">
                    {t('business.records.readError')} · {choices.error}
                  </p>
                )}
                {pages.length > 1 && (
                  <button type="button" onClick={() => turnPage()}>
                    {t('library.back')}
                  </button>
                )}
                {choices.data?.next && (
                  <button type="button" onClick={() => turnPage(choices.data?.next)}>
                    {t('plan.directory.more')}
                  </button>
                )}
              </>
            )}
          </>
        )}
        {write.error && <p role="alert">{write.error}</p>}
        {entry && entry.version !== base && (
          <section role="alert">
            <h3>
              {entry.title} · v{entry.version}
            </h3>
            <pre>{entry.body}</pre>
            <button
              type="button"
              onClick={() => {
                setBase(entry.version)
                draft.current = { title, body, base: entry.version }
              }}
            >
              {t('material.useLatest')}
            </button>
          </section>
        )}
        <footer className={css.buttons}>
          <button type="button" disabled={write.busy} onClick={close}>
            {t('market.common.cancel')}
          </button>
          {!entry && kind !== 'owner' && (
            <button type="button" disabled={!source || write.busy} onClick={() => void extract()}>
              {t('workspaceModel.extract')}
            </button>
          )}
          <button
            type="submit"
            disabled={
              write.busy ||
              (entry !== null && entry.version !== base) ||
              !title.trim() ||
              !body.trim() ||
              !source
            }
          >
            {t('roleMemory.edit.save')}
          </button>
        </footer>
      </form>
    </ContextDrawer>
  )
}
