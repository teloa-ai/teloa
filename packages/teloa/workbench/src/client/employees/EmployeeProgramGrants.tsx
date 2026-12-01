import { useRef, useState } from 'react'
import {
  employeeScriptGrantRequest,
  type EmployeeScriptGrant,
  type EmployeeScriptGrantReceipt,
  type EmployeeScriptGrantRequest,
  type TeamDetail,
  type TeamProgramInspection,
  type TeamSkillProgram,
} from '@teloa/protocol'
import { RequestStatus, useBusinessRead } from '../business/read.tsx'
import { useI18n } from '../i18n/provider.tsx'
import { setWorkbenchHash, useRouteQuery } from '../route-query.ts'
import { teamRequest, TeamRequestError } from '../teams-client.ts'
import { useMousePress } from '../use-mouse-press.ts'
import { usePendingCommand } from '../use-pending-command.ts'
import {
  ScriptApplicationGrants,
  type ScriptApplicationAccess,
} from './ScriptApplicationGrants.tsx'

export function EmployeeProgramGrants({
  team,
  employee,
  session,
  applicationAccess,
}: {
  team: TeamDetail
  employee: string
  session: string
  applicationAccess: ScriptApplicationAccess
}) {
  const { t } = useI18n()
  const route = useRouteQuery('employees')
  const programs = team.resources.filter(
    (item) => item.resource.kind === 'skill' && item.resource.definition.program,
  )
  if (!programs.length) return null
  const selected = programs.find((item) => item.id === route.get('skillProgram'))
  return (
    <section aria-label={t('program.employeeScripts')}>
      <h4>{t('program.employeeScripts')}</h4>
      <label>
        {t('program.chooseSkill')}{' '}
        <select
          value={selected?.id ?? ''}
          onChange={(event) => {
            const next = new URLSearchParams(route)
            if (event.target.value) next.set('skillProgram', event.target.value)
            else next.delete('skillProgram')
            setWorkbenchHash('#employees?' + next, 'push')
          }}
        >
          <option value="" />
          {programs.map((p) => (
            <option key={p.id} value={p.id}>
              {p.resource.title} · {p.resource.version}
            </option>
          ))}
        </select>
      </label>
      {selected && (
        <ScriptGrants
          key={session + ':' + employee + ':' + selected.id}
          team={team.id}
          employee={employee}
          resource={selected.id}
          session={session}
          applicationAccess={applicationAccess}
        />
      )}
    </section>
  )
}
function ScriptGrants({
  team,
  employee,
  resource,
  session,
  applicationAccess,
}: {
  team: string
  employee: string
  resource: string
  session: string
  applicationAccess: ScriptApplicationAccess
}) {
  const { t } = useI18n()
  const program = '/api/teams/' + team + '/skills/' + resource + '/program'
  const grants = program + '/employees/' + employee + '/grants'
  const [revision, refresh] = useState(0)
  const [error, setError] = useState('')
  const [busy, setBusy] = useState(false)
  const lock = useRef(false)
  const mouse = useMousePress()
  const info = useBusinessRead<TeamSkillProgram>(program, revision)
  const fixed = info.data
  const manifest = useBusinessRead<TeamProgramInspection>(
    fixed?.file.state === 'verified'
      ? program + '/versions/' + fixed.versionId + '/artifacts/' + fixed.digest + '/manifest'
      : null,
    revision,
  )
  const read = useBusinessRead<{
    versionId: string
    digest: string
    grants: EmployeeScriptGrant[]
  }>(grants, revision)
  const { pending, remember, storageError } = usePendingCommand(
    'teloa:employee-script:' + session + ':' + grants,
    employeeScriptGrantRequest,
  )
  const declared = manifest.data?.manifest?.scripts.map((s) => s.id) ?? []
  const active = read.data?.grants ?? []
  // Keep the available revoke controls in place as the separate manifest request finishes.
  const grantedScripts = active.filter((grant) => grant.granted).map((grant) => grant.script)
  const scripts = [...new Set([...grantedScripts, ...declared])]
  async function decide(command: EmployeeScriptGrantRequest, review: boolean) {
    if (lock.current || (!review && !remember(command))) return
    lock.current = true
    setBusy(true)
    setError('')
    try {
      const result = review
        ? await teamRequest<EmployeeScriptGrantReceipt>(grants + '/' + command.requestId)
        : await teamRequest<EmployeeScriptGrantReceipt>(grants, 'POST', command)
      const saved = result.receipt
      if (
        result.versionId !== command.versionId ||
        result.digest !== command.digest ||
        saved.requestId !== command.requestId ||
        saved.script !== command.script ||
        saved.installationRevision !== command.installationRevision ||
        saved.granted !== command.granted ||
        saved.revision !== command.previousRevision + 1
      )
        throw Error(t('error.conflict'))
      remember(null)
    } catch (e) {
      const failure = e instanceof TeamRequestError ? e.status : undefined
      if (!review && failure && failure >= 400 && failure < 500 && ![408, 429].includes(failure))
        remember(null)
      setError(review && failure === 404 ? t('program.noReceipt') : (e as Error).message)
    } finally {
      lock.current = false
      setBusy(false)
      refresh((n) => n + 1)
    }
  }
  return (
    <>
      <p>
        <a
          href={
            '#market?' +
            new URLSearchParams({
              extensionDirectory: 'skills',
              skillTeam: team,
              skillProgram: resource,
            })
          }
        >
          {t('program.fixedVersion')}
        </a>
      </p>
      {fixed && read.data ? (
        <>
          <p>
            {t(
              fixed.permission?.granted
                ? 'program.allowed'
                : fixed.permission
                  ? 'program.revoked'
                  : 'program.noPermission',
            )}
          </p>
          {scripts.map((script) => {
            const grant = active.find((g) => g.script === script)
            // While the program is off, a previously recorded employee grant can still be withdrawn.
            const checked =
              !!grant?.granted &&
              (!fixed.permission?.granted ||
                grant.installationRevision === fixed.permission.revision)
            return (
              <label key={script} {...mouse}>
                <input
                  type="checkbox"
                  checked={checked}
                  disabled={
                    busy ||
                    !!pending ||
                    (!checked && !(fixed.permission?.granted && declared.includes(script)))
                  }
                  onChange={(event) =>
                    void decide(
                      {
                        requestId: crypto.randomUUID(),
                        versionId: fixed.versionId,
                        digest: fixed.digest,
                        script,
                        previousRevision: grant?.revision ?? 0,
                        installationRevision: fixed.permission?.revision ?? 0,
                        granted: event.target.checked,
                      },
                      false,
                    )
                  }
                />{' '}
                {script}
              </label>
            )
          })}
          {manifest.error && <RequestStatus error={manifest.error} />}
          {manifest.data && (
            <ScriptApplicationGrants
              program={manifest.data}
              access={applicationAccess}
              accountPath={program + '/employees/' + employee + '/application-accounts'}
              revision={revision}
            />
          )}
        </>
      ) : (
        <RequestStatus error={info.error ?? read.error} />
      )}
      {pending && (
        <>
          {pending !== 'damaged' && (
            <button
              type="button"
              {...mouse}
              disabled={busy}
              onClick={() => void decide(pending, true)}
            >
              {t('program.review')}
            </button>
          )}
          <button
            type="button"
            disabled={busy}
            onClick={() => {
              if (remember(null)) setError('')
            }}
          >
            {t('recovery.discard')}
          </button>
        </>
      )}
      {(error || storageError || pending === 'damaged') && (
        <p role="alert">{error || t(storageError || 'recovery.nextStep')}</p>
      )}
    </>
  )
}
