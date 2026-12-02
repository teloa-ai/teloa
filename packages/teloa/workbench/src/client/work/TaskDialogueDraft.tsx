import { useState } from 'react'
import type {
  DraftTaskField,
  TaskDialogueDraft as Prepared,
  TaskDialogueDraftRecipients,
  TaskDirectoryRow,
} from '@teloa/protocol'
import { ContextDrawer } from '../ContextDrawer.tsx'
import { RequestStatus, useBusinessRead } from '../business/read.tsx'
import { draftTaskIds, readDraft, saveDraft, saveDraftTaskIds } from '../conversation/drafts.ts'
import { useI18n } from '../i18n/provider.tsx'
import { teamRequest } from '../teams-client.ts'
import { useWorkbenchWrite } from '../use-workbench-write.ts'
import css from '../projects/ProjectWorkspace.module.css'

const keys: DraftTaskField[] = ['title', 'goal', 'criteria']

export function TaskDialogueDraft({
  task,
  session,
  scope,
  revision,
}: {
  task: TaskDirectoryRow
  session: string
  scope: string
  revision: number
}) {
  const { t } = useI18n()
  const [open, setOpen] = useState(false)
  return (
    <>
      <button type="button" onClick={() => setOpen(true)}>
        {t('task.draft.prepare')}
      </button>
      {open && (
        <TaskDraftDrawer
          task={task}
          session={session}
          scope={scope}
          revision={revision}
          close={() => setOpen(false)}
        />
      )}
    </>
  )
}

function TaskDraftDrawer({
  task,
  session,
  scope,
  revision,
  close,
}: {
  task: TaskDirectoryRow
  session: string
  scope: string
  revision: number
  close: () => void
}) {
  const { t } = useI18n()
  const path = '/api/work/tasks/' + task.id + '/dialogue-drafts'
  const read = useBusinessRead<TaskDialogueDraftRecipients>(path, revision, true)
  const recipients =
    read.data?.taskId === task.id && read.data.teamId === task.teamId ? read.data : undefined
  const [receiver, setReceiver] = useState('')
  const [fields, setFields] = useState<DraftTaskField[]>(['title'])
  const [pending, setPending] = useState<{ prepared: Prepared; text: string; prior: string }>()
  const [problem, setProblem] = useState('')
  const write = useWorkbenchWrite(session, 'task-dialogue-draft')
  const names = {
    title: t('task.form.title'),
    goal: t('task.form.goal'),
    criteria: t('project.staffing.criteria'),
  }
  const canPlace =
    !!recipients &&
    fields.length > 0 &&
    (!receiver || recipients.employees.some((person) => person.id === receiver))

  function place(prepared: Prepared, text: string, prior: string) {
    const current = readDraft(scope, prepared.conversationId, 'full')
    if (current && current !== prior) {
      setPending({ prepared, text, prior: current })
      return
    }
    const known = draftTaskIds(scope, prepared.conversationId)
    if (known.length >= 8 && !known.includes(prepared.id)) {
      setProblem(t('task.draft.tooMany'))
      return
    }
    if (!known.includes(prepared.id)) {
      saveDraftTaskIds(scope, prepared.conversationId, [...known, prepared.id])
      saveDraft(scope, prepared.conversationId, 'full', current ? current + '\n\n' + text : text)
    }
    close()
    location.hash = 'conversation=' + prepared.conversationId
  }

  async function prepare() {
    if (!canPlace || write.busy) return
    setProblem('')
    const result = await write.withRequest(path, { receiver, fields }, async (requestId) => {
      const target = receiver
        ? await teamRequest<{ id: string }>(
            '/api/teams/' + task.teamId + '/employees/' + receiver + '/dialogues',
            'POST',
            { requestId, mode: 'recent' },
          )
        : await teamRequest<{ id: string }>('/conversations/assistant', 'POST', {})
      const prepared = await teamRequest<Prepared>(path, 'POST', {
        conversationId: target.id,
        requestId,
        fields,
      })
      if (
        prepared.requestId !== requestId ||
        prepared.taskId !== task.id ||
        prepared.conversationId !== target.id ||
        !Array.isArray(prepared.fields) ||
        JSON.stringify(prepared.fields.map((field) => field.key)) !== JSON.stringify(fields)
      )
        throw Error(t('place.messageUnconfirmed'))
      return prepared
    })
    if (!result) return
    const text = result.fields.map(({ key, text }) => names[key] + '\n' + text).join('\n\n')
    const prior = readDraft(scope, result.conversationId, 'full')
    if (prior && !draftTaskIds(scope, result.conversationId).includes(result.id)) {
      setPending({ prepared: result, text, prior })
      return
    }
    place(result, text, prior)
  }

  return (
    <ContextDrawer
      title={t('task.draft.prepare')}
      close={close}
      canClose={!write.busy}
      className={css.dialog!}
      padded
    >
      {pending ? (
        <>
          <p role="status">{t('companion.quick.kept')}</p>
          <button
            type="button"
            onClick={() => place(pending.prepared, pending.text, pending.prior)}
          >
            {t('mcp.setup.append')}
          </button>
          <button type="button" onClick={() => setPending(undefined)}>
            {t('common.cancel')}
          </button>
        </>
      ) : (
        <form
          className={css.form}
          onSubmit={(e) => {
            e.preventDefault()
            void prepare()
          }}
        >
          {!recipients && (
            <RequestStatus error={read.error ?? (read.data ? t('place.changed') : undefined)} />
          )}
          <label>
            {t('task.draft.recipient')}
            <select
              value={receiver}
              onChange={(e) => setReceiver(e.target.value)}
              disabled={write.busy}
            >
              <option value="">{t('workspaceModel.assistant')}</option>
              {recipients?.employees.map((person) => (
                <option value={person.id} key={person.id}>
                  {person.name}
                </option>
              ))}
            </select>
          </label>
          <fieldset disabled={write.busy}>
            <legend>{t('task.draft.fields')}</legend>
            {keys
              .filter((key) => task[key])
              .map((key) => (
                <label key={key}>
                  <input
                    type="checkbox"
                    checked={fields.includes(key)}
                    onChange={() =>
                      setFields((selected) =>
                        selected.includes(key)
                          ? selected.filter((field) => field !== key)
                          : [...selected, key],
                      )
                    }
                  />
                  {names[key]}
                </label>
              ))}
          </fieldset>
          <footer>
            <button type="submit" disabled={!canPlace || write.busy}>
              {t('task.draft.open')}
            </button>
          </footer>
        </form>
      )}
      {(write.error || problem) && <p role="alert">{problem || write.error}</p>}
    </ContextDrawer>
  )
}
