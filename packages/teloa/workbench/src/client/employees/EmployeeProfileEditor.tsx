import type { EmployeeProfile, EmployeeProfileFields } from '@teloa/protocol'
import { ContextDrawer } from '../ContextDrawer.tsx'
import { EmployeeAvatarPicker } from './EmployeeAvatarPicker.tsx'
import { useI18n } from '../i18n/provider.tsx'
import { useLightDraft } from '../light-dialog-drafts.ts'
import { useWorkbenchWrite } from '../use-workbench-write.ts'
import css from '../work/TaskPage.module.css'
import teamCss from '../TeamPage.module.css'

function editable({ name, duties, scope, avatarKey, revision }: EmployeeProfile) {
  return { name, duties, scope, avatarKey, expectedRevision: revision }
}
export function EmployeeProfileEditor({
  profile,
  path,
  session,
  close,
  refresh,
}: {
  profile: EmployeeProfile
  path: string
  session: string
  close: () => void
  refresh: () => void
}) {
  const { t } = useI18n(),
    write = useWorkbenchWrite(session, 'employee-profile')
  const [draft, setDraft, clearDraft] = useLightDraft(
    'employee-profile:' + session + ':' + profile.employeeId,
    () => editable(profile),
  )
  const stale = draft.expectedRevision !== profile.revision
  const changed =
    draft.name.trim() !== profile.name ||
    draft.duties.trim() !== profile.duties ||
    draft.scope.trim() !== profile.scope ||
    draft.avatarKey !== profile.avatarKey
  const patch = (values: Partial<EmployeeProfileFields>) =>
    setDraft((previous) => ({ ...previous, ...values }))
  const save = async () => {
    const receipt = await write.send<{ revision: number }>(path, draft, 'PUT')
    if (receipt) {
      clearDraft()
      refresh()
      close()
    } else refresh()
  }
  return (
    <ContextDrawer
      compact
      title={t('employeeProfile.profileEditTitle')}
      close={close}
      canClose={!write.busy}
    >
      <form
        className={css.form + ' ' + teamCss.profileEditor}
        onSubmit={(e) => {
          e.preventDefault()
          if (!write.busy && !stale && changed) void save()
        }}
      >
        {write.error && (
          <p role="alert">
            {write.error === 'employee_profile_changed'
              ? t('employeeProfile.changed')
              : write.error}
          </p>
        )}
        {stale && (
          <div role="status">
            <p>{t('employeeProfile.changed')}</p>
            <p>
              {t('employeeProfile.edition')} {profile.revision} · {profile.name} · {profile.duties}{' '}
              · {profile.scope}
            </p>
            <button
              type="button"
              disabled={write.busy}
              onClick={() => {
                setDraft(editable(profile))
                write.clearError()
              }}
            >
              {t('employeeProfile.useCurrent')}
            </button>
            {write.error && !write.status && (
              <button type="button" disabled={write.busy} onClick={() => void save()}>
                {t('employeeProfile.retry')}
              </button>
            )}
          </div>
        )}
        <fieldset disabled={write.busy} className={teamCss.formBody}>
          <label>
            {t('team.form.name')}
            <input
              required
              maxLength={240}
              value={draft.name}
              onChange={(e) => patch({ name: e.target.value })}
            />
          </label>
          <EmployeeAvatarPicker
            value={draft.avatarKey ?? undefined}
            name={draft.name}
            onChange={(avatarKey) => patch({ avatarKey })}
          />
          <label>
            {t('team.form.mission')}
            <textarea
              required
              maxLength={32000}
              rows={5}
              value={draft.duties}
              onChange={(e) => patch({ duties: e.target.value })}
            />
          </label>
          <label>
            {t('employeeProfile.scope')}
            <textarea
              required
              maxLength={32000}
              rows={2}
              value={draft.scope}
              onChange={(e) => patch({ scope: e.target.value })}
            />
          </label>
          <p className={css.muted}>{t('team.form.scopeNote')}</p>
          <footer className={css.buttons}>
            <button type="button" onClick={close}>
              {t('team.form.cancel')}
            </button>
            <button
              type="submit"
              disabled={
                stale ||
                !changed ||
                !draft.name.trim() ||
                !draft.duties.trim() ||
                !draft.scope.trim()
              }
            >
              {t('employeeProfile.save')}
            </button>
          </footer>
        </fieldset>
      </form>
    </ContextDrawer>
  )
}
