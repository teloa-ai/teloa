import { MoreHorizontal } from 'lucide-react'
import { useContext, useRef, useState } from 'react'
import { SideSelection } from '../side-chats/selection.tsx'
import { DetailsMenu } from '../artifacts/DetailsMenu.tsx'
import { ConversationFiles } from '../artifacts/ConversationFiles.tsx'
import { conversationHeaderCopy } from '../conversation-header-copy.ts'
import { useI18n } from '../i18n/provider.tsx'
import { DiagnosticDownloadButton } from './DiagnosticDownloadButton.tsx'
import { ConversationUsage } from '../models/ConversationUsage.tsx'
import type { DirectoryOwner } from '../work/directory-data.ts'
import { downloadConversation } from './download.ts'
import css from '../WorkbenchFrame.module.css'

export function ConversationOptions({
  id,
  owner,
  onSessionRefresh,
  revision,
  create,
  openFeedback,
}: {
  id: string
  owner: DirectoryOwner
  onSessionRefresh: () => void
  revision: number
  create?: () => void
  openFeedback?: ((trigger: HTMLElement) => void) | undefined
}) {
  const [detail, setDetail] = useState<'files' | 'usage'>()
  const opener = useRef<HTMLElement>(null)
  const side = useContext(SideSelection)
  // Keep the actions under the pointer in place while conversation metadata is arriving.
  const [offerNewConversation, setOfferNewConversation] = useState(false)
  const { locale, t } = useI18n(),
    label = conversationHeaderCopy(locale, 'options')
  return (
    <>
      <DetailsMenu className={css.messageContext} resetKey={id} closeOnSelect>
        <summary
          ref={opener}
          onClick={() => setOfferNewConversation(Boolean(create))}
          data-teloa-conversation-options
          data-conversation-id={id}
          aria-label={label}
          title={label}
        >
          <MoreHorizontal size={16} />
        </summary>
        <div role="menu">
          {offerNewConversation && (
            <button type="button" role="menuitem" disabled={!create} onClick={create}>
              {t('navigation.newConversation')}
            </button>
          )}
          <button type="button" role="menuitem" onClick={() => setDetail('files')}>
            {t('shell.artifacts')}
          </button>
          {side && (
            <button
              type="button"
              role="menuitem"
              aria-haspopup="dialog"
              onClick={() => side.openList(opener.current ?? undefined)}
            >
              {t('side.history')}
            </button>
          )}
          <button
            type="button"
            role="menuitem"
            aria-haspopup="dialog"
            onClick={() => setDetail('usage')}
          >
            {t('workspaceModel.usage')}
          </button>
          <DiagnosticDownloadButton id={id} download={downloadConversation} menu />
          {openFeedback && (
            <button
              type="button"
              role="menuitem"
              aria-haspopup="dialog"
              onClick={() => {
                if (opener.current) openFeedback(opener.current)
              }}
            >
              {t('feedback.menu')}
            </button>
          )}
        </div>
      </DetailsMenu>
      {detail === 'usage' && (
        <ConversationUsage
          id={id}
          owner={owner}
          onSessionRefresh={onSessionRefresh}
          close={() => setDetail(undefined)}
        />
      )}
      {detail === 'files' && (
        <ConversationFiles
          conversation={id}
          revision={revision}
          close={() => setDetail(undefined)}
        />
      )}
    </>
  )
}
