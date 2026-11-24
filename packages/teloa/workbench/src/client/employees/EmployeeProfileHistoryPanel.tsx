import { useState } from 'react'
import type { EmployeeProfileHistory } from '@teloa/protocol'
import { RequestStatus, useBusinessRead } from '../business/read.tsx'
import { useI18n } from '../i18n/provider.tsx'

export function EmployeeProfileHistoryPanel({
  path,
  revision,
}: {
  path: string
  revision: number
}) {
  const { t, dateTime } = useI18n(),
    [open, setOpen] = useState(false),
    [before, setBefore] = useState<number | null>(null)
  const { data, error } = useBusinessRead<EmployeeProfileHistory>(
    open ? path + '/history' + (before === null ? '' : '?before=' + before) : null,
    revision,
    true,
  )
  return (
    <details onToggle={(e) => setOpen(e.currentTarget.open)}>
      <summary>{t('employeeProfile.history')}</summary>
      {open &&
        (data ? (
          <>
            <ol>
              {data.items.map((row) => (
                <li key={row.revision} data-profile-edition={row.revision}>
                  <strong>{row.name}</strong> · {t('employeeProfile.edition')} {row.revision}
                  {row.changedAt && (
                    <>
                      {' '}
                      · <time dateTime={row.changedAt}>{dateTime(row.changedAt)}</time>
                    </>
                  )}
                  <p>{row.duties}</p>
                  <small>{row.scope}</small>
                </li>
              ))}
            </ol>
            {data.nextBefore !== null && (
              <button type="button" onClick={() => setBefore(data.nextBefore)}>
                {t('employeeProfile.earlier')}
              </button>
            )}
            {before !== null && (
              <button type="button" onClick={() => setBefore(null)}>
                {t('employeeProfile.latest')}
              </button>
            )}
          </>
        ) : (
          <RequestStatus error={error} />
        ))}
    </details>
  )
}
