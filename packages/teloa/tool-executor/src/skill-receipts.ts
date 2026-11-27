import { createPrivateKey, generateKeyPairSync, type KeyObject } from 'node:crypto'
import { closeSync, constants, fstatSync, openSync } from 'node:fs'
import { join } from 'node:path'
import { DatabaseSync } from 'node:sqlite'
import { ExecutorError, invalid } from './protocol.ts'
import { privateStateDirectory } from './private-directory.ts'

/** Owned by the host executor. Team containers have no mount of this directory. */
function openPrivateFile(directory: string, readOnly: boolean) {
  privateStateDirectory(directory, !readOnly)
  const uid = process.getuid?.()
  const path = join(directory, 'skill-receipts.sqlite')
  const fd = openSync(
    path,
    (readOnly ? constants.O_RDONLY : constants.O_CREAT | constants.O_RDWR) |
      (constants.O_NOFOLLOW ?? 0),
    0o600,
  )
  try {
    const file = fstatSync(fd)
    if (
      !file.isFile() ||
      file.nlink !== 1 ||
      (uid !== undefined && (file.uid !== uid || (file.mode & 0o077) !== 0))
    )
      throw new Error('The executor receipt database must be private')
  } finally {
    closeSync(fd)
  }
  return new DatabaseSync(path, { readOnly })
}

export class SkillReceiptStore {
  private readonly db: DatabaseSync
  readonly key: KeyObject
  constructor(directory: string, mode: 'read-only' | 'writable' = 'writable') {
    const readOnly = mode === 'read-only'
    this.db = openPrivateFile(directory, readOnly)
    try {
      this.db.exec(
        readOnly
          ? 'PRAGMA busy_timeout=5000; BEGIN'
          : 'PRAGMA busy_timeout=5000; PRAGMA journal_mode=WAL; PRAGMA synchronous=FULL; BEGIN IMMEDIATE',
      )
      const version = this.db.prepare('PRAGMA user_version').get()?.user_version
      if (!readOnly && version === 0) {
        this.db
          .exec(`CREATE TABLE executor_identity(singleton INTEGER PRIMARY KEY CHECK(singleton=1), pem TEXT NOT NULL);
          CREATE TABLE skill_receipts(id TEXT PRIMARY KEY, permit_digest TEXT NOT NULL, result TEXT);
          PRAGMA user_version=1`)
        const pem = generateKeyPairSync('ed25519').privateKey.export({
          type: 'pkcs8',
          format: 'pem',
        })
        this.db.prepare('INSERT INTO executor_identity VALUES(1,?)').run(pem)
      } else if (version !== 1 && version !== 2) {
        throw new Error('Unsupported executor receipt database')
      }
      if (!readOnly && version !== 2)
        this.db.exec(
          'CREATE TABLE mcp_session_holders(id TEXT PRIMARY KEY, holder TEXT NOT NULL); PRAGMA user_version=2',
        )
      const pem = this.db.prepare('SELECT pem FROM executor_identity WHERE singleton=1').get()?.pem
      if (typeof pem !== 'string') throw new Error('Missing executor identity')
      this.key = createPrivateKey(pem)
      this.db.exec('COMMIT')
    } catch (error) {
      this.db.close()
      throw error
    }
  }
  close() {
    this.db.close()
  }
  acceptsMcpSession(id: string, holder: string) {
    const row = this.db.prepare('SELECT holder FROM mcp_session_holders WHERE id=?').get(id)
    return !row || row.holder === holder
  }
  claimMcpRead(id: string, digest: string, session: string, holder: string) {
    this.db.exec('BEGIN IMMEDIATE')
    try {
      this.db
        .prepare(
          'INSERT INTO mcp_session_holders(id,holder) VALUES(?,?) ON CONFLICT(id) DO NOTHING',
        )
        .run(session, holder)
      if (!this.acceptsMcpSession(session, holder))
        throw new ExecutorError('executor/application-session-ended')
      const claimed = this.claim(id, digest)
      this.db.exec('COMMIT')
      return claimed
    } catch (error) {
      this.db.exec('ROLLBACK')
      throw error
    }
  }
  claim(id: string, digest: string) {
    return (
      this.db
        .prepare(
          'INSERT INTO skill_receipts(id,permit_digest) VALUES(?,?) ON CONFLICT(id) DO NOTHING',
        )
        .run(id, digest).changes === 1
    )
  }
  read(id: string, digest: string) {
    const row = this.db
      .prepare('SELECT permit_digest,result FROM skill_receipts WHERE id=?')
      .get(id)
    if (!row) return { state: 'absent' } as const
    if (row.permit_digest !== digest) throw invalid()
    return typeof row.result === 'string'
      ? ({ state: 'confirmed', result: row.result } as const)
      : ({ state: 'unconfirmed' } as const)
  }
  confirm(id: string, digest: string, result: string) {
    const saved = this.db
      .prepare(
        'UPDATE skill_receipts SET result=? WHERE id=? AND permit_digest=? AND result IS NULL',
      )
      .run(result, id, digest)
    if (saved.changes !== 1) throw new ExecutorError('executor/skill-result-unconfirmed')
  }
}
