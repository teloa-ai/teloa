import { sessionRoutes, type DeploymentSession } from '@teloa/protocol'

export async function readSession(): Promise<DeploymentSession> {
  const response = await fetch(sessionRoutes.current, { cache: 'no-store' })
  if (!response.ok) throw new Error('session_unavailable')
  return response.json()
}

export async function authenticate(
  password: string,
  setupCode?: string,
): Promise<DeploymentSession> {
  const response = await fetch(
    setupCode === undefined ? sessionRoutes.login : sessionRoutes.initialize,
    {
      method: 'POST',
      headers: { 'content-type': 'application/json' },
      body: JSON.stringify({ password, setupCode }),
    },
  )
  const result = await response.json()
  if (!response.ok) throw new Error(result.error)
  return result
}

export async function signOut() {
  const response = await fetch(sessionRoutes.logout, { method: 'POST' })
  if (!response.ok) throw new Error('session_unavailable')
}
