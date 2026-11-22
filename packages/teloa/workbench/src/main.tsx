import { createRoot } from 'react-dom/client'
import { mountGuestWorkbench } from './client/guest.tsx'
import { readSession } from './client/session-client.ts'
import { AccountDialog } from './client/AccountDialog.tsx'
import type { DeploymentSession } from '@teloa/protocol'

const language = navigator.language || 'en'
document.documentElement.lang = language
const accountRoot = createRoot(document.getElementById('account')!)
function update(state: DeploymentSession) {
  shell.update({ account: state.status === 'signed-in' ? { displayName: null } : null })
}
async function openAccount() {
  const state = await readSession()
  return new Promise<void>((resolve) => {
    accountRoot.render(
      <AccountDialog
        language={language}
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
  onPromptChange: () => {},
  onStart: openAccount,
  onAccount: openAccount,
})
void readSession()
  .then(update)
  .catch(() => {})
