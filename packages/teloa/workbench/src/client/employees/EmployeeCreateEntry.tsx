import { useEffect, useState } from 'react'
import { hash } from 'fast-sha256'
import { Plus } from 'lucide-react'
import type { ResourceDraftReceipt, TeamDetail, TeamPackage } from '@teloa/protocol'
import { ContextDrawer } from '../ContextDrawer.tsx'
import { readDraft, saveDraft } from '../conversation/drafts.ts'
import { useI18n } from '../i18n/provider.tsx'
import { EntryDrafts } from '../resource-drafts/EntryDrafts.tsx'
import { PrepareDescription } from '../resource-drafts/PrepareDescription.tsx'
import { authoringLink } from '../resource-drafts/links.ts'
import { useWorkbenchWrite } from '../use-workbench-write.ts'
import form from '../resource-drafts/BusinessSetupManualEditor.module.css'
import entry from '../applications/CreateEntry.module.css'
import drawer from '../applications/MarketTemplateCreator.module.css'
import roster from '../TeamPage.module.css'

type Team = Pick<TeamDetail, 'id' | 'name' | 'isExample'>
type EmployeeFields = { key: string; name: string; duties: string; scope: string }
function blankFields(): EmployeeFields {
  return { key: 'employee-' + crypto.randomUUID(), name: '', duties: '', scope: '' }
}
function initialFields(session: string, storage: string): EmployeeFields {
  try {
    const parsed = JSON.parse(readDraft(session, storage, 'resource')) as EmployeeFields
    if (
      parsed &&
      /^employee-[a-f0-9-]{36}$/.test(parsed.key) &&
      [parsed.name, parsed.duties, parsed.scope].every((value) => typeof value === 'string')
    )
      return parsed
  } catch {
    /* A new hire starts a new local draft. */
  }
  return blankFields()
}
function employeeDefinition({ key, name, duties, scope }: EmployeeFields): TeamPackage {
  const title = name.trim()
  const identity = { key, title, source: 'authored', version: '1.0.0', description: title }
  return {
    format: 'teloa.team/v1',
    ...identity,
    resources: [
      {
        ...identity,
        kind: 'employee-template',
        dependencies: [],
        definition: { duties: duties.trim(), scope: scope.trim(), needsModel: true },
      },
    ],
  }
}

function EmployeeDraftForm({ session, team }: { session: string; team: Team }) {
  const { t } = useI18n()
  const storage = 'hire-form-' + team.id
  const [fields, setFields] = useState(() => initialFields(session, storage))
  const write = useWorkbenchWrite(session + ':hire:' + team.id, 'resource-draft')
  function update(part: Partial<EmployeeFields>) {
    const next = { ...fields, ...part }
    setFields(next)
    saveDraft(session, storage, 'resource', JSON.stringify(next))
  }
  async function prepare() {
    const definition = employeeDefinition(fields)
    const result = await write.send<ResourceDraftReceipt>('/api/resource-drafts', {
      teamId: team.id,
      origin: 'employees',
      title: definition.title,
      source: { kind: 'manual', document: JSON.stringify(definition, null, 2) },
    })
    if (result) {
      saveDraft(session, storage, 'resource', '')
      location.hash = authoringLink(team.id, 'employees', result.id)
    }
  }
  return (
    <form
      className={form.editor}
      onSubmit={(e) => {
        e.preventDefault()
        void prepare()
      }}
    >
      <fieldset disabled={write.busy}>
        <legend>{t('create.option.form')}</legend>
        <label>
          {t('team.form.name')}
          <input
            required
            maxLength={240}
            value={fields.name}
            onChange={(e) => update({ name: e.target.value })}
          />
        </label>
        <label>
          {t('business.manual.duty')}
          <textarea
            required
            maxLength={32000}
            value={fields.duties}
            onChange={(e) => update({ duties: e.target.value })}
          />
        </label>
        <label>
          {t('employeeProfile.scope')}
          <textarea
            required
            maxLength={32000}
            value={fields.scope}
            onChange={(e) => update({ scope: e.target.value })}
          />
        </label>
        <button
          type="submit"
          disabled={!fields.name.trim() || !fields.duties.trim() || !fields.scope.trim()}
        >
          {t('resourceDraft.save')}
        </button>
      </fieldset>
      {write.error && <p role="alert">{write.error}</p>}
    </form>
  )
}

function TeamHireOptions({ session, team }: { session: string; team: Team }) {
  const { t } = useI18n(),
    [manual, showManual] = useState(false),
    [revision, refresh] = useState(0)
  return (
    <section className={entry.entry} aria-label={t('team.form.newRole')}>
      <PrepareDescription
        scope={session}
        storageKey={'hire-description-' + team.id}
        placeholder={t('create.sentence.placeholder.employee')}
        format={(sentence) =>
          [
            t('employeeHire.prepare', { team: team.name }),
            sentence,
            JSON.stringify(
              employeeDefinition({
                key:
                  'employee-' +
                  Array.from(
                    hash(new TextEncoder().encode(team.id + '\n' + sentence)).slice(0, 12),
                    (byte) => byte.toString(16).padStart(2, '0'),
                  ).join(''),
                name: t('team.form.name'),
                duties: t('business.manual.duty'),
                scope: t('employeeProfile.scope'),
              }),
            ),
          ].join('\n\n')
        }
      />
      <div className={entry.options}>
        <button
          className={entry.option}
          type="button"
          aria-expanded={manual}
          onClick={() => showManual(!manual)}
        >
          {t('create.option.form')}
        </button>
        <a
          className={entry.option}
          href={'#market?' + new URLSearchParams({ type: 'employees', hireTeam: team.id })}
        >
          {t('create.option.market')}
        </a>
      </div>
      {manual && <EmployeeDraftForm session={session} team={team} />}
      <EntryDrafts
        key={revision}
        group="employee-template"
        team={team.id}
        template={false}
        refresh={() => refresh((n) => n + 1)}
      />
    </section>
  )
}

export function EmployeeCreateEntry({
  session,
  teams,
  selected,
}: {
  session: string
  teams: readonly Team[]
  selected?: string | undefined
}) {
  const { t } = useI18n(),
    [open, show] = useState(false),
    [choice, choose] = useState('')
  useEffect(() => {
    if (!open) return
    const origin = location.hash
    const leave = (event: HashChangeEvent) => {
      if ((event.newURL ? new URL(event.newURL).hash : location.hash) !== origin) show(false)
    }
    window.addEventListener('hashchange', leave)
    return () => window.removeEventListener('hashchange', leave)
  }, [open])
  const formal = teams.filter((row) => !row.isExample)
  const team = formal.find((row) => row.id === (selected || choice))
  return (
    <>
      <button
        type="button"
        className={roster.rosterHire}
        disabled={!formal.length || (!!selected && !team)}
        onClick={() => {
          choose('')
          show(true)
        }}
      >
        <Plus size={16} aria-hidden />
        {t('team.action.new')}
      </button>
      {open && (
        <ContextDrawer title={t('team.form.newRole')} close={() => show(false)}>
          <div className={drawer.body}>
            {selected && team ? (
              <p className={entry.notice}>
                {t('business.more.team')} · {team.name}
              </p>
            ) : (
              <label>
                {t('resourceDraft.target')}
                <select value={team?.id ?? ''} onChange={(e) => choose(e.target.value)}>
                  <option value="">{t('material.chooseTeam')}</option>
                  {formal.map((row) => (
                    <option key={row.id} value={row.id}>
                      {row.name}
                    </option>
                  ))}
                </select>
              </label>
            )}
            {team && <TeamHireOptions key={team.id} session={session} team={team} />}
          </div>
        </ContextDrawer>
      )}
    </>
  )
}
