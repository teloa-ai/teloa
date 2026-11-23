import { useState } from 'react'
import type { MaterialGrantView } from '@teloa/protocol'
import { RequestStatus, useBusinessRead } from '../business/read.tsx'
import { useI18n } from '../i18n/provider.tsx'
import { teamRequest } from '../teams-client.ts'
import { scopedLibraryLink } from './scoped-route.ts'

export function EmployeeMaterialAccess({ team, document }: { team: string; document: string }) {
  const { t } = useI18n()
  const base = '/api/teams/' + team + '/materials/' + document + '/employees'
  const [revision, setRevision] = useState(0),
    [saving, setSaving] = useState(false),
    [error, setError] = useState('')
  const grants = useBusinessRead<{ items: MaterialGrantView[] }>(base, revision)
  async function change(row: MaterialGrantView, access: string) {
    if (saving) return
    setSaving(true)
    setError('')
    try {
      await teamRequest(base + '/' + row.id, 'PUT', { access, expectedRevision: row.revision })
    } catch (e) {
      setError((e as Error).message)
    } finally {
      setSaving(false)
      setRevision((n) => n + 1)
    }
  }
  return (
    <fieldset>
      <legend>{t('material.employeeAccess')}</legend>
      {grants.data ? (
        grants.data.items.map((row) => (
          <div key={row.id}>
            <label>
              {row.name}
              <select
                aria-label={t('material.employeeAccess') + ' · ' + row.name}
                value={row.access}
                disabled={saving}
                onChange={(e) => void change(row, e.target.value)}
              >
                <option value="none">{t('material.none')}</option>
                <option value="read" disabled={row.status === 'retired'}>
                  {t('material.read')}
                </option>
                <option value="edit" disabled={row.status === 'retired'}>
                  {t('material.editAccess')}
                </option>
              </select>
            </label>
            {row.status === 'active' && (
              <a href={scopedLibraryLink(team, row.id)}>
                {t('material.previewEmployee', { name: row.name })}
              </a>
            )}
          </div>
        ))
      ) : (
        <RequestStatus error={grants.error} />
      )}
      {error && <p role="alert">{error}</p>}
    </fieldset>
  )
}
