import { useEffect, useRef, useState } from 'react'
import { readDraft, saveDraft } from './drafts.ts'
import { teamRequest } from '../teams-client.ts'

/** Keep an existing private draft until the user explicitly appends the new description. */
export function usePrepareAssistantDraft(scope: string, onPrepared?: () => void) {
  const [busy, setBusy] = useState(false),
    [problem, setProblem] = useState('')
  const [conflict, setConflict] = useState<{ id: string; text: string }>()
  const pending = useRef<AbortController>()
  useEffect(() => () => pending.current?.abort(), [])
  function open(id: string, text: string) {
    saveDraft(scope, id, 'full', text)
    onPrepared?.()
    location.hash = 'conversation=' + id
  }
  async function prepare(text: string) {
    if (!text.trim() || pending.current) return
    const controller = new AbortController()
    pending.current = controller
    setBusy(true)
    setProblem('')
    try {
      const { id } = await teamRequest<{ id: string }>(
        '/conversations/assistant',
        'POST',
        {},
        controller.signal,
      )
      if (controller.signal.aborted) return
      const prior = readDraft(scope, id, 'full')
      if (prior && prior !== text) {
        setConflict({ id, text })
        return
      }
      open(id, text)
    } catch (e) {
      if (!controller.signal.aborted) setProblem((e as Error).message)
    } finally {
      if (!controller.signal.aborted) {
        setBusy(false)
        pending.current = undefined
      }
    }
  }
  function append() {
    if (!conflict) return
    const current = readDraft(scope, conflict.id, 'full')
    open(
      conflict.id,
      current && current !== conflict.text ? current + '\n\n' + conflict.text : conflict.text,
    )
  }
  return {
    busy,
    problem,
    conflict: !!conflict,
    prepare,
    append,
    cancel: () => setConflict(undefined),
    clearProblem: () => setProblem(''),
  }
}
