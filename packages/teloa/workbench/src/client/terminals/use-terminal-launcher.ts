import { useCallback, useRef, useState } from 'react'
import type { ConversationPlace, TerminalView } from '@teloa/protocol'
import { useWorkbenchWrite } from '../use-workbench-write.ts'

/** Both entry points open a terminal in the environment selected at the time of the gesture. */
export function useTerminalLauncher(
  session: string,
  conversation: string | undefined,
  place: ConversationPlace | undefined,
) {
  const write = useWorkbenchWrite(session, 'terminal')
  const [opened, setOpened] = useState<TerminalView>()
  const acknowledge = useCallback(
    (id: string) => setOpened((tab) => (tab?.id === id ? undefined : tab)),
    [],
  )
  const current = useRef(conversation)
  current.current = conversation
  const chosen = place?.environments.find((environment) => environment.id === place.environmentId)
  const available = Boolean(chosen?.available && chosen.online && place?.directory && conversation)
  async function launch(shell?: string) {
    if (!available || !chosen || !place || !conversation) return
    const tab = await write.send<TerminalView>('/conversations/' + conversation + '/terminals', {
      environmentId: chosen.id,
      contextRevision: place.revision,
      cols: 80,
      rows: 24,
      ...(shell ? { shell } : {}),
    })
    if (tab && tab.conversationId === current.current) {
      setOpened(tab)
      return 'terminal:' + tab.id
    }
  }
  return {
    launch,
    acknowledge,
    available,
    busy: write.busy,
    error: write.error,
    opened: opened?.conversationId === conversation ? opened : undefined,
  }
}
