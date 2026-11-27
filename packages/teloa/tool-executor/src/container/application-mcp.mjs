import { spawn } from 'node:child_process'
import { once } from 'node:events'
import { createInterface } from 'node:readline'
import { prepareApplication } from './application-install.mjs'

// The fixed bootstrap bounds each JSON line at the container boundary.
const [name, bin, ...args] = process.argv.slice(2)
const frames = createInterface({ input: process.stdin, crlfDelay: Infinity })
let child
try {
  const entry = await prepareApplication(name, bin)
  process.stdout.write(JSON.stringify({ kind: 'prepared' }) + '\n')
  for await (const line of frames) {
    if (!child) {
      if (line !== JSON.stringify({ kind: 'activate' })) throw Error()
      child = spawn(process.execPath, [entry, ...args], {
        cwd: '/work',
        stdio: ['pipe', 'pipe', 'ignore'],
      })
      child.on('error', () => process.exit(1))
      child.stdin.on('error', () => process.exit(1))
      child.stdout.pipe(process.stdout, { end: false })
      child.on('close', () => process.exit(0))
    } else if (!child.stdin.write(line + '\n')) {
      await once(child.stdin, 'drain')
    }
  }
} finally {
  child?.kill('SIGKILL')
  frames.close()
}
