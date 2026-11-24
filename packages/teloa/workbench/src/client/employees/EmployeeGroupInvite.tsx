import { useEffect, useRef, useState } from 'react'
import { Search, Users } from 'lucide-react'
import type { EmployeeActivityItem } from '@teloa/protocol'
import { useI18n } from '../i18n/provider.tsx'
import { ContextDrawer } from '../ContextDrawer.tsx'
import { useDirectoryPages } from '../work/directory-data.ts'
import { teamRequest } from '../teams-client.ts'
import { useWorkbenchWrite } from '../use-workbench-write.ts'
import { activityPath } from './EmployeeActivity.tsx'
import css from './EmployeeGroupInvite.module.css'

type Group = Extract<EmployeeActivityItem, { kind: 'group' }>
export function EmployeeGroupInvite({
  path,
  employee,
  session,
  revision,
  close,
  refresh,
}: {
  path: string
  employee: string
  session: string
  revision: number
  close: () => void
  refresh: () => void
}) {
  const { t } = useI18n()
  const search = useRef<HTMLInputElement>(null)
  const [query, setQuery] = useState(''),
    [filter, setFilter] = useState(''),
    [selected, setSelected] = useState<Group>()
  useEffect(() => {
    const timer = setTimeout(() => setFilter(query.trim()), 140)
    return () => clearTimeout(timer)
  }, [query])
  const result = useDirectoryPages<Group>(activityPath(path, 'invitations', filter), revision)
  const write = useWorkbenchWrite(session, 'group')
  const matched = result.page?.items.find((row) => row.id === selected?.id)
  const ready = filter === query.trim() && matched && matched.revision === selected?.revision
  async function save() {
    if (!selected || !ready) return
    const outcome = await write.send('/api/groups/' + selected.id + '/changes', {
      expectedRevision: selected.revision,
      change: { kind: 'member', employeeId: employee, active: true },
    })
    if (outcome) {
      refresh()
      close()
      return
    }
    // A lost acknowledgement may follow a committed membership change.
    try {
      const group = await teamRequest<{ members: { id: string }[] }>('/api/groups/' + selected.id)
      if (group.members.some((member) => member.id === employee)) close()
    } catch {
      /* Keep the selected group available for a retry. */
    }
    refresh()
  }
  return (
    <ContextDrawer
      title={t('employeeProfile.invite')}
      close={close}
      canClose={!write.busy}
      initialFocus={search}
    >
      <form
        className={css.form}
        onSubmit={(event) => {
          event.preventDefault()
          void save()
        }}
      >
        <div className={css.body}>
          <label className={css.search}>
            <Search aria-hidden size={16} />
            <input
              ref={search}
              type="search"
              maxLength={240}
              aria-label={t('employeeProfile.findGroup')}
              value={query}
              onChange={(e) => {
                setQuery(e.target.value)
                setSelected(undefined)
              }}
            />
          </label>
          {result.error && (
            <p role="alert">
              {t('business.home.directory.failed')}{' '}
              <button type="button" onClick={refresh}>
                {t('common.retry')}
              </button>
            </p>
          )}
          {(!result.page || filter !== query.trim()) && !result.error && (
            <p role="status">{t('business.home.directory.loading')}</p>
          )}
          {result.page && filter === query.trim() && (
            <fieldset className={css.groups}>
              <legend>{t('employeeProfile.groups')}</legend>
              {result.page.items.map((row) => (
                <label key={row.id} className={css.choice}>
                  <input
                    type="radio"
                    name="employee-group"
                    checked={!!ready && selected?.id === row.id}
                    onChange={() => setSelected(row)}
                  />
                  <Users size={16} aria-hidden />
                  <strong>{row.title}</strong>
                </label>
              ))}
              {!result.page.total && <p>{t('employeeProfile.noInvitations')}</p>}
              {result.page.next && (
                <button
                  type="button"
                  disabled={result.loadingMore}
                  onClick={() => void result.more()}
                >
                  {t('task.directory.more')}
                </button>
              )}
            </fieldset>
          )}
          {write.error && <p role="alert">{write.error}</p>}
        </div>
        <footer className={css.footer}>
          <div className={css.actions}>
            <button type="button" disabled={write.busy} onClick={close}>
              {t('team.form.cancel')}
            </button>
            <button type="submit" className={css.primary} disabled={!ready || write.busy}>
              {t('employeeProfile.joinGroup')}
            </button>
          </div>
        </footer>
      </form>
    </ContextDrawer>
  )
}
