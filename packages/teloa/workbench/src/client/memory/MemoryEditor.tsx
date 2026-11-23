import { useState, type FormEvent, type MutableRefObject } from 'react'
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
  revision: number
  write: ReturnType<typeof useWorkbenchWrite>
}) {
  const { t } = useI18n()
  const [title, setTitle] = useState(draft.current?.title ?? entry?.title ?? ''),
    [body, setBody] = useState(draft.current?.body ?? entry?.body ?? '')
  const [kind, setKind] = useState<'owner' | 'material'>('owner'),
    [readerId, setReaderId] = useState(readers[0]?.id ?? ''),
    [document, setDocument] = useState('')
  const [pages, setPages] = useState<(string | null)[]>([null])
  const [base, setBase] = useState(draft.current?.base ?? entry?.version ?? 0)
  const reader = readers.find((r) => r.id === readerId)
  const choices = useBusinessRead<{
    items: (FixedMaterialRef & { title: string })[]
    next: string | null
  }>(
    kind === 'material' && reader
      ? scopePath('/api/teams/' + reader.teamId + '/materials', reader.id, {
          before: pages.at(-1) ?? null,
        })
      : null,
    revision,
  )
  const selected = choices.data?.items.find((r) => r.documentId === document)
  async function save(e: FormEvent) {
    e.preventDefault()
    if (!title.trim() || !body.trim() || (kind === 'material' && !selected)) return
    let evidence: MemorySource[][] = [[{ kind: 'owner' }]]
    if (kind === 'material' && selected)
      evidence = [
        [
          {
            kind: 'material',
            documentId: selected.documentId,
            version: selected.version,
            digest: selected.digest,
          },
        ],
      ]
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
        {!entry && readers.length > 0 && (
          <>
            <label>
              {t('memory.basis')}
              <select
                aria-label={t('memory.basis')}
                value={kind}
                onChange={(e) => setKind(e.target.value === 'material' ? 'material' : 'owner')}
              >
                <option value="owner">{t('memory.ownerSource')}</option>
                <option value="material">{t('material.version')}</option>
              </select>
            </label>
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
                        setDocument('')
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
                <label>
                  {t('material.selectReference')}
                  <select
                    aria-label={t('material.selectReference')}
                    value={selected?.documentId ?? ''}
                    onChange={(e) => setDocument(e.target.value)}
                  >
                    <option value="">—</option>
                    {choices.data?.items.map((m) => (
                      <option key={m.documentId} value={m.documentId}>
                        {m.title} · v{m.version} · {m.digest.slice(0, 8)}
                      </option>
                    ))}
                  </select>
                </label>
                {pages.length > 1 && (
                  <button type="button" onClick={() => setPages((p) => p.slice(0, -1))}>
                    {t('library.back')}
                  </button>
                )}
                {choices.data?.next && (
                  <button type="button" onClick={() => setPages((p) => [...p, choices.data!.next])}>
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
          <button
            type="submit"
            disabled={
              write.busy ||
              (entry !== null && entry.version !== base) ||
              !title.trim() ||
              !body.trim() ||
              (kind === 'material' && !selected)
            }
          >
            {t('roleMemory.edit.save')}
          </button>
        </footer>
      </form>
    </ContextDrawer>
  )
}
