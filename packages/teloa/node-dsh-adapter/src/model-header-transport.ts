// Loaded before DSH snapshots its launch environment. Only the selected SDK request carries the marker.
const binding = process.env.TELOA_MODEL_HEADER_BINDING
delete process.env.TELOA_MODEL_HEADER_BINDING
if (binding) {
  const {
    marker,
    url,
    headers: credentials,
  } = JSON.parse(binding) as {
    marker: string
    url: string
    headers?: Record<string, string>
  }
  const endpoint = new URL(url)
  const path = endpoint.pathname.replace(/\/+$/, '') + '/'
  const send = globalThis.fetch
  globalThis.fetch = (input, init) => {
    const request = input instanceof Request ? input : undefined
    const headers = new Headers(init?.headers ?? request?.headers)
    if (headers.get('x-teloa-header-binding') !== marker) return send(input, init)
    const target = new URL(request?.url ?? String(input))
    if (target.origin !== endpoint.origin || !target.pathname.startsWith(path))
      throw Error('model_endpoint_mismatch')
    headers.delete('x-teloa-header-binding')
    if (credentials) {
      headers.delete('authorization')
      headers.delete('x-api-key')
      headers.delete('x-goog-api-key')
      for (const [name, value] of Object.entries(credentials)) headers.set(name, value)
    }
    return send(input, { ...init, headers, redirect: 'error' })
  }
}
export {}
