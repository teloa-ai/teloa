import {
  DesktopOpenAction,
  type OpenTargetButtonProps,
  type OpenTargetOperation,
} from '../../../packages/teloa/workbench/src/client/files/open-in-app/OpenTargetButton.tsx'
import { en, zh } from '../../../packages/teloa/workbench/src/client/files/open-in-app/locales.ts'
import { renderReview } from '../team-editions/review-renderer.tsx'

type Sample = Pick<
  OpenTargetButtonProps,
  'kind' | 'applications' | 'defaultId' | 'failed' | 'busy' | 'loading' | 'prominent'
> & { binding: string; locale?: 'zh' | 'en' }
const calls: { binding: string; operation: OpenTargetOperation }[] = []
const refreshes: string[] = []
const pending: ((ok: boolean) => void)[] = []
function display(target: Sample | null) {
  const words = target?.locale === 'en' ? en : zh
  renderReview(
    <main id="sample">
      <DesktopOpenAction
        {...(target && {
          target: {
            ...target,
            t: (key, values) => words[key].replace('{app}', values?.app ?? ''),
            execute: (operation) => {
              calls.push({ binding: target.binding, operation })
              return new Promise<null>((resolve, reject) =>
                pending.push((ok) =>
                  ok ? resolve(null) : reject(new Error('synthetic private diagnostic')),
                ),
              )
            },
            refresh: () => refreshes.push(target.binding),
          },
        })}
      />
    </main>,
  )
}
Object.assign(globalThis, {
  desktopOpenReview: { display, calls, refreshes, settle: (ok: boolean) => pending.shift()?.(ok) },
})
display(null)
