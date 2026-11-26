import { renderReview } from '../team-editions/review-renderer.tsx'
import { SessionContinuationButton } from '../../../packages/teloa/workbench/src/client/conversation/continuation/SessionContinuationButton.tsx'
import { createSessionContinuation } from '../../../packages/teloa/workbench/src/client/conversation/continuation/session-continuation.ts'

const sessionId = 'fixture-conversation'
const prefix = 'a'.repeat(64)
const facts = {
  identity: {},
  current: true,
  ready: true,
  running: false,
  pending: false,
  blocked: false,
}
const calls: string[] = []
let offered = true
let notify = () => {}
let reply: ((accepted: boolean) => void) | undefined
const port = createSessionContinuation({
  sessionId,
  facts: () => facts,
  subscribe(listener) {
    notify = listener
    return () => {
      notify = () => {}
    }
  },
  inspect: async () => ({ sessionId, available: offered, prefixSha256: prefix }),
  resume: (digest) => {
    calls.push(digest)
    return new Promise((resolve) => {
      reply = (accepted) => {
        if (accepted) offered = false
        resolve({ sessionId, accepted })
      }
    })
  },
})
renderReview(
  <main>
    <textarea aria-label="对话草稿" defaultValue="尚未发送的提纲" />
    <div id="sample">
      <SessionContinuationButton port={port} />
    </div>
  </main>,
)
Object.assign(globalThis, {
  continuationReview: {
    calls,
    reply: (accepted: boolean) => reply?.(accepted),
    online(ready: boolean) {
      facts.ready = ready
      notify()
    },
  },
})
