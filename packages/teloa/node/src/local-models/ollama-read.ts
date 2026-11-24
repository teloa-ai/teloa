import { lookup } from 'node:dns/promises'
import { request as httpRequest } from 'node:http'
import { request as httpsRequest } from 'node:https'
import { BlockList, isIP, type LookupFunction } from 'node:net'
import { ollamaOrigin } from '@teloa/protocol'

// Keep the original Ollama connector's address restrictions, including IPv4-mapped IPv6.
const denied = new BlockList()
for (const address of ['0.0.0.0', '255.255.255.255', '100.100.100.200']) denied.addAddress(address)
denied.addSubnet('169.254.0.0', 16)
denied.addSubnet('224.0.0.0', 3)
denied.addAddress('::', 'ipv6')
denied.addAddress('fd00:ec2::254', 'ipv6')
denied.addSubnet('fe80::', 10, 'ipv6')
denied.addSubnet('ff00::', 8, 'ipv6')
const refused = (address: string) =>
  !isIP(address) || denied.check(address, isIP(address) === 4 ? 'ipv4' : 'ipv6')
export class InventoryFailure extends Error {
  constructor(
    readonly code: 'model_service_denied' | 'model_service_unavailable' | 'invalid_model_inventory',
  ) {
    super(code)
  }
}
const lookupService: LookupFunction = (name, options, callback) => {
  // The connection uses these exact answers, preserving the name for HTTP Host and TLS SNI.
  void lookup(name, { all: true }).then(
    (addresses) => {
      if (!addresses.length || addresses.some((row) => refused(row.address)))
        callback(new InventoryFailure('model_service_denied'), '', 0)
      else if (options.all) callback(null, addresses)
      else callback(null, addresses[0]!.address, addresses[0]!.family)
    },
    (error) => callback(error, '', 0),
  )
}
export function ollamaRead(
  origin: string,
  path: '/api/version' | '/api/tags' | '/api/ps',
  signal: AbortSignal,
): Promise<unknown> {
  const normalized = ollamaOrigin(origin)
  if (!normalized) throw new InventoryFailure('model_service_denied')
  const url = new URL(path, normalized),
    host = url.hostname.replace(/^\[|\]$/gu, '')
  if (isIP(host) && refused(host)) throw new InventoryFailure('model_service_denied')
  const request = url.protocol === 'https:' ? httpsRequest : httpRequest
  return new Promise((resolve, reject) => {
    const req = request(
      url,
      {
        signal,
        lookup: lookupService,
        agent: false,
        method: 'GET',
        headers: { accept: 'application/json' },
      },
      (res) => {
        const status = res.statusCode
        if (status !== 200) {
          res.destroy()
          if (path === '/api/ps' && status === 404) resolve(null)
          else
            reject(
              new InventoryFailure(
                status === 401 || status === 403
                  ? 'model_service_denied'
                  : 'invalid_model_inventory',
              ),
            )
          return
        }
        const chunks: Buffer[] = []
        let bytes = 0
        res.on('error', reject)
        res.on('data', (chunk: Buffer) => {
          bytes += chunk.length
          if (bytes > 1024 * 1024) {
            reject(new InventoryFailure('invalid_model_inventory'))
            res.destroy()
          } else chunks.push(chunk)
        })
        res.on('end', () => {
          try {
            resolve(JSON.parse(Buffer.concat(chunks).toString()))
          } catch {
            reject(new InventoryFailure('invalid_model_inventory'))
          }
        })
      },
    )
    req.on('error', reject)
    req.end()
  })
}
