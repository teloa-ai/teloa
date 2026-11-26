import { useRef, useState } from 'react'
import clsx from 'clsx'
import { Search } from 'lucide-react'
import type { GroupDetail, GroupParticipant } from '@teloa/protocol'
import { ContextDrawer } from '../ContextDrawer.tsx'
import { EmployeeAvatar } from '../EmployeeAvatar.tsx'
import { useI18n } from '../i18n/provider.tsx'
import { useBusinessRead, RequestStatus } from '../business/read.tsx'
import { useWorkbenchWrite } from '../use-workbench-write.ts'
import css from './CollaborationPage.module.css'

export function GroupSettings({
  group,
  scope,
  revision,
  initialMembers,
  close,
  saved,
}: {
  group: GroupDetail | null
  scope: string
  revision: number
  initialMembers: boolean
  close: () => void
  saved: (id: string) => void
}) {
  const { t } = useI18n(),
    nameField = useRef<HTMLInputElement>(null)
  const [name, setName] = useState(group?.name ?? ''),
    [selection, setSelection] = useState(group?.members.map((m) => m.id) ?? [])
  const [purpose, setPurpose] = useState(group?.purpose ?? '')
  const [announcement, setAnnouncement] = useState(group?.announcement ?? '')
  const [coordinator, setCoordinator] = useState(group?.coordinatorId ?? ''),
    [showHistory, setShowHistory] = useState(group?.historyVisible ?? false)
  const [query, setQuery] = useState(''),
    [tab, setTab] = useState<'info' | 'members' | 'rules'>(initialMembers ? 'members' : 'info')
  const people = useBusinessRead<{ employees: GroupParticipant[] }>(
    '/api/groups/participants',
    revision,
    true,
  )
  const { send, busy, error } = useWorkbenchWrite(scope, 'group')
  const fields = {
    name: name.trim(),
    employeeIds: [...selection].sort(),
    coordinatorId: selection.includes(coordinator) ? coordinator : null,
  }
  const creating = !group
  async function submit() {
    if (creating && tab === 'info') {
      setTab('members')
      return
    }
    if (group) {
      const change = await send<{ revision: number }>('/api/groups/' + group.id + '/changes', {
        expectedRevision: group.revision,
        change: { kind: 'settings', ...fields, purpose, announcement, historyVisible: showHistory },
      })
      if (change) saved(group.id)
    } else {
      const created = await send<{ id: string }>('/api/groups', {
        ...fields,
        ...(purpose.trim() ? { purpose } : {}),
      })
      if (created) saved(created.id)
    }
  }
  const candidates = people.data?.employees ?? [],
    filtered = candidates.filter((p) =>
      (p.teamName + ' ' + p.name).toLowerCase().includes(query.trim().toLowerCase()),
    )
  return (
    <ContextDrawer
      title={t(creating ? 'collaboration.action.new' : 'collaboration.form.edit')}
      close={close}
      canClose={!busy}
      className={clsx(css.dialog, css.groupDialog)}
      initialFocus={nameField}
    >
      <form
        onSubmit={(e) => {
          e.preventDefault()
          void submit()
        }}
      >
        <nav className={css.settingsTabs} aria-label={t('collaboration.form.edit')}>
          {(creating
            ? (['info', 'members'] as const)
            : (['info', 'members', 'rules'] as const)
          ).map((k) => (
            <button
              key={k}
              type="button"
              aria-current={k === tab ? 'step' : undefined}
              disabled={busy || (creating && k === 'members' && !name.trim())}
              onClick={() => setTab(k)}
            >
              {t('collaboration.form.tab.' + k)}
            </button>
          ))}
        </nav>
        <div className={css.groupFormBody}>
          <section hidden={tab !== 'info'} className={css.groupInfoFields}>
            <label>
              {t('collaboration.form.name')}
              <input
                ref={nameField}
                required
                maxLength={160}
                value={name}
                onChange={(e) => setName(e.target.value)}
              />
            </label>
            <label>
              {t('group.settings.purpose')}
              <input maxLength={240} value={purpose} onChange={(e) => setPurpose(e.target.value)} />
            </label>
            {group && (
              <label>
                {t('collaboration.form.announcement')}
                <textarea
                  maxLength={4000}
                  value={announcement}
                  onChange={(e) => setAnnouncement(e.target.value)}
                  placeholder={t('collaboration.form.announcementPlaceholder')}
                />
              </label>
            )}
          </section>
          <section hidden={tab !== 'members'}>
            <label className={css.memberSearch}>
              <Search size={16} />
              <input
                aria-label={t('collaboration.form.searchMembers')}
                placeholder={t('collaboration.form.searchMembers')}
                value={query}
                onChange={(e) => setQuery(e.target.value)}
              />
            </label>
            <fieldset className={css.groupMembers}>
              <legend>{t('collaboration.form.selectMembers')}</legend>
              <div className={css.groupMemberChoice}>
                <span className={css.avatar}>{t('collaboration.message.self').slice(0, 1)}</span>
                <span>{t('collaboration.message.self')}</span>
              </div>
              {filtered.map((p) => (
                <label key={p.id} className={css.groupMemberChoice}>
                  <EmployeeAvatar size="md" />
                  <span className={css.memberIdentity}>
                    <strong>{p.name}</strong>
                    <small>{p.teamName}</small>
                  </span>
                  <input
                    type="checkbox"
                    checked={selection.includes(p.id)}
                    disabled={busy}
                    onChange={(e) => {
                      setSelection(
                        e.target.checked
                          ? [...selection, p.id]
                          : selection.filter((id) => id !== p.id),
                      )
                      if (!e.target.checked && p.id === coordinator) setCoordinator('')
                    }}
                  />
                </label>
              ))}
              {!people.data ? (
                <RequestStatus error={people.error} />
              ) : (
                !filtered.length && (
                  <p className={css.hint}>
                    {t(
                      query
                        ? 'collaboration.form.noMemberMatch'
                        : 'collaboration.form.noCandidates',
                    )}
                  </p>
                )
              )}
            </fieldset>
            <label>
              {t('templateShare.coordinator')}
              <select
                value={fields.coordinatorId ?? ''}
                onChange={(e) => setCoordinator(e.target.value)}
              >
                <option value="">{t('templateShare.noCoordinator')}</option>
                {candidates
                  .filter((p) => selection.includes(p.id))
                  .map((p) => (
                    <option key={p.id} value={p.id}>
                      {p.teamName} · {p.name}
                    </option>
                  ))}
              </select>
            </label>
          </section>
          {group && (
            <section hidden={tab !== 'rules'} className={css.groupRules}>
              <label className={css.groupRule}>
                <span>{t('collaboration.form.rule.history')}</span>
                <input
                  type="checkbox"
                  checked={showHistory}
                  onChange={(e) => setShowHistory(e.target.checked)}
                />
              </label>
              <p className={css.boundary}>{t('collaboration.form.ruleBoundary')}</p>
            </section>
          )}
        </div>
        {error && (
          <p role="alert" className={css.groupFormError}>
            {error}
          </p>
        )}
        <footer>
          <button
            type="button"
            className={css.secondary}
            disabled={busy}
            onClick={creating && tab === 'members' ? () => setTab('info') : close}
          >
            {t(
              creating && tab === 'members'
                ? 'collaboration.form.back'
                : 'collaboration.form.cancel',
            )}
          </button>
          <button
            type="submit"
            className={css.primary}
            disabled={busy || !name.trim() || (creating && tab === 'members' && !selection.length)}
          >
            {t(
              creating
                ? tab === 'info'
                  ? 'collaboration.form.next'
                  : 'collaboration.action.new'
                : 'collaboration.form.saveSettings',
            )}
          </button>
        </footer>
      </form>
    </ContextDrawer>
  )
}
