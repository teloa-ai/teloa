import { execFile } from 'node:child_process'
import { randomUUID } from 'node:crypto'
import { setTimeout as delay } from 'node:timers/promises'
import { promisify } from 'node:util'
import { PostgreSqlContainer } from '@testcontainers/postgresql'

const run = promisify(execFile)
const startDatabase = (name) =>
  new PostgreSqlContainer('postgres:16.15-alpine').withName(name).start()

async function removeDatabase(name) {
  try {
    await run('docker', ['container', 'rm', '--force', '--volumes', name])
  } catch (error) {
    if (!/No such container/i.test(error.stderr ?? '')) throw error
  }
}

export async function startFixtureDatabase(start = startDatabase, remove = removeDatabase) {
  for (let attempt = 1; ; attempt++) {
    const name = 'teloa-test-postgres-' + randomUUID()
    try {
      return await start(name)
    } catch (error) {
      // Another test process can exit while Testcontainers connects to its shared cleanup service.
      if (
        ![
          'No host port found for host IP',
          'Failed to connect to Reaper',
          'Expected Reaper to map exposed port 8080',
        ].includes(error.message)
      )
        throw error
      await remove(name)
      if (attempt === 3) throw error
      await delay(250 * attempt)
    }
  }
}
