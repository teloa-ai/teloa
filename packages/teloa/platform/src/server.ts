import { createServer } from 'node:http'
import { parseArgs } from 'node:util'
import { once } from 'node:events'
import { fileURLToPath } from 'node:url'
import { createPlatform } from './index.ts'
import { workbenchPlugin } from './domains/workbench/index.ts'
import { platformIdentity, publishDefaultPairing } from './domains/nodes/index.ts'
import { readFile } from 'node:fs/promises'
import { homedir } from 'node:os'
import { dirname, join } from 'node:path'

const { values, positionals } = parseArgs({
  allowPositionals: true,
  options: {
    host: { type: 'string', default: process.env.TELOA_HOST ?? '127.0.0.1' },
    team: { type: 'string' },
    port: { type: 'string', default: process.env.TELOA_PORT ?? '3000' },
    'web-dir': {
      type: 'string',
      default:
        process.env.TELOA_WORKBENCH_DIR ??
        fileURLToPath(new URL('../../workbench/dist/', import.meta.url)),
    },
  },
})
const connectionString =
  process.env.TELOA_DATABASE_URL ??
  (process.env.TELOA_DATABASE_URL_FILE
    ? (await readFile(process.env.TELOA_DATABASE_URL_FILE, 'utf8')).trim()
    : undefined)
if (!connectionString) throw new Error('Set TELOA_DATABASE_URL to the platform business database')
const command = positionals[0] ?? 'serve'
const identityFile =
  process.env.TELOA_PLATFORM_IDENTITY_FILE ??
  join(homedir(), '.teloa', 'platform', 'node-signing.key')
const ctx = await createPlatform({
  connectionString,
  credentialMasterFile:
    process.env.TELOA_MASTER_KEY_FILE ?? join(dirname(identityFile), 'credential-master.key'),
  catalog: {
    ...(process.env.TELOA_TEAM_CATALOG_DIR
      ? { directory: process.env.TELOA_TEAM_CATALOG_DIR }
      : {}),
    ...(process.env.TELOA_TEAM_CATALOG_INDEX
      ? { indexUrl: process.env.TELOA_TEAM_CATALOG_INDEX }
      : {}),
  },
  contentDirectory: process.env.TELOA_CONTENT_DIR ?? join(dirname(identityFile), 'content'),
  secureCookies: process.env.TELOA_PUBLIC_ORIGIN?.startsWith('https:') ?? false,
  ...(process.env.TELOA_PUBLIC_ORIGIN ? { publicOrigin: process.env.TELOA_PUBLIC_ORIGIN } : {}),
  ...(['serve', 'pair-team-environment', 'team-environment-info'].includes(command)
    ? {
        nodeSigningKey: await platformIdentity(identityFile),
      }
    : {}),
})
try {
  if (command === 'setup-code') console.log(await ctx.identity.createSetupCode())
  else if (command === 'team-environment-info') {
    if (!values.team) throw new Error('Pass a team UUID with --team')
    console.log(JSON.stringify(await ctx.nodes.registry.deploymentEnvironment(values.team)))
  } else if (command === 'pair-team-environment') {
    if (!values.team || process.stdin.isTTY)
      throw new Error('Pass the team ID with --team and its public identity on stdin')
    const chunks: Buffer[] = []
    let size = 0
    for await (const chunk of process.stdin) {
      size += chunk.length
      if (size > 4096) throw new Error('Invalid public identity')
      chunks.push(chunk)
    }
    const { nodeKey } = JSON.parse(Buffer.concat(chunks).toString('utf8'))
    console.log(JSON.stringify(await ctx.nodes.registry.provisionTeam(values.team, nodeKey)))
  } else if (command === 'reset-password') {
    if (process.stdin.isTTY) throw new Error('Pass the new password on standard input')
    const chunks: Buffer[] = []
    for await (const chunk of process.stdin) chunks.push(chunk)
    await ctx.identity.resetPassword(
      Buffer.concat(chunks)
        .toString('utf8')
        .replace(/\r?\n$/, ''),
    )
  } else if (command === 'serve') {
    const keyFile = process.env.TELOA_DEFAULT_NODE_PUBLIC_FILE,
      pairingFile = process.env.TELOA_DEFAULT_NODE_PAIRING_FILE
    if (Boolean(keyFile) !== Boolean(pairingFile))
      throw new Error('Configure both default Node enrollment paths')
    const shutdown = new AbortController()
    const enrollment =
      keyFile && pairingFile
        ? publishDefaultPairing(ctx.nodes.registry, keyFile, pairingFile, shutdown.signal)
        : Promise.resolve()
    void enrollment.catch(() =>
      console.error(
        'Default Node enrollment failed. Check the provisioned identity and pairing volume.',
      ),
    )
    ctx.plugin(workbenchPlugin, { directory: values['web-dir']! })
    await ctx.lifecycle.flush()
    const server = createServer((request, response) => void ctx.http.handle(request, response))
    ctx.http.attachUpgrades(server)
    server.listen(Number(values.port), values.host)
    await once(server, 'listening')
    const address = server.address()
    if (address && typeof address !== 'string')
      console.log('Teloa platform listening on ' + address.address + ':' + address.port)
    const stop = () => {
      shutdown.abort()
      ctx.nodes.closeConnections()
      server.close()
      server.closeAllConnections()
    }
    process.once('SIGINT', stop)
    process.once('SIGTERM', stop)
    await once(server, 'close')
    shutdown.abort()
    await enrollment.catch(() => {})
  } else throw new Error('Unknown command: ' + command)
} finally {
  await ctx.stop()
}
