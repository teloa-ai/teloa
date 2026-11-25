import { useState } from 'react'
import { FileText, MoreHorizontal, Search } from 'lucide-react'
import type { SharedGroupFile } from '@teloa/protocol'
import { ContextDrawer } from '../../ContextDrawer.tsx'
import { DangerConfirm } from '../../DangerConfirm.tsx'
import { DetailsMenu } from '../../artifacts/DetailsMenu.tsx'
import { RequestStatus, useBusinessRead } from '../../business/read.tsx'
import { useI18n } from '../../i18n/provider.tsx'
import { useWorkbenchWrite } from '../../use-workbench-write.ts'
import css from './GroupMaterialsPanel.module.css'

export function GroupFilesPanel({
  root,
  scope,
  revision,
  close,
  preview,
  refresh,
  members,
}: {
  root: string
  scope: string
  revision: number
  close: () => void
  preview: (file: SharedGroupFile) => void
  refresh: () => void
  members: () => void
}) {
  const { t, number } = useI18n()
  const read = useBusinessRead<{ files: SharedGroupFile[] }>(root + '/files', revision, true)
  const [query, setQuery] = useState(''),
    [target, setTarget] = useState<SharedGroupFile | null>(null)
  const write = useWorkbenchWrite(scope, 'group')
  const rows = read.data?.files.filter((file) =>
    file.name.toLocaleLowerCase().includes(query.trim().toLocaleLowerCase()),
  )
  return (
    <ContextDrawer title={t('collaboration.view.materials')} close={close}>
      <section className={css.root}>
        <label className={css.search}>
          <Search size={15} />
          <input
            type="search"
            aria-label={t('group.materials.search')}
            placeholder={t('group.materials.search')}
            value={query}
            onChange={(e) => setQuery(e.target.value)}
          />
        </label>
        {!rows ? (
          <RequestStatus error={read.error} />
        ) : rows.length ? (
          rows.map((file) => (
            <div className={css.file} key={file.id}>
              <FileText size={18} />
              <div>
                <button type="button" className={css.fileName} onClick={() => preview(file)}>
                  {file.name}
                </button>
                <small>
                  {t('collaboration.attachment.size', {
                    size: number(file.bytes) + ' B',
                    type: file.mediaType,
                  })}
                </small>
              </div>
              <DetailsMenu className={css.more}>
                <summary aria-label={t('group.materials.more', { name: file.name })}>
                  <MoreHorizontal size={16} />
                </summary>
                <div role="menu">
                  <button
                    role="menuitem"
                    type="button"
                    onClick={(e) => {
                      e.currentTarget.closest('details')?.removeAttribute('open')
                      setTarget(file)
                    }}
                  >
                    {t('collaboration.attachment.withdraw')}
                  </button>
                </div>
              </DetailsMenu>
            </div>
          ))
        ) : (
          <div className={css.empty}>
            <FileText size={25} />
            <p>{t(query ? 'group.materials.noMatch' : 'collaboration.attachment.sectionEmpty')}</p>
          </div>
        )}
        {!!read.data?.files.length && (
          <p className={css.note}>{t('collaboration.attachment.sectionHint')}</p>
        )}
        <details className={css.help}>
          <summary>{t('group.materials.accessHelp')}</summary>
          <p>{t('group.materials.accessHelpBody')}</p>
          <button type="button" onClick={members}>
            {t('group.materials.openMembers')}
          </button>
        </details>
        {target && (
          <DangerConfirm
            title={t('collaboration.attachment.withdraw')}
            intro={target.name}
            note={t('collaboration.attachment.withdrawConfirm')}
            confirmLabel={t('collaboration.attachment.withdraw')}
            busy={write.busy}
            error={write.error}
            close={() => setTarget(null)}
            confirm={async () => {
              if (await write.send(root + '/files/' + target.id, {}, 'DELETE')) {
                setTarget(null)
                refresh()
              }
            }}
          />
        )}
      </section>
    </ContextDrawer>
  )
}
