import { translateMessage, type MessageKey } from '../i18n/messages.ts'

/** Public-market operations consumed by the retained panel. The community release supplies no provider. */
export interface MarketReviewsApi {
  list(entryId: string): Promise<MarketReviewPage>
  account(): Promise<MarketAccountStatus>
  mine(entryId: string): Promise<MarketOwnReview | null>
  linkStart(): Promise<MarketLinkStart>
  linkPoll(options?: { cancel: true }): Promise<MarketLinkPoll>
  unlink(): Promise<MarketAccountStatus>
  publish(entryId: string, draft: { rating: number; body: string }): Promise<MarketOwnReview>
  remove(entryId: string): Promise<void>
}

export type MarketReviewAccess = { api: MarketReviewsApi; summary: MarketRatings | null }

const errorLabels: Record<string, MessageKey> = {
  'teloa/forbidden': 'error.forbidden',
  'teloa/invalid-input': 'error.invalidInput',
  'teloa/not-found': 'error.notFound',
  'teloa/conflict': 'error.conflict',
  'teloa/dependency-unavailable': 'error.sourceUnavailable',
  'teloa/storage-unavailable': 'error.storageUnavailable',
}
export function reviewErrorLabel(locale: string, reason: unknown) {
  const code = reason && typeof reason === 'object' && 'code' in reason ? reason.code : null
  return translateMessage(
    locale,
    typeof code === 'string' && Object.hasOwn(errorLabels, code)
      ? errorLabels[code]!
      : 'error.unknown',
  )
}

export function verifiedLink(link: MarketLinkStart) {
  const suffix = '?code=' + link.userCode
  if (
    !/^[BCDFGHJKLMNPQRSTVWXZ]{4}-[BCDFGHJKLMNPQRSTVWXZ]{4}$/.test(link.userCode) ||
    ![
      'https://market.teloa.ai/account/' + suffix,
      'https://market.teloa.ai/account/connect/' + suffix,
    ].includes(link.verificationUri) ||
    !Number.isInteger(link.interval) ||
    link.interval < 1 ||
    link.interval > 60
  )
    throw new Error('Invalid market account link')
  return link
}

export type MarketReviewStatus = 'visible' | 'pending' | 'hidden'
export type MarketRating = { id: string; count: number; avg: number }
export type MarketRatings = { enabled: boolean; asOf: string | null; entries: MarketRating[] }
/** 条目已公开评价的星级分布（与 count、avg 同口径，含只评分不写正文的评价）。 */
export type MarketRatingDistribution = { 1: number; 2: number; 3: number; 4: number; 5: number }
export type MarketReviewReply = {
  by: 'author' | 'teloa'
  name: string
  body: string
  createdAt: string
}
/** nickname 为公开署名：GitHub 账号是 GitHub 用户名，邮箱账号是昵称。 */
export type MarketReview = {
  id: string
  nickname: string
  rating: number
  body: string
  entryVersion: string
  createdAt: string
  updatedAt: string
  reply: MarketReviewReply | null
}
/** items 只含有正文的评价；count、avg、distribution 计入全部已公开评价。distribution 由新版服务端提供，旧回包没有该键。 */
export type MarketReviewPage = {
  entryId: string
  count: number
  avg: number | null
  distribution?: MarketRatingDistribution
  claimedBy: string | null
  items: MarketReview[]
  nextCursor: string | null
}
export type MarketOwnReview = {
  id: string
  rating: number
  body: string
  entryVersion: string
  status: MarketReviewStatus
  createdAt: string
  updatedAt: string
}
/** 市场审核方式：pre 先审后发（评价经审核才公开），post 先发后审。 */
export type MarketModeration = 'pre' | 'post'
/** moderation 由宿主从 /v1/me 读出；缺省时界面按先审后发写文案。 */
export type MarketAccountStatus =
  | { linked: false }
  | { linked: true; nickname: string; provider: 'email' | 'github'; moderation?: MarketModeration }
export type MarketLinkStart = {
  userCode: string
  verificationUri: string
  expiresAt: string
  interval: number
}
export type MarketLinkPoll =
  | { status: 'idle' | 'pending' | 'denied' | 'expired' }
  | { status: 'linked'; nickname: string; provider: 'email' | 'github' }

/** 界面署名：GitHub 账号写 @用户名，邮箱账号写昵称；只有名字（评价列表、作者回复）时按 GitHub 用户名形态判断。 */
export function marketSignature(name: string, kind?: 'email' | 'github'): string {
  return (kind === undefined ? /^[A-Za-z0-9-]{1,39}$/.test(name) : kind === 'github')
    ? '@' + name
    : name
}
