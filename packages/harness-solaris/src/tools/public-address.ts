import { lookup as dnsLookup } from 'node:dns/promises'
import { request as httpRequest } from 'node:http'
import { request as httpsRequest } from 'node:https'
import { BlockList, isIP, type LookupFunction } from 'node:net'
import { Readable } from 'node:stream'
import { ReadableStream as WebReadableStream } from 'node:stream/web'
import type { ProxyConfig } from 'solaris-agent'
import { EnvHttpProxyAgent, ProxyAgent, request as undiciRequest, type Dispatcher } from 'undici'
import { WorkError } from '@teloa/contract'

const nonPublic = new BlockList()
for (const [net, bits] of [
  ['0.0.0.0', 8],
  ['10.0.0.0', 8],
  ['100.64.0.0', 10],
  ['127.0.0.0', 8],
  ['169.254.0.0', 16],
  ['172.16.0.0', 12],
  ['192.0.0.0', 24],
  ['192.0.2.0', 24],
  ['192.88.99.0', 24],
  ['192.168.0.0', 16],
  ['198.18.0.0', 15],
  ['198.51.100.0', 24],
  ['203.0.113.0', 24],
  ['224.0.0.0', 4],
  ['240.0.0.0', 4],
] as const) {
  nonPublic.addSubnet(net, bits, 'ipv4')
}
nonPublic.addAddress('255.255.255.255', 'ipv4')

for (const [net, bits] of [
  ['::', 96],
  ['::ffff:0:0:0', 96],
  ['64:ff9b::', 96],
  ['64:ff9b:1::', 48],
  ['100::', 64],
  ['2001::', 32],
  ['2001:db8::', 32],
  ['2002::', 16],
  ['3fff::', 20],
  ['fc00::', 7],
  ['fe80::', 10],
  ['fec0::', 10],
  ['ff00::', 8],
] as const) {
  nonPublic.addSubnet(net, bits, 'ipv6')
}

export function isPublicAddress(ip: string): boolean {
  const kind = isIP(ip)
  if (kind === 0) return false
  return !nonPublic.check(ip, kind === 4 ? 'ipv4' : 'ipv6')
}

export type PublicAddress = Readonly<{ address: string; family: 4 | 6 }>
export type AddressResolver = (host: string) => Promise<readonly { address: string; family: number }[]>

export type OutboundProxyRoute =
  | { readonly proxied: false }
  | { readonly proxied: true; readonly dispatcher: Dispatcher }

function hostMatchesNoProxy(host: string, noProxyList: readonly string[]): boolean {
  const normalized = host.toLowerCase()
  for (const rawEntry of noProxyList) {
    const entry = rawEntry.trim().toLowerCase()
    if (!entry) continue
    if (entry === '*') return true
    const bare = entry.startsWith('.') ? entry.slice(1) : entry
    if (normalized === bare || normalized.endsWith(`.${bare}`)) return true
  }
  return false
}

export function resolveProxyRoute(
  url: URL,
  proxyConfig?: ProxyConfig,
  env: NodeJS.ProcessEnv = process.env,
): OutboundProxyRoute {
  if (proxyConfig === 'none') {
    return { proxied: false }
  }
  if (typeof proxyConfig === 'string' && proxyConfig !== 'env') {
    return { proxied: true, dispatcher: new ProxyAgent(proxyConfig) }
  }
  if (proxyConfig && typeof proxyConfig === 'object') {
    if (proxyConfig.mode === 'none') {
      return { proxied: false }
    }
    if (proxyConfig.mode !== 'env') {
      const noProxy = proxyConfig.noProxy ?? []
      if (hostMatchesNoProxy(url.hostname, noProxy)) {
        return { proxied: false }
      }
      const proxyUrl =
        url.protocol === 'https:'
          ? (proxyConfig.https ?? proxyConfig.url ?? proxyConfig.http)
          : (proxyConfig.http ?? proxyConfig.url)
      if (!proxyUrl) return { proxied: false }
      return { proxied: true, dispatcher: new ProxyAgent(proxyUrl) }
    }
  }

  // Default / 'env': honor standard HTTP_PROXY / HTTPS_PROXY / NO_PROXY environment variables
  const envProxy =
    url.protocol === 'https:'
      ? (env.HTTPS_PROXY ?? env.https_proxy ?? env.ALL_PROXY ?? env.all_proxy)
      : (env.HTTP_PROXY ?? env.http_proxy ?? env.ALL_PROXY ?? env.all_proxy)
  if (!envProxy) return { proxied: false }
  const noProxyRaw = env.NO_PROXY ?? env.no_proxy ?? ''
  if (noProxyRaw && hostMatchesNoProxy(url.hostname, noProxyRaw.split(','))) {
    return { proxied: false }
  }
  return { proxied: true, dispatcher: new EnvHttpProxyAgent() }
}

/** Resolve host DNS once and verify every returned IP is globally routable public unicast (fail-closed). */
export async function resolvePublicAddresses(
  host: string,
  signal: AbortSignal,
  resolver: AddressResolver = h => dnsLookup(h, { all: true }),
): Promise<PublicAddress[]> {
  signal.throwIfAborted()
  if (isIP(host) !== 0) {
    if (!isPublicAddress(host)) {
      throw new WorkError('teloa/forbidden', '目标地址解析到不允许的网段，已拒绝连接。')
    }
    return [{ address: host, family: isIP(host) === 6 ? 6 : 4 }]
  }

  let onAbort = (): void => {}
  const aborted = new Promise<never>((_, reject) => {
    onAbort = () => reject(signal.reason)
    signal.addEventListener('abort', onAbort, { once: true })
  })
  const results = await Promise.race([resolver(host), aborted])
    .catch(error => {
      if (signal.aborted) throw error
      throw new WorkError('teloa/dependency-unavailable', '无法解析目标地址。')
    })
    .finally(() => signal.removeEventListener('abort', onAbort))

  signal.throwIfAborted()
  if (!results.length) {
    throw new WorkError('teloa/dependency-unavailable', '无法解析目标地址。')
  }
  if (results.some(r => !isPublicAddress(r.address))) {
    throw new WorkError('teloa/forbidden', '目标地址解析到不允许的网段，已拒绝连接。')
  }
  return results.map(r => ({
    address: r.address,
    family: (isIP(r.address) === 6 ? 6 : 4) as 4 | 6,
  }))
}

export async function resolveOutboundAddresses(
  host: string,
  signal: AbortSignal,
  resolver?: AddressResolver,
  route: OutboundProxyRoute = resolveProxyRoute(new URL(`https://${host}/`)),
): Promise<PublicAddress[]> {
  try {
    return await resolvePublicAddresses(host, signal, resolver)
  } catch (error) {
    if (route.proxied && error instanceof WorkError && error.code === 'teloa/dependency-unavailable') {
      return []
    }
    throw error
  }
}

export type PinnedInit = Readonly<{
  method: string
  headers: Readonly<Record<string, string>>
  body?: string
  signal: AbortSignal
}>

/** Issue an HTTP/HTTPS request pinned to verified public addresses (never follows redirects). */
export function pinnedOutboundRequest(
  url: URL,
  init: PinnedInit,
  addresses: readonly PublicAddress[],
  route: OutboundProxyRoute = resolveProxyRoute(url),
): Promise<Response> {
  if (route.proxied) {
    return undiciRequest(url, {
      method: init.method,
      headers: init.headers,
      ...(init.body !== undefined ? { body: init.body } : {}),
      signal: init.signal,
      dispatcher: route.dispatcher,
    }).then(res => {
      const status = res.statusCode
      if (status < 200 || status > 599) {
        res.body.destroy()
        throw new WorkError('teloa/invalid-host-response', '上游返回了无法处理的状态码。')
      }
      const headers = new Headers()
      for (const [name, value] of Object.entries(res.headers)) {
        if (typeof value === 'string') headers.set(name, value)
        else if (Array.isArray(value)) {
          for (const item of value) headers.append(name, item)
        }
      }
      if (status === 204 || status === 304) {
        res.body.destroy()
        return new Response(null, { status, statusText: '', headers })
      }
      return new Response(
        WebReadableStream.from(res.body) as unknown as ReadableStream<Uint8Array>,
        { status, statusText: '', headers },
      )
    })
  }

  const first = addresses[0]
  if (!first) {
    return Promise.reject(new WorkError('teloa/dependency-unavailable', '无法解析目标地址。'))
  }
  const lookup = ((
    _host: string,
    options: { all?: boolean },
    callback: (error: Error | null, ...rest: unknown[]) => void,
  ) => {
    if (options.all) {
      callback(
        null,
        addresses.map(item => ({ address: item.address, family: item.family })),
      )
    } else {
      callback(null, first.address, first.family)
    }
  }) as unknown as LookupFunction

  const transport = url.protocol === 'https:' ? httpsRequest : httpRequest
  return new Promise<Response>((resolveResponse, rejectResponse) => {
    const req = transport(
      url,
      {
        method: init.method,
        headers: init.headers,
        lookup,
        signal: init.signal,
        agent: false,
      },
      res => {
        const status = res.statusCode ?? 0
        if (status < 200 || status > 599) {
          res.destroy()
          rejectResponse(new WorkError('teloa/invalid-host-response', '上游返回了无法处理的状态码。'))
          return
        }
        const headers = new Headers()
        for (const [name, value] of Object.entries(res.headers)) {
          if (typeof value === 'string') headers.set(name, value)
          else if (Array.isArray(value)) {
            for (const item of value) headers.append(name, item)
          }
        }
        resolveResponse(
          new Response(
            status === 204 || status === 304
              ? null
              : (Readable.toWeb(res) as unknown as ReadableStream<Uint8Array>),
            { status, statusText: res.statusMessage ?? '', headers },
          ),
        )
      },
    )
    req.on('error', rejectResponse)
    if (init.body !== undefined) req.end(init.body)
    else req.end()
  })
}

export const pinnedHttpsRequest = pinnedOutboundRequest
