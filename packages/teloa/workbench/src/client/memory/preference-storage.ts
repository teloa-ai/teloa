export const preferenceStorageKey = (scope: string) => 'teloa:private-preferences:' + scope

export function forgetPreferenceJournal(scope: string) {
  const key = preferenceStorageKey(scope)
  try {
    localStorage.removeItem(key)
    window.dispatchEvent(new Event(key))
  } catch {
    /* Browsers may disable persistent storage. */
  }
}
