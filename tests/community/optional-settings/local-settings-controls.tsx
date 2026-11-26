import { DeveloperToolsSettings } from '../../../packages/teloa/workbench/src/client/conditional-settings/DeveloperToolsSettings.tsx'
import { SettingsDocumentAction } from '../../../packages/teloa/workbench/src/client/conditional-settings/SettingsDocumentAction.tsx'
import { renderReview } from '../team-editions/review-renderer.tsx'

let identity = 'first'
let enabled = false
let loopback = true
let available = true
const calls: string[] = []
const pending: ((success: boolean) => void)[] = []
function operation(label: string, onSuccess?: () => void) {
  calls.push(label)
  return new Promise<void>((resolve, reject) => {
    pending.push((success) => {
      if (success) {
        onSuccess?.()
        resolve()
      } else reject(new Error('private-fixture-diagnostic'))
    })
  })
}
function render() {
  const id = identity
  renderReview(
    <main id="sample">
      <DeveloperToolsSettings
        {...(available && {
          preference: {
            id,
            enabled,
            setEnabled: (next) =>
              operation(id + ':set:' + next, () => {
                if (id === identity) enabled = next
                render()
              }),
          },
        })}
      />
      <SettingsDocumentAction
        loopback={loopback}
        {...(available && { document: { id, open: () => operation(id + ':document') } })}
      />
    </main>,
  )
}
render()
Object.assign(globalThis, {
  localSettingsReview: {
    calls,
    settle: (success: boolean) => pending.shift()?.(success),
    bind(id: string, local: boolean, exposed: boolean) {
      if (id !== identity) enabled = false
      identity = id
      loopback = local
      available = exposed
      render()
    },
  },
})
