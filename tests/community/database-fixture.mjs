import { execFile } from 'node:child_process'
import { randomUUID } from 'node:crypto'
import { setTimeout as delay } from 'node:timers/promises'
import { promisify } from 'node:util'
import { PostgreSqlContainer } from '@testcontainers/postgresql'

const run = promisify(execFile)
const startDatabase = (name) =>
  new PostgreSqlContainer('postgres:16.15-alpine').withName(name).start()
const shortRetries = [250, 500]
const retryDelays = new Map([
  ['No host port found for host IP', shortRetries],
  ['Failed to connect to Reaper', shortRetries],
  // Docker can list the shared Reaper before its port mapping is available.
  ['Expected Reaper to map exposed port 8080', [1000, 2000, 4000]],
])

async function removeDatabase(name) {
  try {
    await run('docker', ['container', 'rm', '--force', '--volumes', name])
  } catch (error) {
    if (!/No such container/i.test(error.stderr ?? '')) throw error
  }
}

export async function startFixtureDatabase(
  start = startDatabase,
  remove = removeDatabase,
  wait = delay,
) {
  for (let attempt = 0; ; attempt++) {
    const name = 'teloa-test-postgres-' + randomUUID()
    try {
      return await start(name)
    } catch (error) {
      const delays = retryDelays.get(error.message)
      if (!delays) throw error
      await remove(name)
      const retryAfter = delays[attempt]
      if (retryAfter === undefined) throw error
      await wait(retryAfter)
    }
  }
}
