import { useEffect, useRef, useState } from 'react'
import {
  canonicalJson,
  setTeamResponsibility,
  type SetTeamResponsibility,
  type TeamResponsibility,
  type TeamResponsibilityChoice,
  type TeamResponsibilityMember,
  type TeamResponsibilityReceipt,
} from '@teloa/protocol'
import { contentDigest } from '../content-digest.ts'
import { ContextDrawer } from '../ContextDrawer.tsx'
import { useI18n } from '../i18n/provider.tsx'
import { teamRequest } from '../teams-client.ts'
import { usePendingCommand } from '../use-pending-command.ts'
import { useBusinessRead } from './read.tsx'
import css from './BusinessResponsibility.module.css'

type Edit = Omit<SetTeamResponsibility, 'requestId'>
function available(edit: Edit, data: TeamResponsibility) {
  if (edit.expectedRevision !== data.current.revision) return false
  if (!edit.employee) return true
  const selected = edit.employee
  return data.members.some(
    (person) =>
      person.id === selected.id &&
      person.status === 'active' &&
      person.profileRevision === selected.profileRevision &&
      person.lifecycleRevision === selected.lifecycleRevision,
  )
}
function optionName(member: TeamResponsibilityMember, members: TeamResponsibilityMember[]) {
  const peers = members.filter((row) => row.name === member.name)
  if (peers.length === 1) return member.name
  const readable = (value: string) => value.trim().replace(/\s+/g, ' ')
  const duty = readable(member.duties),
    short = duty.slice(0, 100)
  const sameDuty = peers.filter((other) => readable(other.duties) === duty)
  let detail = short
  if (sameDuty.length > 1) {
    detail = [duty, readable(member.scope)].filter(Boolean).join(' · ')
    if (
      sameDuty.some(
        (other) => other.id !== member.id && readable(other.scope) === readable(member.scope),
      )
    )
      detail += ' · ' + member.id
  } else if (
    peers.some((other) => other.id !== member.id && readable(other.duties).slice(0, 100) === short)
  )
    detail = duty
  return member.name + ' — ' + detail
}

export default function BusinessResponsibility({
  team,
  scope,
  revision,
  close,
}: {
  team: string
  scope: string
  revision: number
  close: () => void
}) {
  const { t } = useI18n(),
    path = '/api/teams/' + team + '/responsibility'
  const [refresh, setRefresh] = useState(0),
    [edit, choose] = useState<Edit>(),
    [busy, setBusy] = useState(false)
  const [notice, setNotice] = useState<TeamResponsibilityReceipt>(),
    [failed, setFailed] = useState(false)
  const [conflictingReceipt, setConflictingReceipt] = useState(false)
  const { pending, remember, storageError } = usePendingCommand(
    'teloa:team-responsibility:' + scope + ':' + team,
    setTeamResponsibility,
  )
  const active = useRef<AbortController>()
  useEffect(() => () => active.current?.abort(), [])
  const read = useBusinessRead<TeamResponsibility>(path, revision + refresh, true)
  const data = read.data
  const current = data?.members.find((member) => member.id === data.current.employee?.id)
  const latestChoice =
    notice &&
    (data && data.current.revision >= notice.current.revision ? data.current : notice.current)
  const selected = (edit ? edit.employee : data?.current.employee)?.id ?? ''
  const options = (data?.members ?? []).filter(
    (member) => member.status === 'active' || member.id === selected || member.id === current?.id,
  )
  function receiptName(choice: TeamResponsibilityChoice) {
    const person = choice.employee
    if (!person) return t('business.responsibility.none')
    const members = data?.members ?? []
    const exact = members.find(
      (m) =>
        m.id === person.id &&
        m.name === person.name &&
        m.profileRevision === person.profileRevision,
    )
    if (exact) return optionName(exact, members)
    return person.name + ' · ' + person.id
  }
  async function run(command: SetTeamResponsibility, mode: 'save' | 'check' | 'retry') {
    if (active.current) return
    if (mode === 'save' && !remember(command)) return
    if (
      mode === 'retry' &&
      (!data ||
        notice?.requestId !== command.requestId ||
        notice.receipt ||
        !available(command, data))
    )
      return
    const controller = new AbortController()
    active.current = controller
    setBusy(true)
    setFailed(false)
    setNotice(undefined)
    setConflictingReceipt(false)
    try {
      if (mode !== 'check') await teamRequest(path, 'PUT', command, controller.signal)
      const result = await teamRequest<TeamResponsibilityReceipt>(
        path + '/requests/' + command.requestId,
        'GET',
        undefined,
        controller.signal,
      )
      if (controller.signal.aborted) return
      if (result.teamId !== team || result.requestId !== command.requestId)
        throw Error('responsibility_receipt_mismatch')
      if (
        result.receipt &&
        result.signature !== contentDigest(new TextEncoder().encode(canonicalJson(command)))
      ) {
        setConflictingReceipt(true)
        throw Error('responsibility_request_changed')
      }
      setNotice(result)
      if (result.receipt && remember(null)) choose(undefined)
    } catch {
      if (!controller.signal.aborted) setFailed(true)
    } finally {
      if (!controller.signal.aborted) {
        active.current = undefined
        setBusy(false)
        setRefresh((n) => n + 1)
      }
    }
  }
  function reselect() {
    if (!remember(null)) return
    choose(undefined)
    setFailed(false)
    setNotice(undefined)
    setConflictingReceipt(false)
    setRefresh((n) => n + 1)
  }
  return (
    <ContextDrawer
      padded
      title={t('teamConfiguration.responsibility.configure')}
      canClose={!busy}
      close={close}
    >
      <section
        className={css.card}
        aria-label={t('business.responsibility.title')}
        aria-busy={busy || (!data && !read.error)}
      >
        <header>
          <h2>{t('business.responsibility.title')}</h2>
          <p>{t('business.responsibility.optional')}</p>
        </header>
        {!data && !read.error && <p role="status">{t('business.responsibility.loading')}</p>}
        {(failed || read.error || storageError) && (
          <p className={css.notice} role="alert">
            {t(storageError || 'business.responsibility.failed')}
            {!pending && (
              <button type="button" onClick={() => setRefresh((n) => n + 1)}>
                {t('business.records.retry')}
              </button>
            )}
          </p>
        )}
        {data && (
          <>
            <p className={css.current}>
              {current?.name ?? data.current.employee?.name ?? t('business.responsibility.none')}
              {current && current.status !== 'active' && (
                <span>
                  {t(
                    current.status === 'retiring'
                      ? 'roleLifecycle.retiring'
                      : current.status === 'retired'
                        ? 'business.responsibility.retired'
                        : 'business.responsibility.paused',
                  )}
                </span>
              )}
            </p>
            <div className={css.form}>
              <label>
                {t('business.responsibility.select')}
                <select
                  aria-label={t('business.responsibility.select')}
                  value={selected}
                  disabled={busy || !!pending}
                  onChange={(e) => {
                    const person = data.members.find((row) => row.id === e.target.value)
                    choose({
                      expectedRevision: data.current.revision,
                      employee: person
                        ? {
                            id: person.id,
                            profileRevision: person.profileRevision,
                            lifecycleRevision: person.lifecycleRevision,
                          }
                        : null,
                    })
                    setNotice(undefined)
                    setFailed(false)
                  }}
                >
                  <option value="">{t('business.responsibility.none')}</option>
                  {options.map((member) => (
                    <option key={member.id} value={member.id} disabled={member.status !== 'active'}>
                      {optionName(member, options)}
                    </option>
                  ))}
                </select>
              </label>
              <button
                type="button"
                className={css.primary}
                disabled={
                  busy ||
                  !!pending ||
                  !edit ||
                  !available(edit, data) ||
                  selected === (data.current.employee?.id ?? '')
                }
                onClick={() => {
                  if (edit) void run({ ...edit, requestId: crypto.randomUUID() }, 'save')
                }}
              >
                {t('business.responsibility.save')}
              </button>
            </div>
            {edit && !pending && !available(edit, data) && (
              <p className={css.notice} role="status">
                {t('business.manual.stale')}{' '}
                <button type="button" onClick={reselect}>
                  {t('business.responsibility.reselect')}
                </button>
              </p>
            )}
          </>
        )}
        {pending && (
          <div className={css.notice} role="status">
            <p>{t('business.responsibility.pending')}</p>
            {pending !== 'damaged' && (
              <button type="button" disabled={busy} onClick={() => void run(pending, 'check')}>
                {t('business.responsibility.recover')}
              </button>
            )}
            {pending !== 'damaged' &&
              notice?.requestId === pending.requestId &&
              !notice.receipt && (
                <>
                  <p>{t('program.noReceipt')}</p>
                  {data && available(pending, data) && (
                    <button
                      type="button"
                      disabled={busy}
                      onClick={() => void run(pending, 'retry')}
                    >
                      {t('business.team.retryRequest')}
                    </button>
                  )}
                </>
              )}
            {(pending === 'damaged' || conflictingReceipt || (notice && !notice.receipt)) && (
              <button type="button" disabled={busy} onClick={reselect}>
                {t('business.responsibility.reselect')}
              </button>
            )}
          </div>
        )}
        {notice?.receipt && latestChoice && (
          <div className={css.notice} role="status">
            <p>
              {t('teamConfiguration.responsibility.receipt')} · v{notice.receipt.revision} ·{' '}
              {receiptName(notice.receipt)}
            </p>
            <p>
              {t('teamConfiguration.current')} · v{latestChoice.revision} ·{' '}
              {receiptName(latestChoice)}
            </p>
          </div>
        )}
      </section>
    </ContextDrawer>
  )
}
