import { spawn } from 'node:child_process'
import { once } from 'node:events'
import { randomUUID } from 'node:crypto'
import { setTimeout as delay } from 'node:timers/promises'

export function isolatedCompose({
  baseFile = 'deploy/community/compose.yaml',
  files = [],
  platform = process.env.TELOA_PLATFORM_IMAGE || 'teloa-platform:verification',
  node = process.env.TELOA_NODE_IMAGE || 'teloa-node:verification',
  worker = process.env.TELOA_WORKER_IMAGE || 'teloa-worker:verification',
  environment = {},
} = {}) {
  const project = 'teloa-test-' + randomUUID().slice(0, 12)
  const env = Object.fromEntries(
    Object.entries(process.env).filter(
      ([name]) =>
        !name.startsWith('TELOA_') &&
        !['DEEPSEEK_API_KEY', 'COMPOSE_PROJECT_NAME', 'COMPOSE_PROFILES', 'COMPOSE_FILE'].includes(
          name,
        ),
    ),
  )
  Object.assign(env, {
    TELOA_PLATFORM_IMAGE: platform,
    TELOA_NODE_IMAGE: node,
    TELOA_WORKER_IMAGE: worker,
    TELOA_WEB_PORT: '0',
    TELOA_BIND_ADDRESS: '127.0.0.1',
    ...environment,
  })
  async function docker(args, input) {
    const child = spawn('docker', args, { env, stdio: ['pipe', 'pipe', 'pipe'] })
    const done = once(child, 'close')
    let output = '',
      error = ''
    child.stdout.on('data', (chunk) => {
      output += chunk
    })
    child.stderr.on('data', (chunk) => {
      error = (error + chunk).slice(-4000)
    })
    child.stdin.on('error', () => {})
    child.stdin.end(input)
    const [code] = await done
    if (code !== 0) throw new Error('Docker verification command failed: ' + error)
    return output.trim()
  }
  const compose = (args, input) =>
    docker(
      [
        'compose',
        ...[baseFile, ...files].filter(Boolean).flatMap((path) => ['-f', path]),
        '-p',
        project,
        ...args,
      ],
      input,
    )
  return {
    project,
    docker,
    compose,
    async address(service, port) {
      const binding = await compose(['port', service, String(port)])
      if (!/^127\.0\.0\.1:\d+$/.test(binding))
        throw new Error('Expected a private loopback verification port')
      return 'http://' + binding
    },
  }
}

export async function until(read, predicate, label, timeout = 45000) {
  const deadline = Date.now() + timeout
  while (Date.now() < deadline) {
    const value = await read()
    if (predicate(value)) return value
    await delay(200)
  }
  throw new Error('Timed out waiting for ' + label)
}
