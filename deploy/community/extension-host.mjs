import { Console } from 'node:console'
import { readFile } from 'node:fs/promises'
import { openExtensionHost } from '@teloa/node-dsh-adapter/extension-host'

// Only a trusted supervisor supplies the read-only inputs and controls this private pipe.
// A diagnostic frame from an extension cannot authorize a platform operation.
globalThis.console = new Console({ stdout: process.stderr, stderr: process.stderr })
const requests = new Set(['status', 'install', 'enable', 'disable', 'close'])
const hostErrors = new Set([
  'extension_artifact_digest_mismatch',
  'extension_profile_scope_mismatch',
  'extension_artifact_identity_mismatch',
  'extension_artifact_not_installed',
  'extension_disable_failed',
  'extension_host_closed',
  'invalid_extension_command',
])
const errorCode = (error) =>
  hostErrors.has(error?.message) ? error.message : 'extension_host_unavailable'
const reply = (message) =>
  new Promise((resolve, reject) => {
    process.stdout.write(JSON.stringify(message) + '\n', (error) =>
      error ? reject(error) : resolve(),
    )
  })

async function* commands() {
  let pending = ''
  for await (const chunk of process.stdin) {
    pending += chunk.toString('utf8')
    let cut
    while ((cut = pending.indexOf('\n')) !== -1) {
      if (cut > 4096) throw new Error('invalid_extension_command')
      let command
      try {
        command = JSON.parse(pending.slice(0, cut))
      } catch (cause) {
        throw new Error('invalid_extension_command', { cause })
      }
      pending = pending.slice(cut + 1)
      if (
        !command ||
        Object.keys(command).length !== 2 ||
        typeof command.id !== 'string' ||
        !/^[a-zA-Z0-9._-]{1,80}$/.test(command.id) ||
        !requests.has(command.op)
      )
        throw new Error('invalid_extension_command')
      yield command
    }
    if (pending.length > 4096) throw new Error('invalid_extension_command')
  }
  if (pending.trim()) throw new Error('invalid_extension_command')
}

async function main() {
  const host = await openExtensionHost({
    selection: JSON.parse(await readFile('/run/teloa/extension/selection.json', 'utf8')),
    archive: '/run/teloa/extension/bundle.tgz',
    home: '/var/lib/teloa/extension',
    packageManager: '/opt/teloa/pnpm/bin/pnpm.mjs',
    hotReload: process.env.TELOA_EXTENSION_HOT_RELOAD === '1',
    allowStartup: process.env.TELOA_EXTENSION_RESTORE === '1',
  })
  process.once('SIGTERM', () => process.stdin.destroy())
  try {
    await reply({ ready: true, status: await host.inspect() })
    for await (const { id, op } of commands()) {
      if (op === 'close') {
        await host.close()
        await reply({ id, closed: true })
        return
      }
      try {
        const result =
          op === 'status'
            ? { status: await host.inspect() }
            : op === 'install'
              ? await host.install()
              : await host.setEnabled(op === 'enable')
        await reply({ id, ...result })
      } catch (error) {
        await reply({ id, error: errorCode(error) })
      }
    }
  } finally {
    await host.close()
  }
}

try {
  await main()
} catch (error) {
  await reply({ ready: false, error: errorCode(error) })
  process.exitCode = 1
}
