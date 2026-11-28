import { useRef, useState } from 'react'
import type { GroupParticipant, MemberGroupFile } from '@teloa/protocol'
import { ContextDrawer } from '../../ContextDrawer.tsx'
import { RequestStatus, useBusinessRead } from '../../business/read.tsx'
import { useI18n } from '../../i18n/provider.tsx'
import { teamRequest, TeamRequestError } from '../../teams-client.ts'
import css from '../CollaborationPage.module.css'

type Choice = { active: boolean; expectedRevision: number }
export function MemberFileGrants({
  group,
  employee,
  revision,
  close,
  saved,
}: {
  group: string
  employee: GroupParticipant
  revision: number
  close: () => void
  saved: () => void
}) {
  const { t } = useI18n(),
    root = '/api/groups/' + group + '/members/' + employee.id + '/file-grants'
  const [again, reload] = useState(0),
    read = useBusinessRead<{ files: MemberGroupFile[] }>(root, revision + again, true)
  const [choices, setChoices] = useState<Map<string, Choice>>(new Map()),
    [busy, setBusy] = useState(false),
    [error, setError] = useState(false)
  const working = useRef(false)
  async function save() {
    if (!read.data || working.current || !choices.size) return
    working.current = true
    setBusy(true)
    setError(false)
    try {
      await teamRequest(root, 'PUT', {
        changes: [...choices].map(([fileId, choice]) => ({ fileId, ...choice })),
      })
      saved()
    } catch (cause) {
      setError(true)
      if (cause instanceof TeamRequestError && (cause.status === 409 || cause.status === 404))
        setChoices(new Map())
      reload((v) => v + 1)
    } finally {
      working.current = false
      setBusy(false)
    }
  }
  return (
    <ContextDrawer
      title={t('collaboration.agentGrant.title')}
      close={close}
      canClose={!busy}
      className={css.dialog ?? ''}
    >
      <form
        onSubmit={(e) => {
          e.preventDefault()
          void save()
        }}
      >
        <strong>{employee.name}</strong>
        <fieldset className={css.groupMembers} disabled={busy}>
          <legend>{t('collaboration.grant.section.attachments')}</legend>
          {!read.data ? (
            <RequestStatus error={read.error} />
          ) : !read.data.files.length ? (
            <p>{t('collaboration.attachment.sectionEmpty')}</p>
          ) : (
            read.data.files.map((file) => (
              <label key={file.id} className={css.memberChoice}>
                <input
                  type="checkbox"
                  checked={choices.get(file.id)?.active ?? file.active}
                  onChange={(e) => {
                    const next = new Map(choices)
                    if (e.target.checked === file.active) next.delete(file.id)
                    else
                      next.set(file.id, {
                        active: e.target.checked,
                        expectedRevision: choices.get(file.id)?.expectedRevision ?? file.revision,
                      })
                    setChoices(next)
                  }}
                />
                {file.name}
              </label>
            ))
          )}
        </fieldset>
        {error && <p role="alert">{t('group.history.unavailable')}</p>}
        <footer>
          <button type="button" className={css.secondary} disabled={busy} onClick={close}>
            {t('collaboration.form.cancel')}
          </button>
          <button
            type="submit"
            className={css.primary}
            disabled={!read.data || busy || !choices.size}
          >
            {t('collaboration.form.save')}
          </button>
        </footer>
      </form>
    </ContextDrawer>
  )
}
