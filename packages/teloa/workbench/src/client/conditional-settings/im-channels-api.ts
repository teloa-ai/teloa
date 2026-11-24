export const imChannelKinds = ['feishu', 'lark', 'telegram', 'slack'] as const
export const imStubChannelKind = 'stub'
export type ImChannelKind = (typeof imChannelKinds)[number] | typeof imStubChannelKind
export const imChannelErrorCodes = [
  'app-id-unsupported',
  'another-host',
  'credentials-invalid',
  'credentials-missing',
  'reconnecting',
  'sdk-missing',
  'sdk-install-failed',
  'start-failed',
  'unknown',
] as const
export type ImChannelErrorCode = (typeof imChannelErrorCodes)[number]
export type ImChannelStatus = {
  connected: boolean
  lastEventAt?: string
  error?: ImChannelErrorCode
}
export type ImDefaultTarget = { kind: 'assistant' } | { kind: 'role'; roleId: string }
export type ImChannelSummary = {
  channelId: string
  kind: ImChannelKind
  label: string
  enabled: boolean
  credentialsSaved: boolean
  status: ImChannelStatus
  bindings: number
  groups: number
}
export type ImBindingSummary = {
  channelId: string
  imUserId: string
  displayName: string
  boundAt: string
  target: ImDefaultTarget
}
export type ImGroupBindingSummary = {
  channelId: string
  chatId: string
  groupId: string
  boundAt: string
}
export type ImPairingCode = { code: string; expiresAt: string }

export const imCredentialFields: Readonly<
  Record<ImChannelKind, readonly { key: string; required: boolean }[]>
> = {
  feishu: [
    { key: 'FEISHU_APP_ID', required: true },
    { key: 'FEISHU_APP_SECRET', required: true },
    { key: 'FEISHU_ENCRYPT_KEY', required: false },
  ],
  lark: [
    { key: 'LARK_APP_ID', required: true },
    { key: 'LARK_APP_SECRET', required: true },
    { key: 'LARK_ENCRYPT_KEY', required: false },
  ],
  telegram: [{ key: 'TELEGRAM_BOT_TOKEN', required: true }],
  slack: [
    { key: 'SLACK_BOT_TOKEN', required: true },
    { key: 'SLACK_APP_TOKEN', required: true },
  ],
  stub: [{ key: 'STUB_TOKEN', required: true }],
}

/** 供配置视图注入的操作；连接与凭据存储属于平台服务。 */
export type ImChannelsApi = {
  channels(): Promise<ImChannelSummary[]>
  bindings(): Promise<ImBindingSummary[]>
  groups(): Promise<ImGroupBindingSummary[]>
  needsReview(): boolean
  recover(): Promise<unknown>
  discard(): void
  save(input: { kind: ImChannelKind; credentials: Record<string, string> }): Promise<unknown>
  enable(channelId: string): Promise<unknown>
  disable(channelId: string): Promise<unknown>
  remove(channelId: string): Promise<unknown>
  createPairing(channelId: string): Promise<ImPairingCode>
  changeTarget(channelId: string, imUserId: string, target: ImDefaultTarget): Promise<unknown>
  removeBinding(channelId: string, imUserId: string): Promise<unknown>
  bindGroup(channelId: string, chatId: string, groupId: string): Promise<unknown>
  unbindGroup(channelId: string, chatId: string): Promise<unknown>
}
