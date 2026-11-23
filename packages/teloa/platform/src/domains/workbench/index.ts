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

export const workbenchPlugin = {
  inject: ['http'],
  apply(ctx: Context, options: { directory: string }) {
    async function serve(response: RequestContext['response'], file: string) {
      let content: Buffer
      try {
        content = await readFile(join(options.directory, file))
      } catch (error) {
        if ((error as NodeJS.ErrnoException).code === 'ENOENT')
          throw new HttpError(404, 'asset_not_found')
        throw error
      }
      response.writeHead(200, {
        'content-type': types[file.split('.').at(-1)!] ?? 'application/octet-stream',
        'cache-control': file === 'index.html' ? 'no-cache' : 'public, max-age=31536000, immutable',
      })
      response.end(content)
    }
    ctx.http.route(ctx, 'GET', '/', ({ response }) => serve(response, 'index.html'))
    ctx.http.route(ctx, 'GET', '/licenses/deepseek-harness.txt', ({ response }) =>
      serve(response, 'licenses/deepseek-harness.txt'),
    )
    ctx.http.route(ctx, 'GET', '/assets/:file', ({ params, response }) => {
      if (!/^[A-Za-z0-9_-]+(?:[.][A-Za-z0-9_-]+)*[.][A-Za-z0-9]+$/.test(params.file!))
        throw new HttpError(404, 'asset_not_found')
      return serve(response, 'assets/' + params.file)
    })
  },
}
