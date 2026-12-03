/** Published DSH browser modules hand their factory to this loader as the script executes. */
export type ClientBundle = {
  id: string
  factory: (require: (name: string) => unknown) => { apply: (host: unknown) => void }
  meta?: () => { stylesheets?: Record<string, { text: (context: unknown) => string }> }
}
type Loader = { load: (bundle: ClientBundle) => void }
const loaded = new Map<string, Promise<ClientBundle>>()
const awaiting = new Map<string, (bundle: ClientBundle) => void>()
let previous: Loader | undefined
const bridge: Loader = {
  load(bundle) {
    const accept = awaiting.get(bundle.id)
    if (accept) accept(bundle)
    else previous?.load(bundle)
  },
}
export function loadClientBundle(id: string, asset: string): Promise<ClientBundle> {
  const cached = loaded.get(id)
  if (cached) return cached
  const promise = new Promise<ClientBundle>((resolve, reject) => {
    const host = window as Window & { __ModuleLoader__?: Loader }
    if (!awaiting.size) {
      previous = host.__ModuleLoader__
      host.__ModuleLoader__ = bridge
    }
    let captured: ClientBundle | undefined
    awaiting.set(id, (bundle) => {
      captured = bundle
    })
    const script = document.createElement('script')
    const finish = () => {
      awaiting.delete(id)
      if (!awaiting.size && host.__ModuleLoader__ === bridge) {
        if (previous) host.__ModuleLoader__ = previous
        else delete host.__ModuleLoader__
        previous = undefined
      }
      script.remove()
      if (captured) resolve(captured)
      else {
        loaded.delete(id)
        reject(Error('client_bundle_unavailable'))
      }
    }
    script.onload = finish
    script.onerror = finish
    script.src = asset
    document.head.append(script)
  })
  loaded.set(id, promise)
  return promise
}
