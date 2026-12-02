import { useEffect, useId, useRef, useState } from 'react'
import { Archive, Copy, Pencil, X } from 'lucide-react'
import type {
  ConversationCopyReceipt,
  ConversationDirectoryItem,
  ConversationManagementChange,
  ConversationPresentation,
} from '@teloa/protocol'
import { useWorkbenchWrite } from '../../use-workbench-write.ts'
import { useBusinessRead } from '../../business/read.tsx'
import { teamRequest, TeamRequestError } from '../../teams-client.ts'
import { useI18n } from '../../i18n/provider.tsx'
import { useLightDraft } from '../../light-dialog-drafts.ts'
import { useDialogDismiss } from '../../use-dialog-dismiss.ts'
import { openDialog } from '../../dialog-focus.ts'
import base from './dialog-base.module.css'
import css from './ConversationActions.module.css'

type Target = { id: string; title: string; revision: number }
type Change = ConversationManagementChange['change']
const path = (id: string) => '/api/work/conversations/' + encodeURIComponent(id) + '/presentation'
export function useConversationManagement(
  scope: string,
  refresh: () => void,
  openCopy: (id: string) => void,
) {
  const write = useWorkbenchWrite(scope, 'conversation-management')
  const copyWrite = useWorkbenchWrite(scope, 'conversation-copy')
  const [editing, setEditing] = useState<Target>(),
    [failed, setFailed] = useState<{ target: Target; change: Change }>()
  const [notice, setNotice] = useState<{
    target: Target
    action: Change['kind']
    receipt: ConversationPresentation
  }>()
  function begin(item: Target) {
    write.clearError()
    setFailed(undefined)
    setEditing(item)
  }
  async function apply(target: Target, change: Change) {
    const receipt = await write.send<ConversationPresentation>(
      path(target.id),
      { expectedRevision: target.revision, change },
      'POST',
      undefined,
      change,
    )
    refresh()
    if (!receipt) {
      setFailed({ target, change })
      return false
    }
    setFailed(undefined)
    setNotice({ target, action: change.kind, receipt })
    return true
  }
  async function copy(id: string) {
    const endpoint = '/api/work/conversations/' + encodeURIComponent(id) + '/copies'
    const result = await copyWrite.withRequest(endpoint, { id }, async (requestId, retrying) => {
      function check(receipt: ConversationCopyReceipt) {
        if (
          receipt.requestId !== requestId ||
          receipt.sourceConversationId !== id ||
          !receipt.conversationId ||
          receipt.conversationId === id
        )
          throw Error('conversation_copy_receipt_mismatch')
        return receipt
      }
      if (retrying) {
        try {
          return check(await teamRequest<ConversationCopyReceipt>(endpoint + '/' + requestId))
        } catch (error) {
          if (!(error instanceof TeamRequestError) || error.status !== 404) throw error
        }
      }
      return check(await teamRequest<ConversationCopyReceipt>(endpoint, 'POST', { requestId }))
    })
    if (result) {
      refresh()
      openCopy(result.conversationId)
    }
  }
  return {
    scope,
    editing,
    begin,
    close: () => {
      setEditing(undefined)
      write.clearError()
      setFailed(undefined)
    },
    apply,
    copy,
    copyWrite,
    notice,
    failed,
    write,
  }
}
type Management = ReturnType<typeof useConversationManagement>
export function ManagementMenuItems({
  row,
  title,
  manage,
}: {
  row: ConversationDirectoryItem
  title: string
  manage: Management
}) {
  const { t } = useI18n(),
    target = { id: row.id, title, revision: row.managementRevision }
  return (
    <>
      <button
        type="button"
        className={css.menuItem}
        disabled={manage.write.busy}
        onClick={() => manage.begin(target)}
      >
        <Pencil size={16} />
        {t('workDirectory.rename.title')}
      </button>
      {!row.employee && (
        <button
          type="button"
          className={css.menuItem}
          disabled={manage.copyWrite.busy}
          onClick={() => void manage.copy(row.id)}
        >
          <Copy size={16} />
          {t('workDirectory.copy.create')}
        </button>
      )}
      <button
        type="button"
        className={css.menuItem}
        disabled={manage.write.busy}
        onClick={() => void manage.apply(target, { kind: 'archive' })}
      >
        <Archive size={16} />
        {t('workDirectory.archive.title')}
      </button>
    </>
  )
}
function message(error: string) {
  if (error === 'conversation_running') return 'workDirectory.archive.running'
  if (error === 'conversation_revision_changed') return 'conversationManagement.changed'
  if (error === 'conversation_archived') return 'workDirectory.management.archived'
  return 'workDirectory.managementUnavailable'
}
export function ConversationManagementStatus({
  manage,
  revision,
}: {
  manage: Management
  revision: number
}) {
  const { t } = useI18n(),
    { editing, notice, failed, write } = manage
  return (
    <>
      {manage.copyWrite.error && <p role="alert">{t('workDirectory.managementUnavailable')}</p>}
      {editing ? (
        <RenameDialog key={editing.id} manage={manage} target={editing} revision={revision} />
      ) : (
        failed && (
          <p role="alert">
            {t(message(write.error))}{' '}
            {(!write.status || write.status >= 500) && (
              <button
                type="button"
                disabled={write.busy}
                onClick={() => void manage.apply(failed.target, failed.change)}
              >
                {t('common.retry')}
              </button>
            )}
          </p>
        )
      )}
      {!editing && !failed && notice && (
        <div role="status" className={css.notice}>
          {t(
            notice.action === 'archive'
              ? 'workDirectory.archive.toast'
              : notice.action === 'restore'
                ? 'conversationManagement.restored'
                : 'workDirectory.rename.saved',
            { title: notice.target.title },
          )}
          {notice.action === 'archive' && (
            <button
              type="button"
              disabled={write.busy}
              onClick={() =>
                void manage.apply(
                  { ...notice.target, revision: notice.receipt.revision },
                  { kind: 'restore' },
                )
              }
            >
              {t('workDirectory.archive.undo')}
            </button>
          )}
        </div>
      )}
    </>
  )
}
function RenameDialog({
  manage,
  target,
  revision,
}: {
  manage: Management
  target: Target
  revision: number
}) {
  const { t } = useI18n(),
    dialog = useRef<HTMLDialogElement>(null),
    input = useRef<HTMLInputElement>(null),
    label = useId()
  const [value, setValue, clear] = useLightDraft(
    manage.scope + ':conversation-name:' + target.id,
    () => target.title,
  )
  const current = useBusinessRead<ConversationPresentation>(path(target.id), revision, true)
  const [baseRevision, setBaseRevision] = useState(target.revision)
  const changed = current.data && current.data.revision !== baseRevision
  const { write } = manage,
    dismiss = useDialogDismiss(manage.close, !write.busy)
  useEffect(() => openDialog(dialog.current, input.current), [])
  async function save() {
    if (
      await manage.apply(
        { ...target, revision: baseRevision },
        { kind: 'rename', title: value.trim() },
      )
    ) {
      clear()
      manage.close()
    }
  }
  return (
    <dialog
      ref={dialog}
      className={base.dialog + ' ' + css.dialog}
      aria-labelledby={label}
      {...dismiss}
    >
      <div className={css.content}>
        <header className={css.header}>
          <h2 id={label}>{t('workDirectory.rename.title')}</h2>
          <button
            type="button"
            className={css.close}
            aria-label={t('workDirectory.management.close')}
            disabled={write.busy}
            onClick={manage.close}
          >
            <X size={16} />
          </button>
        </header>
        <form
          onSubmit={(event) => {
            event.preventDefault()
            void save()
          }}
        >
          <label className={css.field}>
            {t('workDirectory.rename.label')}
            <input
              required
              maxLength={200}
              value={value}
              ref={input}
              onChange={(e) => setValue(e.target.value)}
            />
          </label>
          {changed && (
            <p role="status">
              {t('conversationManagement.changed')} {current.data?.title}
              <button
                type="button"
                disabled={write.busy}
                onClick={() => {
                  setBaseRevision(current.data!.revision)
                  write.clearError()
                }}
              >
                {t('conversationManagement.useLatest')}
              </button>
            </p>
          )}
          {current.data?.archived && <p role="status">{t('workDirectory.management.archived')}</p>}
          {write.error && !changed && <p role="alert">{t(message(write.error))}</p>}
          <footer className={css.footer}>
            <button type="button" disabled={write.busy} onClick={manage.close}>
              {t('task.form.cancel')}
            </button>
            <button
              type="submit"
              className={css.primary}
              disabled={
                write.busy ||
                !value.trim() ||
                ((!!changed || !!current.data?.archived) &&
                  (!write.error || (!!write.status && write.status < 500)))
              }
            >
              {t('workDirectory.rename.save')}
            </button>
          </footer>
        </form>
      </div>
    </dialog>
  )
}
