import { useState } from 'react'
import type { InstalledHandoffRule, TeamDetail } from '@teloa/protocol'
import { useI18n } from '../../i18n/provider.tsx'
import { useBusinessRead, RequestStatus } from '../../business/read.tsx'
import { useWorkbenchWrite } from '../../use-workbench-write.ts'
import { RuleDetails } from './RuleDetails.tsx'
import { RuleEditor } from './RuleEditor.tsx'
import css from '../TaskPage.module.css'

function Binding({
  team,
  rule,
  refresh,
}: {
  team: string
  rule: InstalledHandoffRule
  refresh: () => void
}) {
  const { t } = useI18n(),
    [pick, setPick] = useState(rule.employeeId ?? ''),
    write = useWorkbenchWrite(team + rule.definition.key, 'handoff')
  async function bind(employeeId: string | null) {
    await write.send(
      '/api/teams/' +
        team +
        '/handoff-rules/' +
        encodeURIComponent(rule.definition.key) +
        '/binding',
      { employeeId, expectedRevision: rule.revision },
    )
    refresh()
  }
  return (
    <div className={css.form}>
      <label>
        {t('workHandoff.recipient')}
        <select
          aria-label={t('workHandoff.recipient')}
          value={pick}
          onChange={(e) => setPick(e.target.value)}
        >
          <option value="">{t('rule.inactive')}</option>
          {rule.candidates.map((m) => (
            <option key={m.id} value={m.id} disabled={!m.active}>
              {m.teamName} · {m.name}
            </option>
          ))}
        </select>
      </label>
      <div className={css.buttons}>
        <button
          type="button"
          disabled={
            write.busy ||
            pick === rule.employeeId ||
            !rule.candidates.some((c) => c.active && c.id === pick)
          }
          onClick={() => void bind(pick)}
        >
          {t('rule.enable')}
        </button>
        {rule.employeeId && (
          <button type="button" disabled={write.busy} onClick={() => void bind(null)}>
            {t('rule.disable')}
          </button>
        )}
      </div>
      {write.error && <p role="alert">{write.error}</p>}
    </div>
  )
}

export function TeamRules({ team }: { team: TeamDetail }) {
  const { t } = useI18n(),
    [revision, setRevision] = useState(0),
    [edit, setEdit] = useState<string | null>(null)
  const read = useBusinessRead<{ items: InstalledHandoffRule[] }>(
    '/api/teams/' + team.id + '/handoff-rules',
    revision,
    true,
  )
  const refresh = () => setRevision((n) => n + 1)
  return (
    <details>
      <summary>{t('rule.title')}</summary>
      {!read.data ? (
        <RequestStatus error={read.error} />
      ) : (
        <>
          {read.data.items.map((rule) => (
            <section className={css.block} key={rule.definition.key}>
              <h3>{rule.definition.title}</h3>
              <RuleDetails rule={rule.definition} />
              <Binding key={rule.revision} team={team.id} rule={rule} refresh={refresh} />
              <button type="button" onClick={() => setEdit(rule.definition.key)}>
                {t('rule.edit')}
              </button>
            </section>
          ))}
          <button type="button" onClick={() => setEdit('')}>
            {t('rule.add')}
          </button>
          {edit !== null && (
            <RuleEditor
              team={team}
              installed={read.data.items.find((r) => r.definition.key === edit)}
              refresh={refresh}
              close={() => setEdit(null)}
            />
          )}
        </>
      )}
    </details>
  )
}
