import { useState } from 'react'
import { ContextDrawer } from '../ContextDrawer.tsx'
import { useBusinessRead, scopePath, RequestStatus } from '../business/read.tsx'
import { useI18n } from '../i18n/provider.tsx'
import type {
  GroupAttachment,
  GroupParticipant,
  MaterialVersion,
  TaskDirectoryRow,
} from '@teloa/protocol'
import { MarkdownPreview } from '../artifacts/knowledge-markdown.tsx'
import { useDirectoryPages } from '../work/directory-data.ts'
import { checkedBody } from '../library/checked-body.ts'
import { useWorkbenchWrite } from '../use-workbench-write.ts'
import css from './CollaborationPage.module.css'

export function GroupAttachmentPreview({
  root,
  attachment,
  employee,
  revision,
  close,
}: {
  root: string
  attachment: GroupAttachment
  employee: string | null
  revision: number
  close: () => void
}) {
  const { t } = useI18n()
  const file = useBusinessRead<MaterialVersion & { body: string }>(
    scopePath(root + '/attachments/' + attachment.id, employee),
    revision,
  )
  const body = file.data
  const valid =
    body &&
    body.documentId === attachment.documentId &&
    body.version === attachment.version &&
    body.digest === attachment.digest &&
    checkedBody(body)
  return (
    <ContextDrawer
      close={close}
      title={valid ? body.title : t('collaboration.context.materials')}
      padded
    >
      {valid ? (
        body.format === 'markdown' ? (
          <MarkdownPreview markdown={body.body} images={false} />
        ) : (
          <pre>{body.body}</pre>
        )
      ) : file.error || body ? (
        <p role="alert">{t('group.history.unavailable')}</p>
      ) : (
        <RequestStatus />
      )}
    </ContextDrawer>
  )
}
export function GroupTaskPicker({
  root,
  scope,
  messageId,
  members,
  revision,
  close,
  done,
}: {
  root: string
  scope: string
  messageId: string
  members: GroupParticipant[]
  revision: number
  close: () => void
  done: () => void
}) {
  const { t } = useI18n(),
    [term, setTerm] = useState(''),
    [selected, setSelected] = useState('')
  const query = new URLSearchParams({ query: term, limit: '40' })
  const list = useDirectoryPages<TaskDirectoryRow>('/api/work/tasks?' + query, revision)
  const eligible = list.page?.items.filter(
    (task) =>
      !['completed', 'cancelled'].includes(task.state) &&
      !task.ownerHandles &&
      members.some((m) => m.id === task.employeeId),
  )
  const write = useWorkbenchWrite(scope, 'group')
  async function apply() {
    if (!eligible?.some((t) => t.id === selected)) return
    if (await write.send(root + '/task-references', { taskId: selected, messageId })) done()
  }
  return (
    <ContextDrawer
      close={close}
      title={t('group.history.shareTask')}
      canClose={!write.busy}
      className={css.dialog ?? ''}
    >
      <form
        onSubmit={(e) => {
          e.preventDefault()
          void apply()
        }}
      >
        <label>
          {t('group.history.findTask')}
          <input
            type="search"
            value={term}
            onChange={(e) => {
              setTerm(e.target.value)
              setSelected('')
            }}
            maxLength={240}
          />
        </label>
        <fieldset className={css.groupMembers}>
          <legend>{t('group.history.shareTask')}</legend>
          {eligible?.map((task) => (
            <label className={css.groupMemberChoice} key={task.id}>
              <span>
                {task.title} · {task.employeeName} · {task.teamName}
              </span>
              <input
                type="radio"
                name="task"
                checked={task.id === selected}
                onChange={() => setSelected(task.id)}
              />
            </label>
          ))}
          {!list.page ? (
            <RequestStatus error={list.error} />
          ) : (
            !eligible?.length && <p>{t('group.history.noTask')}</p>
          )}
          {list.page?.next && (
            <button type="button" className={css.secondary} onClick={() => void list.more()}>
              {t('group.messages.moreResults')}
            </button>
          )}
        </fieldset>
        {write.error && <p role="alert">{write.error}</p>}
        <footer>
          <button type="button" className={css.secondary} onClick={close}>
            {t('collaboration.form.cancel')}
          </button>
          <button
            type="submit"
            className={css.primary}
            disabled={write.busy || !eligible?.some((t) => t.id === selected)}
          >
            {t('group.history.shareTask')}
          </button>
        </footer>
      </form>
    </ContextDrawer>
  )
}
