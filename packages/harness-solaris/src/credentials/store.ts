import { constants } from 'node:fs'
import { open as openFile, readdir, readFile, rename, unlink, type FileHandle } from 'node:fs/promises'
import { homedir } from 'node:os'
import { join } from 'node:path'
import { withFileLock, writeFileAtomic } from './atomic-file.ts'
import { EnvelopeError, open as openEnvelope, seal } from './envelope.ts'
import { defaultKeyDir, loadNativeKeyring, type Env, type KeyringPort } from './key-sources.ts'
import {
  CredentialStoreLocked,
  lockWait,
  readOptional,
  resolveStore,
  StoreFault,
  storePaths,
  type ResolvedStore,
  type StorePaths,
} from './store-state.ts'
import {
  parseCredentialsDocument,
  renderCredentialsDocument,
  secretValuesOf,
  type CredentialRecord,
  type CredentialStoreStatus,
  type CredentialsDoc,
  type LockReason,
  type StorePreference,
} from './types.ts'

export type CredentialStoreOptions = Readonly<{
  credentialsHome: string
  preference?: StorePreference
  keyring?: KeyringPort | undefined
  keyDir?: string
  env?: Env
  /** Optional process-env fallback for explicit CLI/test setups (default false). */
  allowEnvFallback?: boolean
}>

const quarantinePrefix = '.credentials.yaml.quarantine-'
const legacyTempPattern = /^\.credentials\.yaml\.[0-9a-f]+\.tmp$/

async function wipeFile(handle: FileHandle, size: number): Promise<void> {
  if (size > 0) await handle.write(Buffer.alloc(size), 0, size, 0)
  await handle.sync()
}

export class TeloaCredentialStore {
  readonly paths: StorePaths
  private readonly preference: StorePreference
  private readonly env: Env
  private readonly allowEnvFallback: boolean
  private readonly customKeyring: boolean
  private keyring: KeyringPort | undefined
  private keyDir: string
  private state: ResolvedStore = { mode: 'locked', reason: 'store-unavailable' }
  private fault: LockReason | undefined = 'store-unavailable'
  private refs = new Map<string, string>()
  private records = new Map<string, CredentialRecord>()
  private operations: Promise<void> = Promise.resolve()
  private opened = false
  private closed = false
  private pidWritten = false
  private quarantined: string[] = []
  private readonly listeners = new Set<() => void>()

  constructor(options: CredentialStoreOptions) {
    this.paths = storePaths(options.credentialsHome)
    this.preference = options.preference ?? 'auto'
    this.env = options.env ?? process.env
    this.allowEnvFallback = options.allowEnvFallback === true
    this.customKeyring = 'keyring' in options
    this.keyring = options.keyring
    this.keyDir = options.keyDir ?? defaultKeyDir(this.env, process.platform, homedir())
  }

  async open(): Promise<void> {
    if (this.opened) return
    this.opened = true
    this.closed = false

    await this.writeHostPidMarker()
    try {
      if (!this.customKeyring) {
        this.keyring = await loadNativeKeyring(this.env)
      }
      this.state = await resolveStore(this.paths, this.preference, {
        keyring: this.keyring,
        env: this.env,
        keyDir: this.keyDir,
      })
    } catch {
      this.state = { mode: 'locked', reason: 'store-unavailable' }
    }

    await this.scanQuarantined()
    await this.wipeLegacyTemps().catch(() => {})

    if (this.state.mode === 'locked') {
      this.fault = this.state.reason
      return
    }
    this.fault = undefined
    try {
      await this.migrateLegacyIfNeeded()
      await this.loadFromDisk()
    } catch (error) {
      this.fault =
        error instanceof StoreFault
          ? error.reason
          : error instanceof EnvelopeError
            ? 'document-corrupt'
            : 'store-unavailable'
    }
  }

  async close(): Promise<void> {
    this.closed = true
    await this.operations
    if (this.pidWritten) {
      const marker = join(this.paths.credentialsHome, '.credentials.host.pid')
      const content = await readFile(marker, 'utf8').catch(() => '')
      if (content.trim() === String(process.pid)) {
        await unlink(marker).catch(() => {})
      }
      this.pidWritten = false
    }
  }

  status(): CredentialStoreStatus {
    return {
      tier: this.state.mode === 'locked' ? null : this.state.meta.tier,
      fault: this.fault ?? null,
    }
  }

  quarantinedFiles(): readonly string[] {
    return [...this.quarantined]
  }

  onChange(listener: () => void): () => void {
    this.listeners.add(listener)
    return () => {
      this.listeners.delete(listener)
    }
  }

  private emitChange(): void {
    for (const listener of this.listeners) {
      try {
        listener()
      } catch {
        // listener errors must not corrupt credential operations
      }
    }
  }

  private ensureUnlocked(): void {
    if (this.fault !== undefined || this.state.mode === 'locked') {
      throw new CredentialStoreLocked(this.fault ?? 'store-unavailable')
    }
  }

  /** Solaris AgentServerOptions.resolveCredential compatible resolver. */
  resolve = (ref: string): string => {
    const stored = this.refs.get(ref)
    if (stored !== undefined && stored.length > 0) return stored
    if (this.allowEnvFallback) {
      const fromEnv = this.env[ref]
      if (typeof fromEnv === 'string' && fromEnv.length > 0) return fromEnv
    }
    return ''
  }

  getSecret(ref: string): string | undefined {
    return this.refs.get(ref)
  }

  hasSecret(ref: string): boolean {
    return this.resolve(ref).length > 0
  }

  listRefs(): string[] {
    return [...this.refs.keys()].sort()
  }

  async setSecret(ref: string, value: string): Promise<void> {
    if (!ref.trim()) throw new Error('Credential ref must be non-empty')
    await this.enqueue(async () => {
      this.ensureUnlocked()
      this.refs.set(ref, value)
      await this.persistLocked()
    })
    this.emitChange()
  }

  async deleteSecret(ref: string): Promise<boolean> {
    let deleted = false
    await this.enqueue(async () => {
      this.ensureUnlocked()
      deleted = this.refs.delete(ref)
      if (deleted) await this.persistLocked()
    })
    if (deleted) this.emitChange()
    return deleted
  }

  getRecord(key: string): CredentialRecord | undefined {
    return this.records.get(key)
  }

  listRecords(): string[] {
    return [...this.records.keys()].sort()
  }

  async modifyRecord(
    key: string,
    mutator: (current: CredentialRecord | undefined) => CredentialRecord | undefined | Promise<CredentialRecord | undefined>,
  ): Promise<CredentialRecord | undefined> {
    let result: CredentialRecord | undefined
    await this.enqueue(async () => {
      this.ensureUnlocked()
      const next = await mutator(this.records.get(key))
      if (next === undefined) {
        this.records.delete(key)
      } else {
        this.records.set(key, next)
      }
      result = next
      await this.persistLocked()
    })
    this.emitChange()
    return result
  }

  async deleteRecord(key: string): Promise<boolean> {
    let deleted = false
    await this.enqueue(async () => {
      this.ensureUnlocked()
      deleted = this.records.delete(key)
      if (deleted) await this.persistLocked()
    })
    if (deleted) this.emitChange()
    return deleted
  }

  secretValues(): readonly string[] {
    const values = new Set<string>()
    for (const secret of this.refs.values()) {
      if (secret.length >= 8) values.add(secret)
    }
    for (const [key, record] of this.records.entries()) {
      for (const secret of secretValuesOf(key, record)) {
        values.add(secret)
      }
    }
    return [...values]
  }

  private enqueue<T>(operation: () => Promise<T>): Promise<T> {
    const next = this.operations.then(() => {
      if (this.closed) throw new Error('Credential store is closed')
      return operation()
    })
    this.operations = next.then(
      () => {},
      () => {},
    )
    return next
  }

  private dataPath(): string {
    return this.state.mode === 'encrypted' ? this.paths.encrypted : this.paths.legacy
  }

  private async loadFromDisk(): Promise<void> {
    if (this.state.mode === 'locked') return
    const raw = await readOptional(this.dataPath())
    if (raw === undefined) {
      this.refs = new Map()
      this.records = new Map()
      return
    }
    const plaintext =
      this.state.mode === 'encrypted' ? openEnvelope(this.state.key, raw).plaintext : raw
    const doc = parseCredentialsDocument(plaintext)
    this.refs = doc.refs
    this.records = doc.records
  }

  private async persistLocked(): Promise<void> {
    if (this.state.mode === 'locked') {
      throw new CredentialStoreLocked(this.state.reason)
    }
    const doc: CredentialsDoc = { refs: this.refs, records: this.records }
    const plaintext = renderCredentialsDocument(doc)
    const target = this.dataPath()
    const payload =
      this.state.mode === 'encrypted'
        ? seal(this.state.key, this.state.meta.installId, plaintext)
        : plaintext
    await withFileLock(
      target,
      () => writeFileAtomic(target, payload, { mode: 0o600, dirMode: 0o700 }),
      lockWait,
    )
  }

  private async migrateLegacyIfNeeded(): Promise<void> {
    if (this.state.mode !== 'encrypted') return
    const legacyText = await readOptional(this.paths.legacy)
    if (legacyText === undefined) return
    const existingEncrypted = await readOptional(this.paths.encrypted)
    if (existingEncrypted === undefined) {
      const doc = parseCredentialsDocument(legacyText)
      this.refs = doc.refs
      this.records = doc.records
      await this.persistLocked()
      const handle = await openFile(
        this.paths.legacy,
        constants.O_RDWR | (constants.O_NOFOLLOW ?? 0),
      ).catch(() => undefined)
      if (handle) {
        try {
          const info = await handle.stat()
          if (info.isFile() && info.nlink === 1) await wipeFile(handle, info.size)
        } finally {
          await handle.close()
        }
        await unlink(this.paths.legacy).catch(() => {})
      }
    } else {
      const quarantinePath = join(
        this.paths.credentialsHome,
        `${quarantinePrefix}${Date.now()}`,
      )
      await rename(this.paths.legacy, quarantinePath).catch(() => {})
      await this.scanQuarantined()
    }
  }

  private async scanQuarantined(): Promise<void> {
    const names = await readdir(this.paths.credentialsHome).catch(() => [] as string[])
    this.quarantined = names
      .filter(name => name.startsWith(quarantinePrefix))
      .map(name => join(this.paths.credentialsHome, name))
      .sort()
  }

  private async wipeLegacyTemps(): Promise<void> {
    const names = await readdir(this.paths.credentialsHome).catch(() => [] as string[])
    for (const name of names) {
      if (!legacyTempPattern.test(name)) continue
      const fullPath = join(this.paths.credentialsHome, name)
      const handle = await openFile(
        fullPath,
        constants.O_RDWR | (constants.O_NOFOLLOW ?? 0),
      ).catch(() => undefined)
      if (!handle) continue
      try {
        const info = await handle.stat()
        if (info.isFile() && info.nlink === 1) await wipeFile(handle, info.size)
      } finally {
        await handle.close()
      }
      await unlink(fullPath).catch(() => {})
    }
  }

  private async writeHostPidMarker(): Promise<void> {
    const marker = join(this.paths.credentialsHome, '.credentials.host.pid')
    const pid = String(process.pid)
    const handle = await openFile(
      marker,
      constants.O_WRONLY | constants.O_CREAT | (constants.O_NOFOLLOW ?? 0),
      0o600,
    ).catch(() => undefined)
    if (!handle) return
    try {
      const info = await handle.stat()
      if (!info.isFile() || info.nlink !== 1) return
      await handle.truncate(0)
      await handle.write(pid + '\n', 0)
      this.pidWritten = true
    } finally {
      await handle.close()
    }
  }
}
