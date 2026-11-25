import { useEffect, useRef, useState } from 'react'
import { Plus, Search, ShieldCheck, X } from 'lucide-react'
import type { GroupDetail } from '@teloa/protocol'
import { MemberFileGrants } from './files/MemberFileGrants.tsx'
import { useI18n } from '../i18n/provider.tsx'
import { EmployeeAvatar } from '../EmployeeAvatar.tsx'
import layout from './CollaborationPage.module.css'
import css from './GroupMembersPanel.module.css'

export function GroupMembersPanel({
  group,
  edit,
  revision,
  refreshed,
  close,
}: {
  group: GroupDetail
  revision: number
  refreshed: () => void
  edit: () => void
  close: () => void
}) {
  const { t } = useI18n(),
    [query, setQuery] = useState(''),
    pane = useRef<HTMLElement>(null)
  useEffect(() => {
    const opener = document.activeElement
    pane.current?.focus()
    return () => {
      if (opener instanceof HTMLElement && opener.isConnected) opener.focus({ preventScroll: true })
    }
  }, [])
  const [grantId, setGrantId] = useState('')
  const employee = group.members.find((m) => m.id === grantId)
  const rows = [
    { id: 'self', name: t('collaboration.message.self'), teamName: '' },
    ...group.members,
  ].filter((m) =>
    (m.name + ' ' + m.teamName).toLocaleLowerCase().includes(query.trim().toLocaleLowerCase()),
  )
  return (
    <aside
      className={layout.panel}
      ref={pane}
      tabIndex={-1}
      aria-label={t('group.panel.members')}
      onKeyDown={(e) => {
        if (e.key === 'Escape') {
          e.stopPropagation()
          close()
        }
      }}
    >
      <section className={css.panel}>
        <header className={css.header}>
          <h3>
            {t('group.panel.members')} <span>{group.members.length + 1}</span>
          </h3>
          <button type="button" aria-label={t('collaboration.form.addMembers')} onClick={edit}>
            <Plus size={16} />
          </button>
          <button type="button" aria-label={t('collaboration.panel.close')} onClick={close}>
            <X size={16} />
          </button>
        </header>
        <label className={css.search}>
          <Search size={16} />
          <input
            aria-label={t('group.members.search')}
            placeholder={t('group.members.search')}
            value={query}
            onChange={(e) => setQuery(e.target.value)}
          />
        </label>
        <div className={css.rows}>
          {rows.map((m) => (
            <div className={css.row} key={m.id}>
              <div className={css.person}>
                {m.id === 'self' ? (
                  <span className={css.human}>{m.name.slice(0, 1)}</span>
                ) : (
                  <EmployeeAvatar size="md" />
                )}
                <span className={css.identity}>
                  <strong>{m.name}</strong>
                  <small>
                    {[
                      m.teamName,
                      m.id === group.coordinatorId ? t('templateShare.coordinator') : '',
                    ]
                      .filter(Boolean)
                      .join(' · ')}
                  </small>
                </span>
              </div>
              {m.id !== 'self' && (
                <div className={css.actions}>
                  <button
                    type="button"
                    aria-label={t('group.members.grantAria', { name: m.name })}
                    onClick={() => setGrantId(m.id)}
                  >
                    <ShieldCheck size={14} />
                    {t('group.members.grant')}
                  </button>
                </div>
              )}
            </div>
          ))}
          {!rows.length && <p>{t('collaboration.form.noMemberMatch')}</p>}
        </div>
      </section>
      {employee && (
        <MemberFileGrants
          key={group.id + employee.id}
          group={group.id}
          employee={employee}
          revision={revision}
          close={() => setGrantId('')}
          saved={() => {
            setGrantId('')
            refreshed()
          }}
        />
      )}
    </aside>
  )
}
