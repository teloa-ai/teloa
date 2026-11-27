import type { ConversationContinuationStatus } from '@teloa/protocol'

type Facts = {
  identity: object
  current: boolean
  ready: boolean
  running: boolean
  pending: boolean
  blocked: boolean
}
type ContinuationPorts = {
  sessionId: string
  facts: () => Facts
  subscribe: (listener: () => void) => () => void
  inspect: () => Promise<ConversationContinuationStatus>
  resume: (prefixSha256: string) => Promise<{ sessionId: string; accepted: boolean }>
}
type Checkpoint = { identity: object; digest: string; unconfirmed: boolean }
type State = { available: boolean; busy: boolean; error: boolean }
const hidden: State = { available: false, busy: false, error: false }

function eligible(facts: Facts) {
  return facts.current && facts.ready && !facts.running && !facts.pending && !facts.blocked
}

/** Selection, history and connection changes may inspect a checkpoint. Only the button resumes it. */
export function createSessionContinuation(ports: ContinuationPorts) {
  const listeners = new Set<() => void>()
  let state = hidden
  let checked: Checkpoint | undefined
  let submitting: Checkpoint | undefined
  let generation = 0
  let queued = false
  let stop: (() => void) | undefined

  function publish(next: State) {
    if (
      next.available === state.available &&
      next.busy === state.busy &&
      next.error === state.error
    )
      return
    state = next
    for (const listener of listeners) listener()
  }
  async function inspect() {
    queued = false
    if (!listeners.size) return
    const epoch = ++generation
    const before = ports.facts()
    if (checked && checked.identity !== before.identity) {
      checked = undefined
      submitting = undefined
      publish(hidden)
    }
    if (!eligible(before)) return publish(hidden)
    if (submitting) return
    try {
      const result = await ports.inspect()
      const now = ports.facts()
      if (epoch !== generation || now.identity !== before.identity || !eligible(now)) return
      if (result.sessionId !== ports.sessionId || typeof result.available !== 'boolean')
        throw Error('Invalid continuation status')
      if (!result.available) {
        checked = undefined
        return publish(hidden)
      }
      if (typeof result.prefixSha256 !== 'string' || !/^[a-f0-9]{64}$/.test(result.prefixSha256))
        throw Error('Invalid checkpoint digest')
      // An unknown write keeps the original checkpoint even when a newer one is offered.
      if (!checked?.unconfirmed)
        checked = { identity: before.identity, digest: result.prefixSha256, unconfirmed: false }
      publish({ available: true, busy: false, error: checked.unconfirmed })
    } catch {
      if (epoch === generation) publish(hidden)
    }
  }
  function refresh() {
    if (queued || !listeners.size) return
    queued = true
    queueMicrotask(() => void inspect())
  }
  return {
    getSnapshot: () => state,
    subscribe(listener: () => void) {
      listeners.add(listener)
      if (listeners.size === 1) {
        stop = ports.subscribe(refresh)
        refresh()
      }
      return () => {
        listeners.delete(listener)
        if (!listeners.size) {
          generation++
          stop?.()
          stop = undefined
          submitting = undefined
          checked = undefined
          state = hidden
        }
      }
    },
    async continue() {
      const facts = ports.facts()
      const original = checked
      if (
        !state.available ||
        submitting ||
        original?.identity !== facts.identity ||
        !eligible(facts)
      )
        throw Error('Continuation unavailable')
      generation++
      submitting = original
      publish({ available: true, busy: true, error: false })
      let requested = false
      try {
        const now = ports.facts()
        if (submitting !== original || now.identity !== original.identity || !eligible(now))
          throw Error('Conversation changed')
        requested = true
        const receipt = await ports.resume(original.digest)
        if (receipt?.sessionId !== ports.sessionId || receipt.accepted !== true)
          throw Error('Continuation unconfirmed')
        if (submitting === original) checked = undefined
      } catch (error) {
        if (requested) original.unconfirmed = true
        throw error
      } finally {
        if (submitting === original) {
          submitting = undefined
          const now = ports.facts()
          publish(
            checked && checked.identity === now.identity && eligible(now)
              ? { available: true, busy: false, error: checked.unconfirmed }
              : hidden,
          )
          refresh()
        }
      }
    },
  }
}
