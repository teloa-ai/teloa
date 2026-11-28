import { useState } from 'react'
import type { MaterialVersion, TeamEditionState } from '@teloa/protocol'
import { RequestStatus, useBusinessRead } from '../business/read.tsx'
import { teamRequest } from '../teams-client.ts'
import { useI18n } from '../i18n/provider.tsx'
import { scopedLibraryLink } from './scoped-route.ts'
import { verifiedEdition } from './checked-body.ts'

type Edition = MaterialVersion & { body: string }
export function TeamEditionControls({
  team,
  edition,
  revision,
  refresh,
  edit,
}: {
  team: string
  edition: Edition
  revision: number
  refresh: () => void
  edit: (value: Edition) => void
}) {
  const { t } = useI18n(),
    [busy, setBusy] = useState(false),
    [error, setError] = useState('')
  const base = '/api/teams/' + team + '/materials/' + edition.documentId
  const state = useBusinessRead<TeamEditionState>(base + '/edition', revision)
  const s =
    state.data?.teamId === team && state.data.documentId === edition.documentId
      ? state.data
      : undefined
  const compare = !!s?.local && s.base !== null && s.base !== s.original
  const reference = '/api/materials/' + edition.documentId + '/versions/'
  const original = useBusinessRead<Edition>(compare ? reference + s!.original : null, revision)
  const previous = useBusinessRead<Edition>(compare ? reference + s!.base : null, revision)
  const published = verifiedEdition(original.data, edition.documentId, s?.original ?? null)
  const baseline = verifiedEdition(previous.data, edition.documentId, s?.base ?? null)
  async function resolve(keep: 'team' | 'original') {
    if (busy || !s?.local || !published || !baseline) return
    setBusy(true)
    setError('')
    try {
      const next = await teamRequest<TeamEditionState>(base + '/edition', 'PUT', {
        expectedRevision: s.revision,
        local: s.local,
        original: s.original,
        keep,
      })
      if (
        next.teamId !== team ||
        next.documentId !== edition.documentId ||
        next.current !== (keep === 'team' ? s.local : s.original)
      )
        throw Error(t('library.sourceReadFailed'))
      location.hash = scopedLibraryLink(team, null, {
        documentId: edition.documentId,
        version: next.current,
      })
    } catch (e) {
      setError((e as Error).message)
    } finally {
      setBusy(false)
      refresh()
    }
  }
  if (!s)
    return (
      <RequestStatus
        error={state.error ?? (state.data ? t('library.sourceReadFailed') : undefined)}
        retry={refresh}
      />
    )
  if (s.current !== edition.version)
    return (
      <a
        href={scopedLibraryLink(team, null, { documentId: edition.documentId, version: s.current })}
      >
        {t('material.teamEdition')}
      </a>
    )
  return (
    <section>
      <button disabled={busy} onClick={() => edit(edition)}>
        {t('material.editTeam')}
      </button>
      {compare && (
        <>
          <h3>{t('material.compare')}</h3>
          {[baseline, published, edition].map((item, i) =>
            item ? (
              <details key={i}>
                <summary>
                  {t(
                    i === 0
                      ? 'material.base'
                      : i === 1
                        ? 'material.original'
                        : 'material.teamEdition',
                  )}{' '}
                  · v{item.version}
                </summary>
                <p>{item.title}</p>
                <pre>{item.body}</pre>
              </details>
            ) : null,
          )}
          {(!baseline || !published) && (
            <RequestStatus
              error={
                previous.error ??
                original.error ??
                ((previous.data && !baseline) || (original.data && !published)
                  ? t('library.sourceReadFailed')
                  : undefined)
              }
              retry={refresh}
            />
          )}
          <button disabled={busy || !published || !baseline} onClick={() => void resolve('team')}>
            {t('material.keepTeam')}
          </button>
          <button
            disabled={busy || !published || !baseline}
            onClick={() => void resolve('original')}
          >
            {t('material.useOriginal')}
          </button>
        </>
      )}
      {error && <p role="alert">{error}</p>}
    </section>
  )
}
