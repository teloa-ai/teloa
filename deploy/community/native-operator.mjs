import { join } from 'node:path'
import { DatabaseSync } from 'node:sqlite'

// A local operator may be building a team's first image when the user stops the launcher.
// Finish those admitted preparations before taking the list of containers to restore.
export function allowTeamPreparation(state, enabled) {
  const db = new DatabaseSync(join(state, 'operator.sqlite'))
  try {
    db.exec(
      'PRAGMA busy_timeout=1200000; BEGIN EXCLUSIVE; CREATE TABLE IF NOT EXISTS runtime (id INTEGER PRIMARY KEY, enabled INTEGER NOT NULL)',
    )
    db.prepare(
      'INSERT INTO runtime VALUES (1,?) ON CONFLICT(id) DO UPDATE SET enabled=excluded.enabled',
    ).run(Number(enabled))
    db.exec('COMMIT')
  } finally {
    db.close()
  }
}

export function enterTeamPreparation(state) {
  const db = new DatabaseSync(join(state, 'operator.sqlite'), { readOnly: true })
  try {
    db.exec('PRAGMA busy_timeout=15000; BEGIN')
    if (!db.prepare('SELECT enabled FROM runtime WHERE id=1').get()?.enabled)
      throw new Error('Start this native installation before preparing a team')
    return () => db.close()
  } catch (e) {
    db.close()
    throw e
  }
}
