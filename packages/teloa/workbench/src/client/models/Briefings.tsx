import { useEffect, useState } from 'react'
import type {
  TeamDetail,
  BriefingConfiguration as Settings,
  WorkbenchBriefing as Brief,
} from '@teloa/protocol'
import { RequestStatus, useBusinessRead } from '../business/read.tsx'
import { useI18n } from '../i18n/provider.tsx'
import { teamRequest } from '../teams-client.ts'
import { directoryLink } from '../work/directory-route.ts'
import { useWorkChanges, type DirectoryOwner } from '../work/directory-data.ts'
import { useWorkbenchWrite } from '../use-workbench-write.ts'
import type { BeginSurfacePress } from '../use-surface-press.ts'
import css from '../work/TaskPage.module.css'

export function BriefingSettings({
  owner,
  onSessionRefresh,
}: {
  owner: DirectoryOwner
  onSessionRefresh: () => void
}) {
  const { t } = useI18n(),
    { revision, refresh } = useWorkChanges(owner, null, onSessionRefresh)
  const state = useBusinessRead<Settings>('/api/settings/briefings', revision, true),
    teams = useBusinessRead<{ teams: Pick<TeamDetail, 'id' | 'name' | 'isExample'>[] }>(
      '/api/teams',
      revision,
      true,
    )
  const [draft, setDraft] = useState<{ planId: string | null; teamIds: string[]; base: number }>(),
    [busy, setBusy] = useState(false),
    [error, setError] = useState('')
  if (!state.data || !teams.data) return <RequestStatus error={state.error ?? teams.error} />
  const live = state.data,
    selection = draft ?? { planId: live.planId, teamIds: live.teamIds, base: live.revision }
  return (
    <section>
      <h2>{t('workspaceModel.briefing')}</h2>
      <form
        className={css.form}
        onSubmit={async (e) => {
          e.preventDefault()
          if (busy || !draft || draft.base !== live.revision) return
          setBusy(true)
          setError('')
          try {
            await teamRequest('/api/settings/briefings', 'PUT', {
              expectedRevision: draft.base,
              planId: draft.planId,
              teamIds: draft.teamIds,
            })
            setDraft(undefined)
            refresh()
          } catch (e) {
            setError((e as Error).message)
            refresh()
          } finally {
            setBusy(false)
          }
        }}
      >
        <label>
          {t('workspaceModel.plan')}
          <select
            aria-label={t('workspaceModel.plan')}
            value={selection.planId ?? ''}
            onChange={(e) => setDraft({ ...selection, planId: e.target.value || null })}
          >
            <option value="">{t('workspaceModel.off')}</option>
            {live.plans.map((p) => (
              <option key={p.id} value={p.id}>
                {p.name} · {p.schedule} {p.timezone}
              </option>
            ))}
          </select>
        </label>
        {selection.planId && (
          <fieldset>
            <legend>{t('workspaceModel.teams')}</legend>
            {teams.data.teams
              .filter((v) => !v.isExample)
              .map((v) => (
                <label key={v.id}>
                  <input
                    type="checkbox"
                    checked={selection.teamIds.includes(v.id)}
                    onChange={(e) =>
                      setDraft({
                        ...selection,
                        teamIds: e.target.checked
                          ? [...selection.teamIds, v.id]
                          : selection.teamIds.filter((id) => id !== v.id),
                      })
                    }
                  />
                  {v.name}
                </label>
              ))}
          </fieldset>
        )}
        {draft && draft.base !== live.revision && (
          <button type="button" onClick={() => setDraft(undefined)}>
            {t('roleMemory.edit.current')}
          </button>
        )}
        {error && <p role="alert">{error}</p>}
        <button
          data-teloa-action="primary"
          type="submit"
          disabled={busy || !draft || draft.base !== live.revision}
        >
          {t('roleMemory.edit.save')}
        </button>
      </form>
    </section>
  )
}
export function HomeBriefings({
  begin,
  owner,
  revision,
  refresh,
}: {
  begin: BeginSurfacePress
  owner: DirectoryOwner
  revision: number
  refresh: () => void
}) {
  const { t } = useI18n(),
    data = useBusinessRead<{ items: Brief[] }>('/api/briefings', revision),
    write = useWorkbenchWrite(owner.sessionId, 'model')
  const [opened, setOpened] = useState<string | null>(null)
  useEffect(() => {
    if (opened && data.data && !data.data.items.some((b) => b.id === opened)) setOpened(null)
  }, [opened, data.data])
  const toggle = (id: string) => setOpened((current) => (current === id ? null : id))
  if (!data.data?.items.length) return null
  return (
    <section aria-label={t('workspaceModel.briefing')}>
      <h2>{t('workspaceModel.briefing')}</h2>
      {data.data.items.slice(0, 7).map((b) => (
        <details key={b.id} open={opened === b.id}>
          <summary
            onPointerDown={(e) => begin(e, () => toggle(b.id))}
            onClick={(e) => {
              e.preventDefault()
              toggle(b.id)
            }}
          >
            {b.day}
          </summary>
          {b.body && <p style={{ whiteSpace: 'pre-wrap' }}>{b.body}</p>}
          <a href={directoryLink('tasks', { item: b.taskId })}>{t('workspaceModel.openTask')}</a>
          {['unavailable', 'failed'].includes(b.status) && (
            <>
              <p>{b.reason}</p>
              <button
                disabled={write.busy}
                onClick={() =>
                  void write.send('/api/briefings/' + b.id + '/deliver', {}).then((v) => {
                    if (v) refresh()
                  })
                }
              >
                {t('workspaceModel.deliver')}
              </button>
            </>
          )}
        </details>
      ))}
      {write.error && <p role="alert">{write.error}</p>}
    </section>
  )
}
