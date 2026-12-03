import { materialChoiceLabel } from '../library/material-choice-label.ts'
import { useState } from 'react'
import type { FixedMaterialRef, MaterialTaskReference } from '@teloa/protocol'
import { scopePath, RequestStatus, useBusinessRead } from '../business/read.tsx'
import { useI18n } from '../i18n/provider.tsx'
import { scopedLibraryLink } from '../library/scoped-route.ts'
import { teamRequest } from '../teams-client.ts'
import css from './TaskPage.module.css'

type Choice = FixedMaterialRef & { title: string; following: boolean }
export function TaskMaterialReferences({
  team,
  taskId,
  employee,
  closed,
  revision,
  refresh,
}: {
  team: string
  taskId: string
  employee: string
  closed: boolean
  revision: number
  refresh: () => void
}) {
  const { t } = useI18n()
  const [refPages, setRefPages] = useState<(string | null)[]>([null]),
    [choicesPages, setChoicesPages] = useState<(string | null)[]>([null])
  const [choice, setChoice] = useState<Pick<Choice, 'documentId' | 'version' | 'following'>>(),
    [edition, setEdition] = useState(''),
    [busy, setBusy] = useState(false),
    [error, setError] = useState('')
  const root = '/api/teams/' + team,
    path = root + '/assignments/' + taskId + '/materials'
  const refs = useBusinessRead<{ items: MaterialTaskReference[]; next: string | null }>(
    scopePath(path, employee, { after: refPages.at(-1) ?? null }),
    revision,
  )
  const choices = useBusinessRead<{ items: Choice[]; next: string | null }>(
    closed
      ? null
      : scopePath(root + '/materials', employee, { before: choicesPages.at(-1) ?? null }),
    revision,
  )
  // The user's selection survives a read in progress. The version and its employee grant are
  // checked again on the server when attaching it, even if a new search result hasn't arrived.
  const selected = choices.data
    ? choices.data.items.find((row) => row.documentId === choice?.documentId)
    : choices.error
      ? undefined
      : choice
  const n = Number(edition)
  async function update(active: boolean, item?: MaterialTaskReference) {
    if (busy || closed || (!item && !selected)) return
    setBusy(true)
    setError('')
    try {
      let ref: FixedMaterialRef, expectedRevision: number
      if (item) {
        ref = item
        expectedRevision = item.revision
      } else {
        const suffix = '/' + selected!.documentId + '/versions/' + n
        ref = await teamRequest<FixedMaterialRef>(scopePath(root + '/materials' + suffix, employee))
        const state = await teamRequest<{ revision: number }>(path + suffix)
        expectedRevision = state.revision
      }
      await teamRequest(path, 'PUT', {
        documentId: ref.documentId,
        version: ref.version,
        digest: ref.digest,
        expectedRevision,
        active,
      })
    } catch (e) {
      setError((e as Error).message)
    } finally {
      setBusy(false)
      refresh()
    }
  }
  return (
    <section className={css.block}>
      <h3>{t('material.taskReferences')}</h3>
      {!closed && (
        <form
          className={css.form}
          aria-busy={!choices.data && !choices.error}
          onSubmit={(e) => {
            e.preventDefault()
            void update(true)
          }}
        >
          <label>
            {t('material.selectReference')}
            <select
              aria-label={t('material.selectReference')}
              value={selected?.documentId ?? ''}
              disabled={busy || !choices.data}
              onChange={(e) => {
                const row = choices.data?.items.find((v) => v.documentId === e.target.value)
                setChoice(
                  row && {
                    documentId: row.documentId,
                    version: row.version,
                    following: row.following,
                  },
                )
                setEdition(String(row?.version ?? ''))
              }}
            >
              <option value="">—</option>
              {choices.data?.items.map((row) => (
                <option key={row.documentId} value={row.documentId}>
                  {materialChoiceLabel(row, choices.data!.items)}
                </option>
              ))}
            </select>
          </label>
          {selected && (
            <label>
              {t('material.version')}
              <input
                type="number"
                aria-label={t('material.version')}
                required
                min={1}
                max={selected.version}
                value={edition}
                disabled={busy || !selected.following}
                onChange={(e) => setEdition(e.target.value)}
              />
            </label>
          )}
          <button
            type="submit"
            disabled={
              busy || !selected || !Number.isSafeInteger(n) || n < 1 || n > selected.version
            }
          >
            {t('material.pin')}
          </button>
          {choicesPages.length > 1 && (
            <button type="button" onClick={() => setChoicesPages((p) => p.slice(0, -1))}>
              {t('library.back')}
            </button>
          )}
          {choices.data?.next && (
            <button
              type="button"
              onClick={() => setChoicesPages((p) => [...p, choices.data!.next])}
            >
              {t('plan.directory.more')}
            </button>
          )}
        </form>
      )}
      {!closed && choices.error && <RequestStatus error={choices.error} />}
      {error && <p role="alert">{error}</p>}
      {refs.data ? (
        <>
          <ul>
            {refs.data.items.map((ref) => (
              <li key={ref.documentId + ':' + ref.version}>
                <a href={scopedLibraryLink(team, employee, ref, taskId)}>
                  {ref.title} · v{ref.version}
                </a>
                {!closed && (
                  <button disabled={busy} onClick={() => void update(false, ref)}>
                    {t('material.unpin')}
                  </button>
                )}
              </li>
            ))}
          </ul>
          {refPages.length > 1 && (
            <button onClick={() => setRefPages((p) => p.slice(0, -1))}>{t('library.back')}</button>
          )}
          {refs.data.next && (
            <button onClick={() => setRefPages((p) => [...p, refs.data!.next])}>
              {t('plan.directory.more')}
            </button>
          )}
        </>
      ) : (
        <RequestStatus error={refs.error} />
      )}
    </section>
  )
}
