export const optionalConnectionSections = {
  'teloa-voice-service': {
    title: 'optionalConnection.voice.title',
    status: 'optionalConnection.voice.status',
  },
  'teloa-im-channels': { title: 'imChannels.title', status: 'optionalConnection.im.status' },
  'teloa-hardware-devices': {
    title: 'optionalConnection.hardware.title',
    status: 'optionalConnection.hardware.status',
  },
} as const
export type OptionalConnectionSection = keyof typeof optionalConnectionSections
export function isOptionalConnectionSection(id: string): id is OptionalConnectionSection {
  return Object.hasOwn(optionalConnectionSections, id)
}
export const isSettingsRoute = (hash: string) => /^#settings(?:\?|$)/u.test(hash)
const originalSections = new Map([
  ['model-providers', 'models'],
  ['teloa-workspaces', 'locations'],
  ['teloa-credential-store', 'credentials'],
  ['teloa-employee-integrations', 'employee-integrations'],
])
const sections = new Set([
  ...Object.keys(optionalConnectionSections),
  'plugins',
  'general',
  'profile',
  'models',
  'agent-presets',
  'teloa-local-models',
  'locations',
  'teloa-native-panels',
  'briefings',
  'private-memory',
  'teloa-auto-dream',
  'credentials',
  'approval-delegations',
  'employee-integrations',
  'accounts',
  'application-oauth',
  'teloa-about',
  'teloa-market-categories',
])
export function settingsSection(hash: string) {
  const requested = new URLSearchParams(hash.split('?')[1]).get('section') ?? ''
  const section = originalSections.get(requested) ?? requested
  return sections.has(section) ? section : 'general'
}
