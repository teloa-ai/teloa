import { useCallback, useRef, useState } from 'react'
import { conversationPlace } from '@teloa/protocol'
import { useBusinessRead } from '../business/read.tsx'
import { usePlaceRequest } from './use-place-request.ts'

export function useConversationPlace(id: string | undefined, session: string) {
  const sequence = useRef(0)
  const [revision, setRevision] = useState(0)
  const [retry, setRetry] = useState<{ conversation: string; revision: number }>()
  const [change, setChange] = useState<{ conversation: string; readAfter?: number }>()
  const refresh = useCallback(() => {
    const next = ++sequence.current
    setRevision(next)
    return next
  }, [])
  const place = useBusinessRead(
    id ? '/conversations/' + id + '/context' : null,
    revision,
    true,
    conversationPlace,
  )
  function retryBinding() {
    if (id) setRetry({ conversation: id, revision: refresh() })
  }
  const awaitingRetry =
    retry &&
    retry.conversation === id &&
    (!('revision' in place) || place.revision < retry.revision)
  function beginChange(conversation: string) {
    const attempt = { conversation }
    setChange(attempt)
    return () => {
      // A read started after the write settles determines which environment now owns new actions.
      const readAfter = refresh()
      setChange((current) => (current === attempt ? { conversation, readAfter } : current))
    }
  }
  const request = usePlaceRequest(session, id, beginChange)
  const updating =
    change !== undefined &&
    change.conversation === id &&
    (change.readAfter === undefined ||
      !place.data ||
      !('revision' in place) ||
      place.revision < change.readAfter)
  return {
    place,
    revision,
    refresh,
    request,
    updating,
    changing: updating || request.pending,
    bindingFailure: awaitingRetry ? undefined : place.failure,
    retryBinding,
  }
}
