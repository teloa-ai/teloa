export const placeRecoveryChanged = 'teloa:place-recovery-changed'

export function placeRecoveryKey(scope: string, conversation: string) {
  return 'teloa:place-change:' + scope + ':' + conversation
}

export function hasPlaceRecovery(scope: string, conversation: string) {
  try {
    return sessionStorage.getItem(placeRecoveryKey(scope, conversation)) !== null
  } catch {
    return true
  }
}
