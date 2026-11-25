import { X509Certificate } from 'node:crypto'
import { lookup } from 'node:dns/promises'
import { request as httpRequest } from 'node:http'
import { request as httpsRequest } from 'node:https'
import { BlockList, isIP, type LookupFunction } from 'node:net'
import { getCACertificates } from 'node:tls'
import * as oauth from 'oauth4webapi'
import { oauthEndpoint, type ApplicationOAuthConfig } from '@teloa/protocol'
import { HttpError } from '../http/index.ts'

const unavailable = () => new HttpError(502, 'oauth_provider_unavailable')
const excluded = new BlockList()
// Preserve the original public-connection exclusions. Resolve and connect using the same DNS result.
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
] as const)
  excluded.addSubnet(net, bits, 'ipv4')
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
] as const)
  excluded.addSubnet(net, bits, 'ipv6')
function publicAddress(ip: string) {
  const family = isIP(ip)
  return !!family && !excluded.check(ip, family === 4 ? 'ipv4' : 'ipv6')
}
const publicLookup: LookupFunction = (name, options, cb) => {
  void lookup(name, { all: true }).then(
    (items) => {
      if (!items.length || !items.every((i) => publicAddress(i.address))) cb(unavailable(), '', 0)
      else if (options.all) cb(null, items)
      else cb(null, items[0]!.address, items[0]!.family)
    },
    () => cb(unavailable(), '', 0),
  )
}
function certificates(bundle?: string) {
  if (!bundle) return undefined
  try {
    const parsed = Array.from(
      bundle.matchAll(/-----BEGIN CERTIFICATE-----[\s\S]+?-----END CERTIFICATE-----/gu),
      ([pem]) => new X509Certificate(pem).toString(),
    )
    if (!parsed.length) throw Error()
    return [...getCACertificates('default'), ...parsed]
  } catch {
    throw new HttpError(422, 'invalid_oauth_trust')
  }
}

/** Only discovery, token forms and account JSON use this connection. Never forward a redirect or disable certificate verification. */
export function transport(config: Pick<ApplicationOAuthConfig, 'network' | 'caBundle'>) {
  const ca = certificates(config.caBundle)
  return {
    [oauth.allowInsecureRequests]: true,
    signal: AbortSignal.timeout(10000),
    [oauth.customFetch]: async (raw: string, init: oauth.CustomFetchOptions<string, unknown>) => {
      if (
        !oauthEndpoint.safeParse(raw).success ||
        (init.body != null && !(init.body instanceof URLSearchParams))
      )
        throw unavailable()
      const url = new URL(raw),
        host = url.hostname.replace(/^\[|\]$/gu, ''),
        limited = config.network !== 'private'
      if (limited && isIP(host) && !publicAddress(host)) throw unavailable()
      const send = url.protocol === 'https:' ? httpsRequest : httpRequest
      const body = init.body?.toString()
      return new Promise<Response>((resolve, reject) => {
        const request = send(
          url,
          {
            agent: false,
            method: init.method,
            headers: { ...init.headers, 'accept-encoding': 'identity' },
            ...(init.signal ? { signal: init.signal } : {}),
            ...(limited ? { lookup: publicLookup } : {}),
            ...(ca ? { ca } : {}),
          },
          (response) => {
            const chunks: Buffer[] = []
            let size = 0
            response.once('error', reject)
            response.on('data', (chunk: Buffer) => {
              size += chunk.length
              if (size > 256 * 1024) {
                response.destroy(unavailable())
                return
              }
              chunks.push(chunk)
            })
            response.once('end', () => {
              const status = response.statusCode ?? 0,
                encoding = response.headers['content-encoding']
              if (status < 200 || status > 599 || (encoding && encoding !== 'identity')) {
                reject(unavailable())
                return
              }
              const headers = new Headers({
                'content-type': response.headers['content-type'] ?? 'application/octet-stream',
              })
              if (response.headers['www-authenticate'])
                headers.set('www-authenticate', response.headers['www-authenticate'])
              const content = [204, 205, 304].includes(status)
                ? null
                : Buffer.concat(chunks).toString('utf8')
              resolve(new Response(content, { status, headers }))
            })
          },
        )
        request.once('error', reject)
        request.end(body)
      })
    },
  }
}
