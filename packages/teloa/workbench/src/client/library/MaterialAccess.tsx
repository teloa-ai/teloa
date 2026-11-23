import { useState } from 'react'
import type { MaterialUse, MaterialVersion, TeamDetail } from '@teloa/protocol'
import { useI18n } from '../i18n/provider.tsx'
import { RequestStatus, useBusinessRead } from '../business/read.tsx'
import { scopedLibraryLink } from './scoped-route.ts'
import { EmployeeMaterialAccess } from './EmployeeMaterialAccess.tsx'
import { teamRequest } from '../teams-client.ts'

export function MaterialAccess({
  version,
  onChange,
  followSource = false,
}: {
  version: MaterialVersion
  onChange: () => void
  followSource?: boolean
}) {
  const { t } = useI18n(),
    [team, setTeam] = useState(''),
    [busy, setBusy] = useState(false),
    [error, setError] = useState(''),
    [refresh, setRefresh] = useState(0)
  const listing = useBusinessRead<{ teams: Pick<TeamDetail, 'id' | 'name' | 'isExample'>[] }>(
    '/api/teams',
  )
  const path = team ? '/api/teams/' + team + '/materials/' + version.documentId + '/use' : null
  const use = useBusinessRead<MaterialUse>(path, refresh)
  async function change(run: () => Promise<unknown>) {
    if (busy) return
    setBusy(true)
    setError('')
    try {
      await run()
      onChange()
    } catch (e) {
      setError((e as Error).message)
    } finally {
      setBusy(false)
      setRefresh((n) => n + 1)
    }
  }
  function apply(mode: 'fixed' | 'follow' | 'remove', searchable = use.data?.searchable ?? false) {
    if (!path || !use.data) return
    void change(() =>
      teamRequest(path, 'PUT', {
        expectedRevision: use.data!.revision,
        use:
          mode === 'remove'
            ? { mode }
            : mode === 'fixed'
              ? { mode, version: version.version, searchable }
              : { mode, searchable },
      }),
    )
  }
  return (
    <section>
      <h3>{t('material.use')}</h3>
      <label>
        <input
          type="checkbox"
          checked={version.distributable}
          disabled={busy}
          onChange={(e) => {
            const allowed = e.target.checked
            void change(() =>
              teamRequest(
                '/api/materials/' +
                  version.documentId +
                  '/versions/' +
                  version.version +
                  '/distribution',
                'PUT',
                { expectedRevision: version.distributionRevision, allowed },
              ),
            )
          }}
        />
        {t('material.distribute', { version: version.version })}
      </label>
      <label>
        {t('material.team')}
        <select
          aria-label={t('material.team')}
          value={team}
          disabled={busy}
          onChange={(e) => setTeam(e.target.value)}
        >
          <option value="">{t('material.chooseTeam')}</option>
          {listing.data?.teams
            .filter((item) => !item.isExample)
            .map((item) => (
              <option key={item.id} value={item.id}>
                {item.name}
              </option>
            ))}
        </select>
      </label>
      {path &&
        (use.data ? (
          <div>
            <p>
              {use.data.active
                ? use.data.version === null
                  ? t('material.follow')
                  : t('material.fixed', { version: use.data.version })
                : t('material.unshared')}
            </p>
            {(followSource ? (['follow', 'fixed'] as const) : (['fixed', 'follow'] as const)).map(
              (mode) => (
                <button key={mode} disabled={busy} onClick={() => apply(mode)}>
                  {mode === 'follow'
                    ? t(followSource && !use.data?.active ? 'tracked.join' : 'material.follow')
                    : t('material.fixed', { version: version.version })}
                </button>
              ),
            )}
            {use.data.active && (
              <>
                <label>
                  <input
                    type="checkbox"
                    checked={use.data.searchable}
                    disabled={busy}
                    onChange={(e) => {
                      const current = use.data!,
                        searchable = e.target.checked
                      void change(() =>
                        teamRequest(path, 'PUT', {
                          expectedRevision: current.revision,
                          use:
                            current.version === null
                              ? { mode: 'follow', searchable }
                              : { mode: 'fixed', version: current.version, searchable },
                        }),
                      )
                    }}
                  />
                  {t('material.searchable')}
                </label>
                <a
                  href={scopedLibraryLink(team, null, {
                    documentId: version.documentId,
                    version: use.data.localVersion ?? use.data.version ?? 0,
                  })}
                >
                  {t('material.teamEdition')}
                </a>
                <EmployeeMaterialAccess
                  key={team + '/' + version.documentId}
                  team={team}
                  document={version.documentId}
                />
                <button disabled={busy} onClick={() => apply('remove')}>
                  {t('material.revoke')}
                </button>
              </>
            )}
          </div>
        ) : (
          <RequestStatus error={use.error} />
        ))}
      {error && <p role="alert">{error}</p>}
    </section>
  )
}
