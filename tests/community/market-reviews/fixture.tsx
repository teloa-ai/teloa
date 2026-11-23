import { createRoot } from 'react-dom/client'
import { I18nProvider } from '../../../packages/teloa/workbench/src/client/i18n/provider.tsx'
import { translateMessage } from '../../../packages/teloa/workbench/src/client/i18n/messages.ts'
import type { TeloaI18n } from '../../../packages/teloa/workbench/src/client/i18n/index.ts'
import { prototypeThemes } from '../../../packages/teloa/workbench/src/brand/prototype-theme.ts'
import theme from '../../../packages/teloa/workbench/src/client/theme-tokens.module.css'
import { PublicationReviews } from '../../../packages/teloa/workbench/src/client/market-reviews/PublicationReviews.tsx'
import type {
  MarketReviewsApi,
  MarketAccountStatus,
  MarketOwnReview,
  MarketReviewAccess,
} from '../../../packages/teloa/workbench/src/client/market-reviews/port.ts'

const locale = document.documentElement.lang === 'en' ? 'en' : 'zh-CN'
const snapshot = { locale, revision: 1 } as const
const runtime: TeloaI18n = {
  t: (key, params) => translateMessage(locale, key, params),
  getSnapshot: () => snapshot,
  subscribe: () => () => {},
}
for (const [key, value] of Object.entries(prototypeThemes.light))
  document.body.style.setProperty(key, value)
document.body.classList.add(theme.tokens)
const root = createRoot(document.getElementById('root')!)
const entryId = 'synthetic.workbench'
const stamp = '2026-09-27T00:00:00.000Z'
let account: MarketAccountStatus = {
  linked: true,
  nickname: 'sample-reader',
  provider: 'email',
  moderation: 'pre',
}
const own = new Map<string, MarketOwnReview>()
function ownKey(entryId: string) {
  if (!account.linked) throw Error('No linked test account')
  return JSON.stringify([entryId, account.provider, account.nickname])
}
const calls: string[] = []
const published: { rating: number; body: string }[] = []
const api: MarketReviewsApi = {
  async list(id) {
    calls.push('list:' + id)
    return {
      entryId: id,
      count: 2,
      avg: 4.5,
      distribution: { 1: 0, 2: 0, 3: 0, 4: 1, 5: 1 },
      claimedBy: null,
      nextCursor: null,
      items: [
        {
          id: '00000000-0000-4000-8000-000000000001',
          nickname: 'example-reader',
          rating: 4,
          body: '<b>正文</b> · https://example.invalid',
          entryVersion: '1.0.0',
          createdAt: stamp,
          updatedAt: stamp,
          reply: null,
        },
      ],
    }
  },
  async account() {
    calls.push('account')
    return { ...account }
  },
  async mine(id) {
    calls.push('mine:' + id)
    return own.get(ownKey(id)) ?? null
  },
  async linkStart() {
    calls.push('linkStart')
    return {
      userCode: 'BCDF-GHJK',
      verificationUri: 'https://market.teloa.ai/account/connect/?code=BCDF-GHJK',
      expiresAt: stamp,
      interval: 60,
    }
  },
  async linkPoll(options) {
    calls.push(options?.cancel ? 'cancelLink' : 'poll')
    return { status: options?.cancel ? 'idle' : 'pending' }
  },
  async unlink() {
    calls.push('unlink')
    account = { linked: false }
    return account
  },
  async publish(id, draft) {
    calls.push('publish:' + id)
    published.push({ ...draft })
    const review: MarketOwnReview = {
      ...draft,
      id: '00000000-0000-4000-8000-000000000009',
      entryVersion: '1.0.0',
      status: 'pending',
      createdAt: stamp,
      updatedAt: stamp,
    }
    own.set(ownKey(id), review)
    return review
  },
  async remove(id) {
    calls.push('remove:' + id)
    own.delete(ownKey(id))
  },
}
function show(mode: 'absent' | 'failed' | 'disabled' | 'enabled') {
  const access: MarketReviewAccess | undefined =
    mode === 'absent'
      ? undefined
      : {
          api,
          summary:
            mode === 'failed'
              ? null
              : {
                  enabled: mode === 'enabled',
                  asOf: stamp,
                  entries: [{ id: entryId, count: 2, avg: 4.5 }],
                },
        }
  root.render(
    <I18nProvider runtime={runtime}>
      <section aria-label="Sample listing" data-review-mode={mode}>
        <PublicationReviews entryId={entryId} access={access} />
      </section>
    </I18nProvider>,
  )
}
Object.assign(window, {
  reviewFixture: {
    calls,
    published,
    show,
    setAccount(value: MarketAccountStatus) {
      account = value
    },
  },
})
show('absent')
