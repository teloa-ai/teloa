import { createServer } from 'node:http'
import { parseArgs } from 'node:util'
import { once } from 'node:events'
import { fileURLToPath } from 'node:url'
import { createPlatform } from './index.ts'
import { workbenchPlugin } from './domains/workbench/index.ts'

const { values, positionals } = parseArgs({
  allowPositionals: true,
  options: {
    host: { type: 'string', default: process.env.TELOA_HOST ?? '127.0.0.1' },
    port: { type: 'string', default: process.env.TELOA_PORT ?? '3000' },
    'web-dir': {
      type: 'string',
      default:
        process.env.TELOA_WORKBENCH_DIR ??
        fileURLToPath(new URL('../../workbench/dist/', import.meta.url)),
    },
  },
})
const connectionString = process.env.TELOA_DATABASE_URL
if (!connectionString) throw new Error('Set TELOA_DATABASE_URL to the platform business database')
const ctx = await createPlatform({
  connectionString,
  secureCookies: process.env.TELOA_PUBLIC_ORIGIN?.startsWith('https:') ?? false,
})
const command = positionals[0] ?? 'serve'
try {
  if (command === 'setup-code') console.log(await ctx.identity.createSetupCode())
  else if (command === 'reset-password') {
    if (process.stdin.isTTY) throw new Error('Pass the new password on standard input')
    const chunks: Buffer[] = []
    for await (const chunk of process.stdin) chunks.push(chunk)
    await ctx.identity.resetPassword(
      Buffer.concat(chunks)
        .toString('utf8')
        .replace(/\r?\n$/, ''),
    )
  } else if (command === 'serve') {
    ctx.plugin(workbenchPlugin, { directory: values['web-dir']! })
    await ctx.lifecycle.flush()
    const server = createServer((request, response) => void ctx.http.handle(request, response))
    server.listen(Number(values.port), values.host)
    await once(server, 'listening')
    const address = server.address()
    if (address && typeof address !== 'string')
      console.log('Teloa platform listening on ' + address.address + ':' + address.port)
    const stop = () => {
      server.close()
      server.closeAllConnections()
    }
    process.once('SIGINT', stop)
    process.once('SIGTERM', stop)
    await once(server, 'close')
  } else throw new Error('Unknown command: ' + command)
} finally {
  await ctx.stop()
}
