import { renderReview } from '../team-editions/review-renderer.tsx'
import { ImChannelsSettingsPage } from '../../../packages/teloa/workbench/src/client/conditional-settings/ImChannelsSettingsPage.tsx'
import type {
  ImBindingSummary,
  ImChannelsApi,
  ImGroupBindingSummary,
} from '../../../packages/teloa/workbench/src/client/conditional-settings/im-channels-api.ts'

const calls: string[] = []
let readCount = 0,
  pending = true,
  pairNumber = 0
const user: ImBindingSummary = {
  channelId: 'telegram',
  imUserId: 'sample-user',
  displayName: '样本成员',
  boundAt: '2026-01-01T00:00:00Z',
  target: { kind: 'assistant' },
}
let groupRows: ImGroupBindingSummary[] = []
const roles = async () => [{ id: 'duty', name: '值班员工' }]
const groups = async () => [{ id: 'review', name: '复核协作群' }]
const api: ImChannelsApi = {
  async channels() {
    readCount++
    return [
      {
        channelId: 'telegram',
        kind: 'telegram',
        label: 'Telegram',
        enabled: true,
        credentialsSaved: true,
        status: { connected: true },
        bindings: 1,
        groups: groupRows.length,
      },
    ]
  },
  bindings: async () => [user],
  groups: async () => groupRows,
  needsReview: () => pending,
  recover: async () => {
    calls.push('recover')
    pending = false
  },
  discard: () => {
    calls.push('discard')
    pending = false
  },
  save: async ({ kind, credentials }) => {
    calls.push('save:' + kind + ':' + Object.keys(credentials).sort().join(','))
  },
  enable: async (id) => {
    calls.push('enable:' + id)
  },
  disable: async (id) => {
    calls.push('disable:' + id)
  },
  remove: async (id) => {
    calls.push('remove:' + id)
  },
  createPairing: async (id) => {
    calls.push('pair:' + id)
    return {
      code: String(403120 + ++pairNumber),
      expiresAt: new Date(Date.now() + 240000).toISOString(),
    }
  },
  changeTarget: async (channel, person, target) => {
    calls.push('change:' + channel + ':' + person)
    user.target = target
  },
  removeBinding: async (channel, person) => {
    calls.push('unbind:' + channel + ':' + person)
  },
  bindGroup: async (channelId, chatId, groupId) => {
    calls.push(['bind', channelId, chatId, groupId].join(':'))
    groupRows = [{ channelId, chatId, groupId, boundAt: '2026-01-01T00:00:00Z' }]
  },
  unbindGroup: async (channelId, chatId) => {
    calls.push('unlink:' + channelId + ':' + chatId)
    groupRows = []
  },
}
function show(state: 'loading' | 'ready' | 'unavailable', originalNotices = true) {
  if (state === 'ready')
    return renderReview(
      <ImChannelsSettingsPage
        state="ready"
        api={api}
        groups={groups}
        roles={roles}
        downloadsChannelSdk={originalNotices}
        limits={originalNotices ? ['workbenchCard', 'restart'] : []}
      />,
    )
  if (state === 'unavailable')
    return renderReview(
      <ImChannelsSettingsPage state="unavailable" retry={() => calls.push('retry-status')} />,
    )
  return renderReview(<ImChannelsSettingsPage state="loading" />)
}
Object.assign(window, { imSettingsFixture: { show, calls, reads: () => readCount } })
