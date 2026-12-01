import {
  createHash,
  createPrivateKey,
  generateKeyPairSync,
  randomUUID,
  type KeyObject,
} from 'node:crypto'
import { closeSync, constants, fstatSync, mkdirSync, openSync } from 'node:fs'
import { dirname } from 'node:path'
import { DatabaseSync } from 'node:sqlite'
import {
  ControlError,
  privateCapabilitiesProtocolVersion,
  savedMaterialProtocolVersion,
  projectDialogReceiptProtocolVersion,
  toolActivityProtocolVersion,
  encodeControl,
  nativeInputCheckpoint,
  nativeShellSource,
  type NativeShellSource,
  sameBinding,
  type Binding,
  type ControlFrame,
  type ExecutionCommand,
  type PersistentEvent,
  type NativeInputCheckpoint,
} from '@teloa/protocol/node'

function nodeScope(binding: Binding) {
  return JSON.stringify([
    binding.platformId,
    binding.userId,
    binding.workspaceId,
    binding.nodeId,
    binding.environmentId,
    binding.teamId,
  ])
}
function openDatabase(path: string) {
  if (path !== ':memory:') {
    mkdirSync(dirname(path), { recursive: true, mode: 0o700 })
    const fd = openSync(
      path,
      constants.O_CREAT | constants.O_RDWR | (constants.O_NOFOLLOW ?? 0),
      0o600,
    )
    try {
      const stat = fstatSync(fd)
      if (!stat.isFile() || (process.platform !== 'win32' && (stat.mode & 0o077) !== 0))
        throw new Error('Use an owner-only Node database')
    } finally {
      closeSync(fd)
    }
  }
  return new DatabaseSync(path)
}

type Snapshot = Extract<ControlFrame, { type: 'snapshot' }>
type Ack = Extract<ControlFrame, { type: 'ack' }>

export class NodeJournal {
  static readonly pageSize = 64
  private readonly db: DatabaseSync
  readonly key: KeyObject
  constructor(path: string) {
    this.db = openDatabase(path)
    try {
      this.db.exec(
        'PRAGMA busy_timeout=5000; PRAGMA journal_mode=WAL; PRAGMA synchronous=FULL; PRAGMA foreign_keys=ON',
      )
      this.key = this.transaction(() => {
        const version = this.db.prepare('PRAGMA user_version').get()?.user_version
        if (
          version !== 0 &&
          version !== 1 &&
          version !== 2 &&
          version !== 3 &&
          version !== 4 &&
          version !== 5
        )
          throw new Error('Unsupported Node journal version')
        if (version === 0) {
          this.db.exec(`CREATE TABLE identity(key TEXT NOT NULL);
            CREATE TABLE executions(scope TEXT NOT NULL,id TEXT NOT NULL,state TEXT NOT NULL,last_seq INTEGER NOT NULL DEFAULT 0,
              received INTEGER NOT NULL DEFAULT 0,PRIMARY KEY(scope,id));
            CREATE TABLE commands(scope TEXT NOT NULL,id TEXT NOT NULL,execution_id TEXT NOT NULL,digest TEXT NOT NULL,
              PRIMARY KEY(scope,id),FOREIGN KEY(scope,execution_id) REFERENCES executions(scope,id));
            CREATE TABLE events(scope TEXT NOT NULL,execution_id TEXT NOT NULL,seq INTEGER NOT NULL,payload TEXT NOT NULL,
              PRIMARY KEY(scope,execution_id,seq),FOREIGN KEY(scope,execution_id) REFERENCES executions(scope,id));
            PRAGMA user_version=1`)
          const pem = generateKeyPairSync('ed25519').privateKey.export({
            type: 'pkcs8',
            format: 'pem',
          })
          this.db.prepare('INSERT INTO identity(key) VALUES(?)').run(pem)
        }
        if (version === 0 || version === 1)
          this.db
            .exec(`CREATE TABLE sessions(scope TEXT NOT NULL,conversation_id TEXT NOT NULL,native_id TEXT NOT NULL,
          PRIMARY KEY(scope,conversation_id),UNIQUE(scope,native_id)); PRAGMA user_version=2`)
        if (version <= 2)
          this.db.exec(
            "ALTER TABLE sessions ADD COLUMN context_key TEXT NOT NULL DEFAULT ''; PRAGMA user_version=3",
          )
        if (version <= 3)
          this.db.exec('ALTER TABLE sessions ADD COLUMN checkpoint TEXT; PRAGMA user_version=4')
        if (version <= 4)
          this.db.exec(`CREATE TABLE IF NOT EXISTS shell_sources(
            scope TEXT NOT NULL,execution_id TEXT NOT NULL,position INTEGER NOT NULL,conversation TEXT NOT NULL,
            message TEXT NOT NULL,workspace TEXT NOT NULL,locator TEXT,
            PRIMARY KEY(scope,execution_id,position), FOREIGN KEY(scope,execution_id) REFERENCES executions(scope,id));
            PRAGMA user_version=5`)
        const row = this.db.prepare('SELECT key FROM identity').get()
        if (typeof row?.key !== 'string') throw new Error('Node identity missing')
        return createPrivateKey(row.key)
      })
    } catch (error) {
      this.db.close()
      throw error
    }
  }
  close() {
    this.db.close()
  }
  nativeSession(binding: Binding, conversationId: string) {
    const row = this.db
      .prepare('SELECT native_id FROM sessions WHERE scope=? AND conversation_id=?')
      .get(nodeScope(binding), conversationId)
    return typeof row?.native_id === 'string' ? row.native_id : undefined
  }
  scopedSession(binding: Binding, conversationId: string, sourceKeys: string[]) {
    return this.transaction(() => {
      const scope = nodeScope(binding)
      const current = this.db
        .prepare('SELECT native_id,context_key FROM sessions WHERE scope=? AND conversation_id=?')
        .get(scope, conversationId)
      if (!current) return undefined
      const previous: unknown = current.context_key ? JSON.parse(String(current.context_key)) : []
      if (
        !Array.isArray(previous) ||
        !previous.every((k) => typeof k === 'string' && sourceKeys.includes(k))
      ) {
        this.db
          .prepare('DELETE FROM sessions WHERE scope=? AND conversation_id=?')
          .run(scope, conversationId)
        return undefined
      }
      this.db
        .prepare('UPDATE sessions SET context_key=? WHERE scope=? AND conversation_id=?')
        .run(JSON.stringify(sourceKeys), scope, conversationId)
      return String(current.native_id)
    })
  }
  bindSession(binding: Binding, conversationId: string, nativeId: string, contextKey = '') {
    this.transaction(() => {
      this.db
        .prepare(
          'INSERT INTO sessions(scope,conversation_id,native_id,context_key) VALUES(?,?,?,?) ON CONFLICT(scope,conversation_id) DO NOTHING',
        )
        .run(nodeScope(binding), conversationId, nativeId, contextKey)
      if (this.nativeSession(binding, conversationId) !== nativeId)
        throw new Error('Existing native session differs')
    })
  }
  recordShellSource(
    binding: Binding,
    conversation: string,
    message: string,
    execution: string,
    position: number,
    workspace: string,
    source: NativeShellSource | null,
  ) {
    if (binding.teamId !== null) return
    const locator = source && JSON.stringify(nativeShellSource.parse(source))
    this.db
      .prepare(
        `INSERT INTO shell_sources(scope,execution_id,position,conversation,message,workspace,locator) VALUES(?,?,?,?,?,?,?)
      ON CONFLICT(scope,execution_id,position) DO UPDATE SET locator=NULL
      WHERE locator IS NOT excluded.locator OR conversation IS NOT excluded.conversation
        OR message IS NOT excluded.message OR workspace IS NOT excluded.workspace`,
      )
      .run(nodeScope(binding), execution, position, conversation, message, workspace, locator)
  }
  shellSource(binding: Binding, query: import('@teloa/protocol').ShellDetailSource) {
    const row = this.db
      .prepare(
        `SELECT locator,workspace FROM shell_sources WHERE scope=? AND execution_id=? AND position=? AND conversation=? AND message=?`,
      )
      .get(
        nodeScope(binding),
        query.executionId,
        query.position,
        query.conversationId,
        query.messageId,
      )
    if (
      binding.teamId !== null ||
      typeof row?.locator !== 'string' ||
      typeof row.workspace !== 'string'
    )
      return null
    const source = nativeShellSource.parse(JSON.parse(row.locator))
    return source.name === query.name ? { source, workspace: row.workspace } : null
  }
  captureInput(
    binding: Binding,
    conversation: string,
    execution: string,
    directory: string,
    anchor: NativeInputCheckpoint,
  ) {
    const scope = nodeScope(binding)
    const receipt = nativeInputCheckpoint.parse(anchor)
    this.db
      .prepare(
        `UPDATE sessions SET checkpoint=? WHERE scope=? AND conversation_id=? AND native_id=?
       AND (checkpoint IS NULL OR json_extract(checkpoint,'$.anchor.messageSeq') < ?)
       AND EXISTS(SELECT 1 FROM executions WHERE scope=? AND id=? AND state='running')`,
      )
      .run(
        JSON.stringify({ execution, directory, anchor: receipt }),
        scope,
        conversation,
        receipt.sessionId,
        receipt.messageSeq,
        scope,
        execution,
      )
  }
  continuationInput(binding: Binding, conversation: string, execution: string) {
    const row = this.db
      .prepare(
        `SELECT checkpoint FROM sessions WHERE scope=? AND conversation_id=?
       AND json_extract(checkpoint,'$.execution')=?`,
      )
      .get(nodeScope(binding), conversation, execution)
    if (typeof row?.checkpoint !== 'string') return null
    const value = JSON.parse(row.checkpoint) as { directory: string; anchor: NativeInputCheckpoint }
    return { workspace: value.directory, anchor: nativeInputCheckpoint.parse(value.anchor) }
  }
  private transaction<T>(fn: () => T): T {
    this.db.exec('BEGIN IMMEDIATE')
    try {
      const value = fn()
      this.db.exec('COMMIT')
      return value
    } catch (error) {
      this.db.exec('ROLLBACK')
      throw error
    }
  }
  admit(binding: Binding, command: ExecutionCommand): Ack['status'] {
    if (!sameBinding(binding, command.binding)) return 'rejected'
    const scope = nodeScope(binding)
    const digest = createHash('sha256').update(encodeControl(command)).digest('hex')
    return this.transaction(() => {
      const prior = this.db
        .prepare('SELECT digest FROM commands WHERE scope=? AND id=?')
        .get(scope, command.commandId)
      if (prior) return prior.digest === digest ? 'duplicate' : 'rejected'
      const known = this.db
        .prepare('SELECT state FROM executions WHERE scope=? AND id=?')
        .get(scope, command.executionId)
      if (
        command.action.kind === 'start' ||
        command.action.kind === 'startWithFile' ||
        command.action.kind === 'employeeDialogue' ||
        command.action.kind === 'assistantReport' ||
        command.action.kind === 'prepareOperation' ||
        command.action.kind === 'teamWork'
      ) {
        if (known) return 'rejected'
        this.db
          .prepare("INSERT INTO executions(scope,id,state) VALUES(?,?,'accepted')")
          .run(scope, command.executionId)
      } else if (!known) return 'rejected'
      this.db
        .prepare('INSERT INTO commands(scope,id,execution_id,digest) VALUES(?,?,?,?)')
        .run(scope, command.commandId, command.executionId, digest)
      return 'accepted'
    })
  }
  snapshot(binding: Binding, executionId: string): Snapshot {
    const row = this.db
      .prepare('SELECT state,last_seq FROM executions WHERE scope=? AND id=?')
      .get(nodeScope(binding), executionId)
    return {
      type: 'snapshot',
      executionId,
      state: row ? (row.state as Snapshot['state']) : 'unknown',
      lastSeq: Number(row?.last_seq ?? 0),
    }
  }
  append(binding: Binding, executionId: string, data: PersistentEvent['data']): PersistentEvent {
    const scope = nodeScope(binding)
    return this.transaction(() => {
      const current = this.snapshot(binding, executionId)
      if (
        current.state === 'unknown' ||
        current.state === 'finished' ||
        (data.kind === 'started' && current.state !== 'accepted')
      )
        throw new ControlError('invalid_execution_transition')
      const event: PersistentEvent = {
        type: 'event',
        executionId,
        eventId: randomUUID(),
        seq: current.lastSeq + 1,
        data,
      }
      this.db
        .prepare('INSERT INTO events(scope,execution_id,seq,payload) VALUES(?,?,?,?)')
        .run(scope, executionId, event.seq, JSON.stringify(event))
      const state = ['completed', 'failed', 'cancelled', 'operationOutcome', 'workAnswer'].includes(
        data.kind,
      )
        ? 'finished'
        : 'running'
      this.db
        .prepare('UPDATE executions SET state=?,last_seq=? WHERE scope=? AND id=?')
        .run(state, event.seq, scope, executionId)
      return event
    })
  }
  pending(binding: Binding, executionId: string, after: number): PersistentEvent[] {
    return this.db
      .prepare(
        'SELECT payload FROM events WHERE scope=? AND execution_id=? AND seq>? ORDER BY seq LIMIT ?',
      )
      .all(nodeScope(binding), executionId, after, NodeJournal.pageSize)
      .map((row) => JSON.parse(String(row.payload)) as PersistentEvent)
  }
  pendingToolRuns(binding: Binding, version: number) {
    if (version >= projectDialogReceiptProtocolVersion) return new Set<string>()
    const rows = this.db
      .prepare(
        `SELECT DISTINCT execution_id FROM events WHERE scope=? AND json_extract(payload,'$.data.kind')='toolActivity'
         AND (? < ? OR (? < ? AND json_type(payload,'$.data.call.capabilities') IS NOT NULL)
                    OR (? < ? AND json_type(payload,'$.data.call.savedMaterial') IS NOT NULL)
                    OR (? < ? AND json_type(payload,'$.data.call.projectReceipt') IS NOT NULL))`,
      )
      .all(
        nodeScope(binding),
        version,
        toolActivityProtocolVersion,
        version,
        privateCapabilitiesProtocolVersion,
        version,
        savedMaterialProtocolVersion,
        version,
        projectDialogReceiptProtocolVersion,
      )
    return new Set(rows.map((row) => String(row.execution_id)))
  }
  acknowledge(binding: Binding, executionId: string, through: number) {
    const scope = nodeScope(binding)
    this.transaction(() => {
      const row = this.db
        .prepare('SELECT last_seq,received FROM executions WHERE scope=? AND id=?')
        .get(scope, executionId)
      if (!row || through > Number(row.last_seq)) throw new ControlError('invalid_receipt')
      if (through <= Number(row.received)) return
      this.db
        .prepare('DELETE FROM events WHERE scope=? AND execution_id=? AND seq<=?')
        .run(scope, executionId, through)
      this.db
        .prepare('UPDATE executions SET received=? WHERE scope=? AND id=?')
        .run(through, scope, executionId)
    })
  }
}
