// This file is run by the pinned Node image with an empty, per-invocation /work and no network.
import { spawn } from 'node:child_process'
import { once } from 'node:events'
import { copyFile, readFile, realpath, stat } from 'node:fs/promises'
import { join, sep } from 'node:path'
import { createInterface } from 'node:readline'

const [name, bin] = process.argv.slice(2)
const limit = 256 * 1024
const manifest = async (path) => JSON.parse(await readFile(path, 'utf8'))
function emit(value) {
  process.stdout.write(JSON.stringify(value) + '\n')
}

async function prepare() {
  for (const file of ['package.json', 'package-lock.json'])
    await copyFile('/bundle/' + file, '/work/' + file)
  const installer = spawn(
    '/usr/local/bin/npm',
    [
      'ci',
      '--offline',
      '--ignore-scripts',
      '--no-audit',
      '--no-fund',
      '--no-bin-links',
      '--cache=/tmp/npm-cache',
      '--userconfig=/dev/null',
      '--update-notifier=false',
    ],
    { cwd: '/work', env: { PATH: '/usr/local/bin:/usr/bin:/bin', HOME: '/work' }, stdio: 'ignore' },
  )
  const [code] = await once(installer, 'close')
  if (code !== 0) throw Error()
  const { packages } = await manifest('/work/package-lock.json')
  const installed = (await manifest('/work/node_modules/.package-lock.json')).packages
  for (const location of Object.keys(installed))
    if (!Object.hasOwn(packages, location)) throw Error()
  for (const [location, pin] of Object.entries(packages)) {
    if (!location) continue
    const record = installed[location]
    if (!record && (pin.optional || pin.devOptional)) continue
    if (record?.version !== pin.version || record?.integrity !== pin.integrity) throw Error()
    const path = join('/work', location)
    const actual = await manifest(join(path, 'package.json'))
    const expected = pin.name ?? location.split('node_modules/').at(-1)
    if (
      actual.name !== expected ||
      actual.version !== pin.version ||
      (await realpath(path)) !== path
    )
      throw Error()
  }
  const root = join('/work/node_modules', name)
  const entry = await realpath(join(root, bin))
  if (!entry.startsWith(root + sep) || !(await stat(entry)).isFile()) throw Error()
  return entry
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
  const entry = await prepare()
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
