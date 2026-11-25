import { useCallback, useRef, useState } from 'react'
import type { ConversationPlace } from '@teloa/protocol'
import { useBusinessRead } from '../business/read.tsx'

export function useConversationPlace(id: string | undefined) {
  const sequence = useRef(0)
  const [revision, setRevision] = useState(0)
  const [change, setChange] = useState<{ conversation: string; readAfter?: number }>()
  const refresh = useCallback(() => {
    const next = ++sequence.current
    setRevision(next)
    return next
  }, [])
  const place = useBusinessRead<ConversationPlace>(
    id ? '/conversations/' + id + '/context' : null,
    revision,
    true,
  )
  function beginChange(conversation: string) {
    const attempt = { conversation }
    setChange(attempt)
    return () => {
      // A read started after the write settles determines which environment now owns new actions.
      const readAfter = refresh()
      setChange((current) => (current === attempt ? { conversation, readAfter } : current))
    }
  }
  const changing =
    change !== undefined &&
    change.conversation === id &&
    (change.readAfter === undefined || !('revision' in place) || place.revision < change.readAfter)
  return { place, revision, refresh, beginChange, changing }
}
