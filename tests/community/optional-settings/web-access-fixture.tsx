import { renderReview } from '../team-editions/review-renderer.tsx'
import {
  WebAccessSettings,
  type WebAccessSettingsPort,
  type WebAccessSettingsValue,
} from '../../../packages/teloa/workbench/src/client/conditional-settings/WebAccessSettings.tsx'
import { createWebAccessDraftStore } from '../../../packages/teloa/workbench/src/client/conditional-settings/web-access-drafts.ts'

let stored: WebAccessSettingsValue = { version: 3, enabled: false, blocked: ['source.example'] }
let receipt: WebAccessSettingsValue | undefined
let loseReply = false
const sent: { requestId: string; expectedVersion: number }[] = []
let recovered = 0
const scopes = { owner: createWebAccessDraftStore(), other: createWebAccessDraftStore() }
const api: WebAccessSettingsPort = {
  get: async () => stored,
  change: async (input) => {
    sent.push({ requestId: input.requestId, expectedVersion: input.expectedVersion })
    if (stored.version !== input.expectedVersion) throw { code: 'version_conflict' }
    stored = { version: stored.version + 1, enabled: input.enabled, blocked: [...input.blocked] }
    if (loseReply) {
      receipt = stored
      loseReply = false
      throw Error('fixture reply missing')
    }
    return stored
  },
  pending: () => !!receipt,
  recover: async () => {
    if (!receipt) throw Error('no pending request')
    recovered++
    const result = receipt
    receipt = undefined
    return result
  },
  hasRecoveryError: () => false,
  discard: () => {
    receipt = undefined
  },
}
function show(target: 'owner' | 'other' | 'away') {
  if (target === 'away') return renderReview(null)
  renderReview(<WebAccessSettings key={target} api={api} drafts={scopes[target]} />)
}
Object.assign(window, {
  webAccessFixture: {
    show,
    advance: () => {
      stored = { ...stored, version: stored.version + 1 }
    },
    replaceBlocked: () => {
      stored = { ...stored, version: stored.version + 1, blocked: ['changed.example'] }
    },
    loseReply: () => {
      loseReply = true
    },
    result: () => ({ sent, recovered, stored }),
  },
})
