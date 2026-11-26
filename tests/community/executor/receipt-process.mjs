import assert from 'node:assert/strict'
import { spawn } from 'node:child_process'
import { once } from 'node:events'
import { request } from 'node:http'
import { join } from 'node:path'
import { createInterface } from 'node:readline'
import { localSkillReceipt } from '../../../packages/teloa/protocol/lib/node/index.js'

export async function receiptRequest(directory, path, input) {
  const response = await new Promise((resolve, reject) => {
    const req = request(
      {
        method: 'POST',
        path,
        socketPath: join(directory, localSkillReceipt.socket),
        agent: false,
        headers: { 'content-type': 'application/json' },
      },
      resolve,
    )
    req.once('error', reject)
    req.end(JSON.stringify(input))
  })
  const parts = []
  for await (const part of response) parts.push(part)
  return { status: response.statusCode, value: JSON.parse(Buffer.concat(parts).toString('utf8')) }
}

export async function startSkillHost(state, directory, pin, { scripts = false } = {}) {
  const child = spawn(
    process.execPath,
    [
      'packages/teloa/tool-executor/lib/server.js',
      scripts ? 'serve-scripts' : 'serve-receipts',
      '--state',
      state,
      '--socket-dir',
      directory,
      ...(scripts
        ? ['--docker-socket', process.env.TELOA_TEST_EXECUTOR_SOCKET ?? '/var/run/docker.sock']
        : []),
    ],
    { env: {}, stdio: ['pipe', 'pipe', 'pipe'] },
  )
  const ended = once(child, 'close')
  const lines = createInterface({ input: child.stdout })
  const started = once(lines, 'line', { signal: AbortSignal.timeout(scripts ? 70000 : 10000) })
  let errors = ''
  child.stderr.on('data', (chunk) => {
    errors = (errors + chunk).slice(-1500)
  })
  const close = async () => {
    if (child.exitCode === null && child.signalCode === null) child.kill('SIGTERM')
    await ended
  }
  try {
    child.stdin.end(JSON.stringify(pin))
    const [line] = await Promise.race([
      started,
      ended.then(() => {
        throw Error('Receipt reader exited before opening its socket: ' + errors)
      }),
    ])
    assert.equal(JSON.parse(line).ready, true)
    return close
  } catch (error) {
    await close()
    throw error
  } finally {
    lines.close()
  }
}
