import { useEffect, useRef, useState } from 'react'
import { draftRevision, readDraft, saveDraft } from './drafts.ts'
import { teamRequest } from '../teams-client.ts'

type VerifySource = (signal: AbortSignal) => Promise<void>
type Conflict = { id: string; text: string; verify?: VerifySource }

/** Keep an existing private draft until the user explicitly appends the new description. */
export function usePrepareAssistantDraft(scope: string, onPrepared?: () => void) {
  const [busy, setBusy] = useState(false),
    [problem, setProblem] = useState('')
  const [conflict, setConflict] = useState<Conflict>()
  const pending = useRef<AbortController>()
  useEffect(() => () => pending.current?.abort(), [])
  function open(id: string, text: string) {
    saveDraft(scope, id, 'full', text)
    onPrepared?.()
    location.hash = 'conversation=' + id
  }
  async function place(
    text: string,
    verify?: VerifySource,
    appendTo?: { id: string; revision: number },
  ) {
    if (!text.trim() || pending.current) return
    const controller = new AbortController()
    pending.current = controller
    setBusy(true)
    setProblem('')
    try {
      const { id } =
        appendTo ??
        (await teamRequest<{ id: string }>(
          '/conversations/assistant',
          'POST',
          {},
          controller.signal,
        ))
      if (controller.signal.aborted) return
      await verify?.(controller.signal)
      if (controller.signal.aborted) return
      const prior = readDraft(scope, id, 'full')
      if (
        appendTo ? draftRevision(scope, id, 'full') !== appendTo.revision : prior && prior !== text
      ) {
        setConflict({ id, text, ...(verify && { verify }) })
        return
      }
      open(id, appendTo && prior && prior !== text ? prior + '\n\n' + text : text)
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
    void place(conflict.text, conflict.verify, {
      id: conflict.id,
      revision: draftRevision(scope, conflict.id, 'full'),
    })
  }
  return {
    busy,
    problem,
    conflict: !!conflict,
    prepare: (text: string, verify?: VerifySource) => place(text, verify),
    append,
    cancel: () => {
      pending.current?.abort()
      pending.current = undefined
      setBusy(false)
      setConflict(undefined)
      setProblem('')
    },
    clearProblem: () => setProblem(''),
  }
}
