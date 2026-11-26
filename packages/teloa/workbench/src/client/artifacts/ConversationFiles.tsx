import { useState } from 'react'
import type { ConversationFile, ConversationFilePage } from '@teloa/protocol'
import { ContextDrawer } from '../ContextDrawer.tsx'
import { RequestStatus, useBusinessRead } from '../business/read.tsx'
import { useI18n } from '../i18n/provider.tsx'
import { ArtifactPublicationPanel } from './ArtifactPublicationPanel.tsx'
import { StoredAssetPreview } from './ArtifactAssetPreview.tsx'
import { ArtifactPanel } from './ArtifactPanel.tsx'
import css from './ArtifactPanel.module.css'

export function ConversationFiles({
  conversation,
  revision,
  close,
}: {
  conversation: string
  revision: number
  close?: () => void
}) {
  const { t } = useI18n()
  const [pages, setPages] = useState<string[]>([]),
    [selection, select] = useState<{ conversation: string; file: ConversationFile } | null>(null)
  const query = new URLSearchParams()
  if (!close) query.set('view', 'withoutReply')
  const before = pages.at(-1)
  if (before) query.set('before', before)
  const path = '/conversations/' + encodeURIComponent(conversation) + '/files'
  const list = useBusinessRead<ConversationFilePage>(
    path + (query.size ? '?' + query : ''),
    revision,
    true,
  )
  const items = list.data?.items ?? []
  const selected = selection?.conversation === conversation && !list.error ? selection.file : null
  const listing =
    !list.data || list.error ? (
      <RequestStatus error={list.error} />
    ) : !items.length && !pages.length ? (
      <p>{t('artifact.panel.text.028')}</p>
    ) : (
      <div className={css.previewActions}>
        {items.map((f) => (
          <button
            key={f.id}
            type="button"
            onClick={() => {
              select({ conversation, file: f })
            }}
          >
            {f.title}
          </button>
        ))}
        {!!pages.length && (
          <button type="button" onClick={() => setPages((p) => p.slice(0, -1))}>
            {t('library.back')}
          </button>
        )}
        {list.data?.next && (
          <button type="button" onClick={() => setPages((p) => [...p, list.data!.next!])}>
            {t('artifact.publication.more')}
          </button>
        )}
      </div>
    )
  const detail = selected && <ConversationFileDetail key={selected.id} selected={selected} />
  if (close)
    return (
      <ArtifactPanel count={items.length} close={close}>
        {detail ? (
          <>
            <button
              type="button"
              onClick={() => {
                select(null)
              }}
            >
              {t('library.back')}
            </button>
            {detail}
          </>
        ) : (
          listing
        )}
      </ArtifactPanel>
    )
  if (list.error) return <RequestStatus error={list.error} />
  if (!list.data || (!pages.length && !items.length && !selected)) return null
  return (
    <section aria-label={t('artifact.panel.text.006')} data-conversation-files>
      {(items.length > 0 || pages.length > 0) && listing}
      {detail && (
        <ArtifactPanel count={Math.max(1, items.length)} close={() => select(null)}>
          {detail}
        </ArtifactPanel>
      )}
    </section>
  )
}

export function ConversationFileDetail({ selected }: { selected: ConversationFile }) {
  const { t } = useI18n()
  const [publish, setPublish] = useState(false)
  return (
    <>
      <h3>{selected.title}</h3>
      <div className={css.previewActions}>
        <a download={selected.title} href={'/api/files/' + selected.id}>
          {t('artifactFiles.download')}
        </a>
        <button type="button" onClick={() => setPublish(true)}>
          {t('artifact.publication.entry')}
        </button>
      </div>
      <StoredAssetPreview file={selected} path={'/api/files/' + selected.id} />
      {publish && (
        <ContextDrawer title={t('artifact.publication.entry')} close={() => setPublish(false)}>
          <ArtifactPublicationPanel
            source={{ kind: 'file', executionId: selected.executionId, fileId: selected.id }}
            title={selected.title}
            version={1}
          />
        </ContextDrawer>
      )}
    </>
  )
}
