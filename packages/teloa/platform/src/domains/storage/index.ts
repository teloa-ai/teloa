import { setTimeout as delay } from 'node:timers/promises'
import type { Context } from 'cordis'
import pg, { type PoolClient } from 'pg'
import { migrate } from './migrations.ts'

export class Database {
  readonly pool: pg.Pool
  private independent?: pg.Pool
  private migrated = false
  private closing?: Promise<void>
  get ready() {
    return this.migrated
  }
  constructor(private readonly connectionString: string) {
    this.pool = this.createPool()
  }
  private createPool(max?: number) {
    const pool = new pg.Pool({ connectionString: this.connectionString, ...(max ? { max } : {}) })
    pool.on('error', (error) => {
      // pg removes the disconnected idle client. Requests report their own failures.
      console.error(
        'Teloa database connection lost',
        (error as NodeJS.ErrnoException).code ?? 'unknown',
      )
    })
    return pool
  }
  async transaction<T>(run: (client: PoolClient) => Promise<T>): Promise<T> {
    return this.runTransaction(this.pool, run)
  }
  /** Commit a rotating external credential independently of the business transaction holding a client. */
  independentTransaction<T>(run: (client: PoolClient) => Promise<T>): Promise<T> {
    this.independent ??= this.createPool(2)
    return this.runTransaction(this.independent, run)
  }
  private async runTransaction<T>(
    pool: pg.Pool,
    run: (client: PoolClient) => Promise<T>,
  ): Promise<T> {
    const client = await pool.connect()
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
  /** For database-only work. PostgreSQL has explicitly aborted the previous transaction;
   * an interrupted connection or an unknown commit outcome must propagate to the caller. */
  async retryRolledBackTransaction<T>(run: (client: PoolClient) => Promise<T>) {
    for (let attempt = 0; ; attempt++) {
      try {
        return await this.transaction(run)
      } catch (error) {
        if (
          !(error instanceof pg.DatabaseError) ||
          (error.code !== '40P01' && error.code !== '40001') ||
          attempt >= 2
        )
          throw error
        await delay(25 * (attempt + 1))
      }
    }
  }
  async initialize() {
    await this.transaction(migrate)
    this.migrated = true
  }
  close() {
    this.migrated = false
    return (this.closing ??= Promise.all([this.pool.end(), this.independent?.end()]).then(() => {}))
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
