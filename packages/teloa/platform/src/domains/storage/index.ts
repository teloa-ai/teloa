import type { Context } from 'cordis'
import pg, { type PoolClient } from 'pg'
import { migrate } from './migrations.ts'

export class Database {
  readonly pool: pg.Pool
  private migrated = false
  private closing?: Promise<void>
  get ready() {
    return this.migrated
  }
  constructor(connectionString: string) {
    this.pool = new pg.Pool({ connectionString })
    this.pool.on('error', (error) => {
      // pg removes the disconnected idle client. Requests report their own failures.
      console.error(
        'Teloa database connection lost',
        (error as NodeJS.ErrnoException).code ?? 'unknown',
      )
    })
  }
  async transaction<T>(run: (client: PoolClient) => Promise<T>): Promise<T> {
    const client = await this.pool.connect()
    let discard = false
    try {
      await client.query('BEGIN')
      const result = await run(client)
      await client.query('COMMIT')
      return result
    } catch (error) {
      try {
        await client.query('ROLLBACK')
      } catch {
        discard = true
      }
      throw error
    } finally {
      client.release(discard)
    }
  }
  async initialize() {
    await this.transaction(migrate)
    this.migrated = true
  }
  close() {
    this.migrated = false
    return (this.closing ??= this.pool.end())
  }
}

declare module 'cordis' {
  interface Context {
    database: Database
  }
}

export function storagePlugin(ctx: Context, config: { connectionString: string }) {
  const database = new Database(config.connectionString)
  ctx.set('database', database)
  ctx.on('dispose', () => database.close())
}
