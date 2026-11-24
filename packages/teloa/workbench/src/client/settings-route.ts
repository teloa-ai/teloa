export const isSettingsRoute = (hash: string) => /^#settings(?:\?|$)/u.test(hash)
const sections = new Set([
  'plugins',
  'extensions',
  'general',
  'profile',
  'models',
  'locations',
  'briefings',
  'private-memory',
  'credentials',
  'approval-delegations',
  'employee-integrations',
  'accounts',
  'teloa-about',
  'teloa-market-categories',
])
export function settingsSection(hash: string) {
  const section = new URLSearchParams(hash.split('?')[1]).get('section')
  return section && sections.has(section) ? section : 'general'
}
