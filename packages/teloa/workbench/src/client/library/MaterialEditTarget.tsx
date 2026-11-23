import { useState } from 'react'
import type { MaterialVersion } from '@teloa/protocol'
import { teamRequest } from '../teams-client.ts'
import { useI18n } from '../i18n/provider.tsx'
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
  async function choose(team?: string) {
    setBusy(true)
    setError('')
    try {
      if (team) {
        const body = await teamRequest<MaterialVersion>(
          '/api/teams/' + team + '/materials/' + edition.documentId + '/current',
        )
        location.hash = scopedLibraryLink(team, null, body)
        setTargets(null)
      } else {
        const data = await teamRequest<{ items: { id: string; name: string }[] }>(
          '/api/materials/' + edition.documentId + '/teams',
        )
        if (data.items.length > 1) setTargets(data.items)
        else editOriginal()
      }
    } catch (e) {
      setError((e as Error).message)
    } finally {
      setBusy(false)
    }
  }
  return (
    <>
      <button disabled={busy} onClick={() => void choose()}>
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
          <button onClick={() => setTargets(null)}>{t('market.common.cancel')}</button>
        </fieldset>
      )}
      {error && <p role="alert">{error}</p>}
    </>
  )
}
