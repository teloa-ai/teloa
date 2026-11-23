import { useState } from 'react'
import { isDraftTemporary, readDraft, saveDraft } from '../../conversation/drafts.ts'

type LocalReply = { id: string | null; base: number; body: string }

function recover(scope: string, source: string): LocalReply | null {
  try {
    const input = JSON.parse(readDraft(scope, source, 'group-reply'))
    if (
      input &&
      (input.id === null || typeof input.id === 'string') &&
      Number.isSafeInteger(input.base) &&
      input.base >= 0 &&
      typeof input.body === 'string' &&
      input.body.length <= 8000
    )
      return input
  } catch {
    /* A missing or invalid browser draft leaves the saved edition available. */
  }
  return null
}

export function useReplyBuffer(scope: string, source: string) {
  const [local, setLocal] = useState(() => recover(scope, source))
  const [temporary, setTemporary] = useState(() => isDraftTemporary(scope, source, 'group-reply'))
  function change(next: LocalReply | null) {
    setLocal(next)
    setTemporary(!saveDraft(scope, source, 'group-reply', next ? JSON.stringify(next) : ''))
  }
  return [local, change, temporary] as const
}
