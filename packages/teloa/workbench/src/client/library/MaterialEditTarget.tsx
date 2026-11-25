import { useEffect, useRef, useState } from 'react'
import type { MaterialVersion } from '@teloa/protocol'
import { teamRequest } from '../teams-client.ts'
import { useI18n } from '../i18n/provider.tsx'
import { useMousePress } from '../use-mouse-press.ts'
import { scopedLibraryLink } from './scoped-route.ts'

export function MaterialEditTarget({
  edition,
  editOriginal,
}: {
  edition: MaterialVersion
  editOriginal: () => void
}) {
  const { t } = useI18n(),
    [targets, setTargets] = useState<{ id: string; name: string }[] | null>(null),
    [error, setError] = useState(''),
    [busy, setBusy] = useState(false)
  const editPress = useMousePress()
  const pending = useRef<AbortController>()
  useEffect(() => () => pending.current?.abort(), [])
  async function choose(team?: string) {
    pending.current?.abort()
    const request = new AbortController()
    pending.current = request
    setBusy(true)
    setError('')
    try {
      if (team) {
        const body = await teamRequest<MaterialVersion>(
          '/api/teams/' + team + '/materials/' + edition.documentId + '/current',
          'GET',
          undefined,
          request.signal,
        )
        if (request.signal.aborted) return
        location.hash = scopedLibraryLink(team, null, body)
        setTargets(null)
      } else {
        const data = await teamRequest<{ items: { id: string; name: string }[] }>(
          '/api/materials/' + edition.documentId + '/teams',
          'GET',
          undefined,
          request.signal,
        )
        if (request.signal.aborted) return
        if (data.items.length > 1) setTargets(data.items)
        else editOriginal()
      }
    } catch (e) {
      if (!request.signal.aborted) setError((e as Error).message)
    } finally {
      if (!request.signal.aborted) setBusy(false)
    }
  }
  return (
    <>
      <button {...editPress} disabled={busy} onClick={() => void choose()}>
        {t('material.edit')}
      </button>
      {targets && (
        <fieldset>
          <legend>{t('material.editWhere')}</legend>
          <button disabled={busy} onClick={editOriginal}>
            {t('material.original')}
          </button>
          {targets.map((team) => (
            <button key={team.id} disabled={busy} onClick={() => void choose(team.id)}>
              {team.name}
            </button>
          ))}
          <button
            onClick={() => {
              pending.current?.abort()
              setTargets(null)
              setBusy(false)
            }}
          >
            {t('market.common.cancel')}
          </button>
        </fieldset>
      )}
      {error && <p role="alert">{error}</p>}
    </>
  )
}
