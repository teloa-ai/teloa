import { readFile } from 'node:fs/promises'
import { join } from 'node:path'
import type { Context } from 'cordis'
import { HttpError, type RequestContext } from '../http/index.ts'

const types: Record<string, string> = {
  html: 'text/html; charset=utf-8',
  js: 'text/javascript',
  css: 'text/css',
  svg: 'image/svg+xml',
  png: 'image/png',
  jpg: 'image/jpeg',
  woff2: 'font/woff2',
  txt: 'text/plain; charset=utf-8',
}

function acceptedEncodings(header = '') {
  const weights = new Map<string, number>()
  for (const member of header.split(',')) {
    const match =
      /^\s*(gzip|x-gzip|identity|\*)\s*(?:;\s*q\s*=\s*(0(?:\.\d{0,3})?|1(?:\.0{0,3})?))?\s*$/i.exec(
        member,
      )
    if (!match) continue
    const name = match[1]!.toLowerCase()
    weights.set(name === 'x-gzip' ? 'gzip' : name, Number(match[2] ?? 1))
  }
  const gzip = weights.get('gzip') ?? weights.get('*') ?? 0
  const identity = weights.get('identity')
  return {
    preferGzip: gzip > 0 && gzip >= (identity ?? 0),
    allowIdentity: identity === undefined ? weights.get('*') !== 0 : identity > 0,
  }
}

async function readAsset(path: string) {
  try {
    return await readFile(path)
  } catch (error) {
    if ((error as NodeJS.ErrnoException).code === 'ENOENT') return undefined
    throw error
  }
}

export const workbenchPlugin = {
  inject: ['http'],
  apply(ctx: Context, options: { directory: string }) {
    async function serve(
      response: RequestContext['response'],
      file: string,
      acceptEncoding?: string,
    ) {
      let compressed
      let allowIdentity = true
      const asset = /^assets\/([^/]+\.(?:css|js))$/.exec(file)
      if (asset) {
        response.setHeader('vary', 'Accept-Encoding')
        const accepted = acceptedEncodings(acceptEncoding)
        allowIdentity = accepted.allowIdentity
        if (accepted.preferGzip)
          compressed = await readAsset(join(options.directory, 'assets/encoded', asset[1] + '.gz'))
      }
      const content = compressed ?? (await readAsset(join(options.directory, file)))
      if (!content) throw new HttpError(404, 'asset_not_found')
      if (!compressed && !allowIdentity) throw new HttpError(406, 'encoding_not_acceptable')
      response.writeHead(200, {
        ...(compressed ? { 'content-encoding': 'gzip' } : {}),
        'content-length': content.length,
        'content-type': types[file.split('.').at(-1)!] ?? 'application/octet-stream',
        'cache-control': file === 'index.html' ? 'no-cache' : 'public, max-age=31536000, immutable',
      })
      response.end(content)
    }
    ctx.http.route(ctx, 'GET', '/', ({ response }) => serve(response, 'index.html'))
    ctx.http.route(ctx, 'GET', '/licenses/dsh-context-0.65.0.txt', ({ response }) =>
      serve(response, 'licenses/dsh-context-0.65.0.txt'),
    )
    ctx.http.route(ctx, 'GET', '/licenses/deepseek-harness.txt', ({ response }) =>
      serve(response, 'licenses/deepseek-harness.txt'),
    )
    ctx.http.route(ctx, 'GET', '/assets/:file', ({ params, request, response }) => {
      if (!/^[A-Za-z0-9_-]+(?:[.][A-Za-z0-9_-]+)*[.][A-Za-z0-9]+$/.test(params.file!))
        throw new HttpError(404, 'asset_not_found')
      return serve(response, 'assets/' + params.file, request.headers['accept-encoding'])
    })
  },
}
