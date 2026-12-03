import { useEffect, useId, useRef, useState } from 'react'
import { Archive, ArchiveRestore, Copy, Info, Pencil, Pin, PinOff, Trash2, X } from 'lucide-react'
import type {
  ConversationDirectoryItem,
  ConversationManagementChange,
  ConversationPresentation,
} from '@teloa/protocol'
import { DangerConfirm } from '../../DangerConfirm.tsx'
import { useToast } from '../../Toast.tsx'
import { useWorkbenchWrite } from '../../use-workbench-write.ts'
import { useBusinessRead } from '../../business/read.tsx'
import { useConversationCopy } from '../use-conversation-copy.ts'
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
  const copyWrite = useConversationCopy(scope)
  const { t } = useI18n()
  const toast = useToast()
  const feedback = useRef<number>()
  useEffect(
    () => () => {
      if (feedback.current !== undefined) toast.dismiss(feedback.current)
    },
    [toast],
  )
  const [dialog, setDialog] = useState<{ target: Target; action: 'rename' | 'delete' }>(),
    [failed, setFailed] = useState<{ target: Target; change: Change }>()
  function begin(item: Target, action: 'rename' | 'delete' = 'rename') {
    write.clearError()
    setFailed(undefined)
    setDialog({ target: item, action })
  }
  async function apply(target: Target, change: Change) {
    if (feedback.current !== undefined) toast.dismiss(feedback.current)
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
    const labels = {
      archive: 'workDirectory.archive.toast',
      restore: 'conversationManagement.restored',
      delete: 'conversationManagement.deleted',
      rename: 'workDirectory.rename.saved',
      pin: 'history.pinned',
      unpin: 'history.unpinned',
    } as const
    feedback.current = toast.show({
      message: t(labels[change.kind], { title: target.title }),
      action:
        change.kind === 'archive'
          ? {
              label: t('workDirectory.archive.undo'),
              run: async () => {
                await apply({ ...target, revision: receipt.revision }, { kind: 'restore' })
              },
            }
          : undefined,
    })
    return true
  }
  async function copy(id: string) {
    const result = await copyWrite.copy(id)
    if (result) {
      refresh()
      openCopy(result.conversationId)
    }
  }
  return {
    scope,
    dialog,
    begin,
    close: () => {
      setDialog(undefined)
      write.clearError()
      setFailed(undefined)
    },
    apply,
    copy,
    copyWrite,
    failed,
    write,
  }
}
export type Management = ReturnType<typeof useConversationManagement>
export function ManagementMenuItems({
  row,
  title,
  manage,
  preview,
}: {
  preview: () => void
  row: ConversationDirectoryItem
  title: string
  manage: Management
}) {
  const { t } = useI18n(),
    target = { id: row.id, title, revision: row.managementRevision }
  if (row.archived)
    return (
      <>
        <button
          type="button"
          className={css.menuItem}
          disabled={manage.write.busy}
          onClick={() => void manage.apply(target, { kind: 'restore' })}
        >
          <ArchiveRestore size={16} />
          {t('conversationManagement.restore')}
        </button>
        <button
          type="button"
          className={css.menuItem}
          disabled={manage.write.busy}
          onClick={() => manage.begin(target, 'delete')}
        >
          <Trash2 size={16} />
          {t('conversationManagement.delete')}
        </button>
      </>
    )
  return (
    <>
      <button type="button" className={css.menuItem} onClick={preview}>
        <Info size={16} />
        {t('history.preview')}
      </button>
      <button
        type="button"
        className={css.menuItem}
        disabled={manage.write.busy}
        onClick={() => void manage.apply(target, { kind: row.pinned ? 'unpin' : 'pin' })}
      >
        {row.pinned ? <PinOff size={16} /> : <Pin size={16} />}
        {t(row.pinned ? 'collaboration.action.unpin' : 'collaboration.action.pin')}
      </button>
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
  if (error === 'conversation_not_found') return 'conversationManagement.unavailable'
  if (error === 'conversation_not_archived' || error === 'conversation_revision_changed')
    return 'conversationManagement.changed'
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
    { dialog, failed, write } = manage
  return (
    <>
      {manage.copyWrite.error && <p role="alert">{t('workDirectory.managementUnavailable')}</p>}
      {dialog?.action === 'delete' ? (
        <DangerConfirm
          title={t('conversationManagement.deleteTitle', { title: dialog.target.title })}
          intro={t('conversationManagement.deleteDetail')}
          confirmLabel={t('conversationManagement.delete')}
          busy={write.busy}
          ready={!failed || !write.status || write.status >= 500}
          error={write.error ? t(message(write.error)) : undefined}
          close={manage.close}
          confirm={async () => {
            if (await manage.apply(dialog.target, { kind: 'delete' })) manage.close()
          }}
        />
      ) : dialog ? (
        <RenameDialog
          key={dialog.target.id}
          manage={manage}
          target={dialog.target}
          revision={revision}
        />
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
            <button
              data-teloa-action="secondary"
              type="button"
              disabled={write.busy}
              onClick={manage.close}
            >
              {t('task.form.cancel')}
            </button>
            <button
              type="submit"
              data-teloa-action="primary"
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
