import { useState } from 'react'
import type { ConversationFilePage } from '@teloa/protocol'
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
}: {
  conversation: string
  revision: number
}) {
  const { t } = useI18n()
  const [pages, setPages] = useState<string[]>([]),
    [fileId, setFileId] = useState(''),
    [publish, setPublish] = useState(false)
  const path = '/conversations/' + encodeURIComponent(conversation) + '/files',
    before = pages.at(-1)
  const list = useBusinessRead<ConversationFilePage>(
    before ? path + '?before=' + before : path,
    revision,
  )
  if (list.error) return <RequestStatus error={list.error} />
  if (!list.data || (!pages.length && !list.data.items.length)) return null
  const selected = list.data.items.find((file) => file.id === fileId)
  return (
    <section aria-label={t('artifact.panel.text.006')} data-conversation-files>
      <div className={css.previewActions}>
        {list.data.items.map((f) => (
          <button
            key={f.id}
            type="button"
            onClick={() => {
              setFileId(f.id)
              setPublish(false)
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
        {list.data.next && (
          <button type="button" onClick={() => setPages((p) => [...p, list.data!.next!])}>
            {t('artifact.publication.more')}
          </button>
        )}
      </div>
      {selected && (
        <ArtifactPanel count={list.data.items.length} close={() => setFileId('')}>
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
        </ArtifactPanel>
      )}
    </section>
  )
}
