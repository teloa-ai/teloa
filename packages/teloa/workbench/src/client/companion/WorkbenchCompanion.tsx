import { useEffect, useMemo, useState, useSyncExternalStore } from 'react'
import type { DeploymentSession } from '@teloa/protocol'
import { useI18n } from '../i18n/provider.tsx'
import { AssistantCompanion } from './AssistantCompanion.tsx'
import { QuickChat } from './quick-chat.ts'
import { AssistantVoiceMessage } from '../voice/AssistantVoiceMessage.tsx'

export default function WorkbenchCompanion({
  owner,
  needCount,
  close,
  openConversation,
  openAttention,
  sessionLost,
}: {
  owner: Extract<DeploymentSession, { status: 'signed-in' }>
  needCount: number | undefined
  close: () => void
  openConversation: () => void
  openAttention: () => void
  sessionLost: () => void
}) {
  const { t } = useI18n()
  const [chat] = useState(() => new QuickChat(owner, sessionLost, t))
  useEffect(() => {
    chat.start()
    return () => chat.dispose()
  }, [chat])
  const activity = useSyncExternalStore(chat.subscribe, chat.getActivity)
  const storage = useMemo(
    () => ({
      getItem: (key: string) => localStorage.getItem(owner.workspace.id + ':' + key),
      setItem: (key: string, value: string) =>
        localStorage.setItem(owner.workspace.id + ':' + key, value),
    }),
    [owner.workspace.id],
  )
  return (
    <AssistantCompanion
      active
      setActive={(active) => {
        if (!active) close()
      }}
      storage={storage}
      activity={activity}
      chat={chat}
      voiceMessage={<AssistantVoiceMessage scope={owner.sessionId + ':' + owner.workspace.id} />}
      needCount={needCount ?? 0}
      attentionKnown={needCount !== undefined}
      openConversation={async () => {
        openConversation()
      }}
      openAttention={openAttention}
    />
  )
}
