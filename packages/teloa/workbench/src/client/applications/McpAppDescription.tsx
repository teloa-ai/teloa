import { useState } from 'react'
import { ArrowLeft, Library } from 'lucide-react'
import { ToolbarIconButton } from '../skills/ToolbarIconButton.tsx'
import { useBusinessRead } from '../business/read.tsx'
import { PrepareDescription } from '../resource-drafts/PrepareDescription.tsx'
import { useI18n } from '../i18n/provider.tsx'
import { EntryDrafts } from '../resource-drafts/EntryDrafts.tsx'
import css from './CreateEntry.module.css'

/** The original market entry prepares text in the personal composer. Sending it is a separate user action. */
export function McpAppDescription({
  scope,
  template = false,
}: {
  scope: string
  template?: boolean
}) {
  const { t } = useI18n(),
    key = template ? 'market-share-application' : 'market-custom-mcp'
  const [revision, setRevision] = useState(0)
  const [other, setOther] = useState(false)
  const otherDrafts = useBusinessRead<{ total: number }>(
    template && !other ? '/api/resource-drafts?resource=other-template' : null,
    revision,
    true,
  )
  const group = other ? 'other-template' : template ? 'application-template' : 'remote-mcp'
  return (
    <section className={css.entry} aria-label={t('create.entity.app')}>
      {template && (other || !!otherDrafts.data?.total) && (
        <ToolbarIconButton
          label={
            other
              ? t('market.create.current')
              : t('market.create.others', { count: otherDrafts.data?.total ?? 0 })
          }
          icon={other ? ArrowLeft : Library}
          onClick={() => setOther(!other)}
        />
      )}
      {!other && (
        <PrepareDescription
          scope={scope}
          storageKey={key}
          placeholder={t('create.sentence.placeholder.app')}
          format={(sentence) =>
            [
              template
                ? t('market.apps.appPrompt')
                : t('create.sentence.prompt.entity', { entity: t('create.entity.app') }),
              t('mcp.setup.prompt'),
              sentence,
            ].join('\n')
          }
        />
      )}
      <EntryDrafts
        key={group + ':' + revision}
        group={group}
        template={template && !other}
        ready={!template || other || !!otherDrafts.data || !!otherDrafts.error}
        refresh={() => setRevision((n) => n + 1)}
      />
    </section>
  )
}
