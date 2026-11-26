import { useCallback, useEffect, useState } from 'react'
import type { ProjectFolderChange, ProjectFolderReceipt, ProjectFolders } from '@teloa/protocol'
import { useBusinessRead } from '../business/read.tsx'
import { observeWorkbench } from '../feeds/shared-events.ts'
import { useI18n } from '../i18n/provider.tsx'
import { useLightDraft } from '../light-dialog-drafts.ts'
import { useWorkbenchWrite } from '../use-workbench-write.ts'
import type { DirectoryOwner } from '../work/directory-data.ts'

type Form = {
  path: string
  editing?: string | undefined
  drafts: Record<string, { baseTitle: string; value: string }>
}
export function useRegisteredProjectFolders(owner: DirectoryOwner, environment: string | null) {
  const path = environment && '/api/environments/' + environment + '/project-folders'
  const [version, setVersion] = useState(0)
  const refresh = useCallback(() => setVersion((n) => n + 1), [])
  const read = useBusinessRead<ProjectFolders>(path, version, true)
  useEffect(() => {
    if (!environment) return
    const feed = observeWorkbench(owner, {
      snapshot: refresh,
      refresh,
      clear: refresh,
      notice(n) {
        if (
          n.type === 'reset' ||
          (n.type === 'change' &&
            ((n.change.kind === 'projectFoldersChanged' &&
              n.change.environmentId === environment) ||
              n.change.kind === 'nodeAvailabilityChanged'))
        )
          refresh()
      },
    })
    feed.watch([])
    return () => feed.close()
  }, [owner, environment, refresh])
  return { read, refresh }
}

export function useProjectFolderManagement(owner: DirectoryOwner, environment: string) {
  const scope = owner.workspace.id + ':' + owner.sessionId + ':' + environment
  const path = '/api/environments/' + environment + '/project-folders'
  const [form, setForm] = useLightDraft<Form>('folder-registration:' + scope, () => ({
    path: '',
    drafts: {},
  }))
  const { read, refresh } = useRegisteredProjectFolders(owner, environment)
  const write = useWorkbenchWrite(scope, 'project-folders')
  const [notice, setNotice] = useState<{
    kind: 'added' | 'nameSaved' | 'removed' | 'orderSaved'
    title: string
  }>()
  const [pending, setPending] = useState<string>()
  const { t } = useI18n()
  const rows = read.data?.folders ?? []
  const issue = write.error || read.error
  const error = !issue
    ? undefined
    : issue === 'project_folders_changed'
      ? t('workspaceSettings.error.nameChanged')
      : issue === 'project_folder_absolute_path_required'
        ? t('workspaceSettings.pathAria')
        : issue === 'project_folder_removed'
          ? t('workspaceSettings.error.removed')
          : issue === 'directory_unavailable' || issue === 'environment_unavailable'
            ? t('place.unavailable')
            : issue === 'node_offline'
              ? t('place.offline')
              : t('workspaceSettings.error.connection')
  async function save(change: ProjectFolderChange['change']) {
    if (!read.data || write.busy || pending) return
    setPending(change.kind)
    setNotice(undefined)
    try {
      const result = await write.send<ProjectFolderReceipt>(
        path + '/changes',
        { expectedRevision: read.data.revision, change },
        'POST',
        undefined,
        change,
      )
      if (result) {
        const message = {
          add: 'added',
          rename: 'nameSaved',
          remove: 'removed',
          move: 'orderSaved',
        } as const
        setNotice({ kind: message[change.kind], title: result.title })
      }
      return result
    } finally {
      setPending(undefined)
      refresh()
    }
  }
  function edit(id: string) {
    const row = rows.find((r) => r.id === id)
    if (!row) return
    write.clearError()
    setNotice(undefined)
    setForm((f) => ({
      ...f,
      editing: id,
      drafts: { ...f.drafts, [id]: f.drafts[id] ?? { baseTitle: row.title, value: row.title } },
    }))
  }
  function setTitle(value: string) {
    setForm((f) => {
      const id = f.editing,
        draft = id && f.drafts[id]
      return id && draft ? { ...f, drafts: { ...f.drafts, [id]: { ...draft, value } } } : f
    })
  }
  return {
    state: {
      ...form,
      rows,
      ready: !!read.data,
      error,
      notice:
        notice &&
        t(
          ('workspaceSettings.notice.' +
            notice.kind) as `workspaceSettings.notice.${typeof notice.kind}`,
          { title: notice.title },
        ),
      pending: pending ? { kind: pending } : undefined,
    },
    refresh,
    edit,
    setTitle,
    closeEditor: () => setForm((f) => ({ ...f, editing: undefined })),
    setPath: (value: string) => setForm((f) => ({ ...f, path: value })),
    async create() {
      const path = form.path.trim()
      if (path && (await save({ kind: 'add', path })))
        setForm((f) => (f.path === form.path ? { ...f, path: '' } : f))
    },
    acceptCurrentTitle(id: string) {
      const row = rows.find((r) => r.id === id)
      if (row)
        setForm((f) =>
          f.drafts[id]
            ? { ...f, drafts: { ...f.drafts, [id]: { ...f.drafts[id]!, baseTitle: row.title } } }
            : f,
        )
      write.clearError()
    },
    async rename(id: string) {
      const draft = form.drafts[id],
        row = rows.find((r) => r.id === id)
      if (!draft?.value.trim() || draft.baseTitle !== row?.title) return
      const result = await save({ kind: 'rename', id, title: draft.value })
      if (result)
        setForm((f) =>
          f.drafts[id] === draft
            ? {
                ...f,
                drafts: { ...f.drafts, [id]: { baseTitle: result.title, value: result.title } },
              }
            : f,
        )
    },
    async remove(id: string, confirmed: boolean) {
      if (confirmed && (await save({ kind: 'remove', id, confirmed: true })))
        setForm((f) => ({ ...f, editing: f.editing === id ? undefined : f.editing }))
    },
    async move(id: string, direction: 'up' | 'down') {
      const index = rows.findIndex((r) => r.id === id)
      if (index < 0 || (direction === 'up' ? index === 0 : index === rows.length - 1)) return
      const before = rows[direction === 'up' ? index - 1 : index + 2]?.id ?? null
      await save({ kind: 'move', id, before })
    },
  }
}
