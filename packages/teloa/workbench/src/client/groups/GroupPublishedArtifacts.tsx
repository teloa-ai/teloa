import { useState } from 'react'
import type { GroupPublishedArtifact, PublicationDetail, PublicationPage } from '@teloa/protocol'
import { ContextDrawer } from '../ContextDrawer.tsx'
import { PublishedContent } from '../artifacts/PublishedContent.tsx'
import { RequestStatus, scopePath, useBusinessRead } from '../business/read.tsx'
import { useI18n } from '../i18n/provider.tsx'
import { useSurfacePress } from '../use-surface-press.ts'
import css from './CollaborationPage.module.css'

export function GroupArtifactPicker({
  term,
  revision,
  selected,
  full,
  choose,
}: {
  term: string
  revision: number
  selected: GroupPublishedArtifact[]
  full: boolean
  choose: (row: GroupPublishedArtifact) => void
}) {
  const { t } = useI18n()
  const [open, setOpen] = useState(false),
    [range, setRange] = useState({ term, pages: [] as string[] })
  const pages = range.term === term ? range.pages : []
  const setPages = (pages: string[]) => setRange({ term, pages })
  const params = new URLSearchParams({
    query: term.slice(0, 200),
    state: 'available',
    source: 'artifact',
  })
  const cursor = pages.at(-1)
  if (cursor) params.set('before', cursor)
  const list = useBusinessRead<PublicationPage>(
    open ? '/api/publications?' + params : null,
    revision,
  )
  return (
    <details onToggle={(event) => setOpen(event.currentTarget.open)}>
      <summary>{t('collaboration.view.results')}</summary>
      <p>{t('group.published.audience')}</p>
      {list.data ? (
        list.data.items.length ? (
          list.data.items.map((row) => (
            <button
              type="button"
              key={row.id}
              className={css.fileRow}
              disabled={full || selected.some((s) => s.id === row.id)}
              onClick={() =>
                choose({
                  id: row.id,
                  title: row.title,
                  version: row.version,
                  targetName: row.targetName,
                  digest: row.digest,
                })
              }
            >
              {row.title} · v{row.version} · {row.targetName}
            </button>
          ))
        ) : (
          <p>{t('artifact.directory.empty')}</p>
        )
      ) : (
        open && <RequestStatus error={list.error} />
      )}
      {pages.length > 0 && (
        <button type="button" onClick={() => setPages(pages.slice(0, -1))}>
          {t('collaboration.form.back')}
        </button>
      )}
      {list.data?.next && (
        <button type="button" onClick={() => setPages([...pages, list.data!.next!])}>
          {t('group.messages.moreResults')}
        </button>
      )}
    </details>
  )
}
export function GroupArtifactReader({
  root,
  message,
  reference,
  employee,
  revision,
  close,
}: {
  root: string
  message: string
  reference: GroupPublishedArtifact
  employee: string | null
  revision: number
  close: () => void
}) {
  const { t, dateTime } = useI18n()
  const [file, setFile] = useState('')
  const path = root + '/messages/' + message + '/published-artifacts/' + reference.id
  const reader = scopePath(path, employee)
  const press = useSurfacePress<HTMLDivElement>(reader + ':' + reference.digest)
  const read = useBusinessRead<PublicationDetail>(reader, revision)
  const value = read.data
  const visible =
    value &&
    value.id === reference.id &&
    value.digest === reference.digest &&
    value.version === reference.version &&
    value.content
  return (
    <ContextDrawer
      title={visible ? value.title : t('collaboration.reference.openArtifact')}
      close={close}
      padded
    >
      <div {...press.surface}>
        {visible ? (
          <>
            <p>
              {t('artifact.publication.sourceVersion', { version: value.version })} ·{' '}
              {value.targetName} · {dateTime(new Date(value.publishedAt))}
            </p>
            <PublishedContent
              content={visible}
              file={file}
              setFile={setFile}
              beginFilePress={press.begin}
              filePath={(id) => scopePath(path + '/files/' + id, employee)}
            />
          </>
        ) : value || read.error ? (
          <p role="alert">{t('collaboration.reference.artifactUnavailable')}</p>
        ) : (
          <RequestStatus />
        )}
      </div>
    </ContextDrawer>
  )
}
