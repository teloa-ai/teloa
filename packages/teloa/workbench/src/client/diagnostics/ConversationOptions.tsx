import { MoreHorizontal } from 'lucide-react'
import { useState } from 'react'
import { DetailsMenu } from '../artifacts/DetailsMenu.tsx'
import { ConversationFiles } from '../artifacts/ConversationFiles.tsx'
import { conversationHeaderCopy } from '../conversation-header-copy.ts'
import { useI18n } from '../i18n/provider.tsx'
import { DiagnosticDownloadButton } from './DiagnosticDownloadButton.tsx'
import { downloadConversation } from './download.ts'
import css from '../WorkbenchFrame.module.css'

export function ConversationOptions({
  id,
  revision,
  create,
}: {
  id: string
  revision: number
  create?: () => void
}) {
  const [files, setFiles] = useState(false)
  // Keep the actions under the pointer in place while conversation metadata is arriving.
  const [offerNewConversation, setOfferNewConversation] = useState(false)
  const { locale, t } = useI18n(),
    label = conversationHeaderCopy(locale, 'options')
  return (
    <>
      <DetailsMenu className={css.messageContext} resetKey={id} closeOnSelect>
        <summary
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
          <button type="button" role="menuitem" onClick={() => setFiles(true)}>
            {t('shell.artifacts')}
          </button>
          <DiagnosticDownloadButton id={id} download={downloadConversation} menu />
        </div>
      </DetailsMenu>
      {files && (
        <ConversationFiles conversation={id} revision={revision} close={() => setFiles(false)} />
      )}
    </>
  )
}
