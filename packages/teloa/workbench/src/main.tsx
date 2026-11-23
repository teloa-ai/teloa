import { createRoot } from 'react-dom/client'
import { mountGuestWorkbench } from './client/guest.tsx'
import { readSession } from './client/session-client.ts'
import { forgetDrafts } from './client/conversation/drafts.ts'
import { AccountDialog } from './client/AccountDialog.tsx'
import type { DeploymentSession } from '@teloa/protocol'

const language = navigator.language || 'en'
document.documentElement.lang = language
const accountRoot = createRoot(document.getElementById('account')!)
let current: DeploymentSession | undefined
function update(state: DeploymentSession) {
  const changed =
    current?.status === 'signed-in' &&
    (state.status !== 'signed-in' || state.sessionId !== current.sessionId)
  if (changed && current?.status === 'signed-in') {
    forgetDrafts(current.sessionId + ':' + current.workspace.id)
    const prefix = 'teloa:pending:' + current.sessionId + ':' + current.workspace.id + ':'
    try {
      for (const key of Object.keys(sessionStorage))
        if (key.startsWith(prefix)) sessionStorage.removeItem(key)
    } catch {
      /* Storage is optional. */
    }
  }
  current = state
  shell.update({
    account: state.status === 'signed-in' ? { displayName: null, principal: state } : null,
    ...(changed ? { prompt: '' } : {}),
  })
}
async function openAccount() {
  const state = await readSession()
  return new Promise<void>((resolve) => {
    accountRoot.render(
      <AccountDialog
        language={document.documentElement.lang || language}
        state={state}
        onChange={update}
        onClose={() => {
          accountRoot.render(null)
          resolve()
        }}
      />,
    )
  })
}
const shell = mountGuestWorkbench(document.getElementById('workbench')!, {
  product: 'Free',
  onLocaleChange: (locale) => {
    document.documentElement.lang = locale
  },
  onPromptChange: () => {},
  onStart: openAccount,
  onAccount: openAccount,
  onSessionRefresh: () => {
    void readSession()
      .then(update)
      .catch(() => {})
  },
})
void readSession()
  .then(update)
  .catch(() => {})
