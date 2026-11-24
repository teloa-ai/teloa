/** The independent workbench mounts its current settings page and hides it when the tab is in the background. */
export function subscribeSettingsPanelVisible(listener: (visible: boolean) => void) {
  const refresh = () => listener(document.visibilityState !== 'hidden')
  if (document.visibilityState === 'hidden') listener(false)
  document.addEventListener('visibilitychange', refresh)
  return () => document.removeEventListener('visibilitychange', refresh)
}
