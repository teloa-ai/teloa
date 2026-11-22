import { spawn } from 'node:child_process'
import { once } from 'node:events'
import { setTimeout as delay } from 'node:timers/promises'
import { isolatedCompose, until } from '../compose-project.mjs'

// Exercise the shipped Worker against a real Temporal service on an ephemeral loopback port.
export async function teamTurnWorker(db) {
  const { docker, project } = isolatedCompose()
  const image =
    'temporalio/admin-tools@sha256:4a95866efba29d7e17ab012df5232795e8b0ad0f7d5f9d1ec4df321f7792a754'
  const name = project + '-workflow'
  await docker([
    'run',
    '--rm',
    '-d',
    '--name',
    name,
    '-p',
    '127.0.0.1::7233',
    '--entrypoint',
    'temporal',
    image,
    'server',
    'start-dev',
    '--ip',
    '0.0.0.0',
    '--namespace',
    'teloa',
    '--headless',
  ])
  const temporal = async (args) =>
    JSON.parse(
      await docker(['exec', name, 'temporal', ...args, '--namespace', 'teloa', '-o', 'json']),
    )
  let worker, stopped
  async function stopWorker() {
    if (!worker) return
    worker.kill('SIGTERM')
    try {
      await Promise.race([stopped, delay(8000, undefined, { ref: false })])
    } finally {
      if (worker.exitCode === null && worker.signalCode === null) worker.kill('SIGKILL')
      await stopped
      worker = undefined
    }
  }
  const close = async () => {
    try {
      await stopWorker()
    } finally {
      await docker(['rm', '-f', name])
    }
  }
  try {
    const address = await docker(['port', name, '7233/tcp'])
    if (!/^127\.0\.0\.1:\d+$/.test(address)) throw new Error('Temporal must use a loopback port')
    await until(
      () => temporal(['operator', 'namespace', 'describe']).catch(() => null),
      Boolean,
      'Temporal namespace',
    )
    const startWorker = () => {
      if (worker) throw new Error('Worker already started')
      worker = spawn(process.execPath, ['packages/teloa/worker/lib/server.js'], {
        env: {
          PATH: process.env.PATH,
          TELOA_DATABASE_URL: db,
          TELOA_TEMPORAL_ADDRESS: address,
          TELOA_TEMPORAL_NAMESPACE: 'teloa',
        },
        stdio: 'ignore',
      })
      stopped = once(worker, 'close')
    }
    startWorker()
    return { temporal, stopWorker, startWorker, close }
  } catch (error) {
    await close()
    throw error
  }
}
