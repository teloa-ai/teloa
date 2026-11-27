// This file is run by the pinned Node image with an empty, per-invocation /work and no network.
import { spawn } from 'node:child_process'
import { once } from 'node:events'
import { prepareApplication } from './application-install.mjs'
import { createInterface } from 'node:readline'

const [name, bin] = process.argv.slice(2)
const limit = 256 * 1024
function emit(value) {
  process.stdout.write(JSON.stringify(value) + '\n')
}

async function run(entry, args) {
  const child = spawn(process.execPath, [entry, ...args], {
    cwd: '/work',
    stdio: ['ignore', 'pipe', 'ignore'],
  })
  const parts = []
  let size = 0
  child.stdout.on('data', (part) => {
    size += part.length
    if (size > limit) child.kill('SIGKILL')
    else parts.push(part)
  })
  const [code] = await once(child, 'close')
  if (!Number.isInteger(code) || size > limit) throw Error()
  emit({ kind: 'result', code, output: Buffer.concat(parts).toString('base64') })
}

const lines = createInterface({ input: process.stdin, crlfDelay: Infinity })
try {
  const entry = await prepareApplication(name, bin)
  emit({ kind: 'prepared' })
  for await (const line of lines) {
    const args = JSON.parse(line)
    if (
      !Array.isArray(args) ||
      args.length > 100 ||
      args.some((v) => typeof v !== 'string' || v.includes('\0'))
    )
      throw Error()
    await run(entry, args)
    // Keep the transport open until the host confirms delivery and tears down the container.
    break
  }
} catch {
  emit({ kind: 'unavailable' })
}
process.stdin.resume()
