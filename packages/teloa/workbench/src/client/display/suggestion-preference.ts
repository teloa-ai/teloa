export const composerSuggestionPreferenceKey = 'teloa.composer-suggestion.enabled'

let currentTab = true
export function readSuggestionEnabled(): boolean {
  try {
    const raw = globalThis.localStorage.getItem(composerSuggestionPreferenceKey)
    return raw !== 'false'
  } catch {
    return currentTab
  }
}
const preferenceListeners = new Set<() => void>()
/** 同标签页由写入口通知，其他标签页通过浏览器 storage 事件同步。 */
export function subscribeSuggestionEnabled(listener: () => void): () => void {
  preferenceListeners.add(listener)
  const onStorage = (event: StorageEvent) => {
    if (event.key === composerSuggestionPreferenceKey || event.key === null) listener()
  }
  globalThis.addEventListener?.('storage', onStorage)
  return () => {
    preferenceListeners.delete(listener)
    globalThis.removeEventListener?.('storage', onStorage)
  }
}
export function writeSuggestionEnabled(enabled: boolean): void {
  currentTab = enabled
  try {
    globalThis.localStorage.setItem(composerSuggestionPreferenceKey, enabled ? 'true' : 'false')
  } catch {
    /* Storage may be unavailable in a private browser. */
  }
  for (const listener of [...preferenceListeners]) listener()
}
