import { randomBytes, randomUUID } from 'node:crypto'
import { appendFile, mkdir, readFile, realpath } from 'node:fs/promises'
import { basename, dirname, isAbsolute, join, relative } from 'node:path'
import { withFileLock, writeFileAtomic } from './atomic-file.ts'
import { keyIdOf, readHeader } from './envelope.ts'
import {
  createKeyFile,
  decodeKey,
  encodeKey,
  explicitKeyFile,
  keyringAccount,
  keyringProbeTimeoutMs,
  readKeyFile,
  withKeyringTimeout,
  type Env,
  type KeyringPort,
} from './key-sources.ts'
import type { LockReason, StorePreference, StoreTier } from './types.ts'

export type StoreMeta = Readonly<{
  schema: 'teloa.credentials-meta/v1'
  installId: string
  tier: StoreTier
  keyId?: string
  keyFile?: string
}>

export type EncryptedMeta = StoreMeta & Readonly<{ tier: 'keyring' | 'file'; keyId: string }>

export type ResolvedStore =
  | Readonly<{ mode: 'encrypted'; meta: EncryptedMeta; key: Buffer }>
  | Readonly<{ mode: 'plaintext'; meta: StoreMeta }>
  | Readonly<{ mode: 'locked'; reason: LockReason }>

export type StorePaths = Readonly<{
  credentialsHome: string
  meta: string
  encrypted: string
  legacy: string
  keyringAccounts: string
}>

export type StoreDeps = Readonly<{
  keyring: KeyringPort | undefined
  env: Env
  keyDir: string
  newId?: () => string
}>

export class StoreFault extends Error {
  readonly reason: LockReason
  constructor(reason: LockReason) {
    super(`credentials store ${reason}`)
    this.name = 'StoreFault'
    this.reason = reason
  }
}

export class CredentialStoreLocked extends Error {
  readonly reason: LockReason
  readonly credentialStoreLocked = true
  constructor(reason: LockReason) {
    super(`credentials store is locked (${reason})`)
    this.name = 'CredentialStoreLocked'
    this.reason = reason
  }
}

export const isCredentialStoreLocked = (error: unknown): error is CredentialStoreLocked =>
  typeof error === 'object' &&
  error !== null &&
  (error as { credentialStoreLocked?: unknown }).credentialStoreLocked === true

const metaSchema = 'teloa.credentials-meta/v1' as const
export const lockWait = { waitMs: 30_000, upgradeWaitMs: 10_000 }
const lockBusy = Symbol('lock-busy')

async function withMetaLock<T>(
  paths: StorePaths,
  waitMs: number,
  operation: () => Promise<T>,
): Promise<T | typeof lockBusy> {
  let entered = false
  try {
    return await withFileLock(
      paths.meta,
      () => {
        entered = true
        return operation()
      },
      { waitMs },
    )
  } catch (error) {
    if (entered) throw error
    return lockBusy
  }
}

export function storePaths(credentialsHome: string): StorePaths {
  return {
    credentialsHome,
    meta: join(credentialsHome, '.credentials.meta.json'),
    encrypted: join(credentialsHome, '.credentials.enc'),
    legacy: join(credentialsHome, '.credentials.yaml'),
    keyringAccounts: join(credentialsHome, '.credentials.keyring-accounts'),
  }
}

export async function readOptional(path: string): Promise<string | undefined> {
  try {
    return await readFile(path, 'utf8')
  } catch (error) {
    if ((error as NodeJS.ErrnoException).code === 'ENOENT') return undefined
    throw error
  }
}

export const inside = (child: string, parent: string): boolean => {
  const rel = relative(parent, child)
  return rel === '' || (!rel.startsWith('..') && !isAbsolute(rel))
}

async function resolvedPath(path: string): Promise<string> {
  let head = path
  let tail = ''
  for (;;) {
    try {
      return join(await realpath(head), tail)
    } catch {
      const parent = dirname(head)
      if (parent === head) return path
      tail = tail ? join(basename(head), tail) : basename(head)
      head = parent
    }
  }
}

async function insideResolved(child: string, parent: string): Promise<boolean> {
  return inside(child, parent) || inside(await resolvedPath(child), await resolvedPath(parent))
}

export async function trackKeyringAccount(paths: StorePaths, account: string): Promise<boolean> {
  return appendFile(paths.keyringAccounts, account + '\n', { mode: 0o600 }).then(
    () => true,
    () => false,
  )
}

export async function readMeta(path: string): Promise<StoreMeta | undefined | 'invalid'> {
  const text = await readOptional(path)
  if (text === undefined) return undefined
  try {
    const row = JSON.parse(text) as Record<string, unknown>
    const tier = row.tier
    if (
      row.schema !== metaSchema ||
      typeof row.installId !== 'string' ||
      !/^[0-9a-f-]{36}$/.test(row.installId) ||
      (tier !== 'keyring' && tier !== 'file' && tier !== 'plaintext')
    ) {
      return 'invalid'
    }
    if (tier !== 'plaintext' && (typeof row.keyId !== 'string' || !/^[0-9a-f]{16}$/.test(row.keyId))) {
      return 'invalid'
    }
    if (tier === 'file' && (typeof row.keyFile !== 'string' || !isAbsolute(row.keyFile))) {
      return 'invalid'
    }
    return {
      schema: metaSchema,
      installId: row.installId,
      tier,
      ...(typeof row.keyId === 'string' ? { keyId: row.keyId } : {}),
      ...(typeof row.keyFile === 'string' ? { keyFile: row.keyFile } : {}),
    }
  } catch {
    return 'invalid'
  }
}

export async function writeMeta(path: string, meta: StoreMeta): Promise<boolean> {
  await writeFileAtomic(path, JSON.stringify(meta) + '\n', { mode: 0o600, dirMode: 0o700 })
  const back = await readMeta(path)
  return back !== undefined && back !== 'invalid' && JSON.stringify(back) === JSON.stringify(meta)
}

export async function loadKey(
  meta: StoreMeta,
  keyId: string,
  deps: Pick<StoreDeps, 'keyring'>,
): Promise<Buffer | undefined> {
  if (meta.tier === 'keyring') {
    const port = deps.keyring
    if (!port) return undefined
    const text = await withKeyringTimeout(signal => port.get(keyringAccount(meta.installId, keyId), signal))
    const key = text === undefined ? undefined : decodeKey(text)
    return key && keyIdOf(key) === keyId ? key : undefined
  }
  if (meta.tier === 'file' && meta.keyFile) {
    for (const candidate of [meta.keyFile, join(dirname(meta.keyFile), `${meta.installId}.${keyId}.key`)]) {
      const generated = new RegExp(`^${meta.installId}\\.[0-9a-f]{16}\\.key$`).test(basename(candidate))
      const key = await readKeyFile(candidate, { external: !generated }).catch(() => undefined)
      if (key && keyIdOf(key) === keyId) return key
    }
  }
  return undefined
}

async function establish(
  paths: StorePaths,
  preference: StorePreference,
  deps: StoreDeps,
  installId: string,
  firstInit: boolean,
): Promise<ResolvedStore | undefined> {
  const commit = async (meta: StoreMeta, key?: Buffer): Promise<ResolvedStore> => {
    if (!(await writeMeta(paths.meta, meta))) return { mode: 'locked', reason: 'meta-invalid' }
    return key && meta.tier !== 'plaintext' && meta.keyId
      ? { mode: 'encrypted', meta: { ...meta, tier: meta.tier, keyId: meta.keyId }, key }
      : { mode: 'plaintext', meta }
  }
  const miss = (reason: LockReason): ResolvedStore | undefined =>
    firstInit || preference !== 'auto' ? { mode: 'locked', reason } : undefined

  if (preference !== 'file' && deps.keyring) {
    const port = deps.keyring
    const key = randomBytes(32)
    const keyId = keyIdOf(key)
    const account = keyringAccount(installId, keyId)
    const stored = !(await trackKeyringAccount(paths, account))
      ? undefined
      : await withKeyringTimeout(async signal => {
          await port.set(account, encodeKey(key), signal)
          return port.get(account, signal)
        }, keyringProbeTimeoutMs)
    if (stored !== undefined && decodeKey(stored)?.equals(key)) {
      return commit({ schema: metaSchema, installId, tier: 'keyring', keyId }, key)
    }
  }
  if (preference === 'keyring') return miss('store-unavailable')

  const explicit = explicitKeyFile(deps.env)
  if (explicit) {
    const key = await readKeyFile(explicit, { external: true }).catch(() => undefined)
    return key
      ? commit({ schema: metaSchema, installId, tier: 'file', keyId: keyIdOf(key), keyFile: explicit }, key)
      : miss('key-unavailable')
  }

  const runtimeRoot = deps.env.TELOA_RUNTIME_ROOT
  if (
    !(await insideResolved(deps.keyDir, paths.credentialsHome)) &&
    !(runtimeRoot && (await insideResolved(deps.keyDir, runtimeRoot)))
  ) {
    const key = randomBytes(32)
    const keyId = keyIdOf(key)
    const keyFile = join(deps.keyDir, `${installId}.${keyId}.key`)
    try {
      await createKeyFile(keyFile, key)
      if ((await readKeyFile(keyFile))?.equals(key)) {
        return commit({ schema: metaSchema, installId, tier: 'file', keyId, keyFile }, key)
      }
    } catch {
      // fall through to next tier
    }
  }
  if (preference === 'file') return miss('store-unavailable')
  return firstInit ? commit({ schema: metaSchema, installId, tier: 'plaintext' }) : undefined
}

export async function resolveStore(
  paths: StorePaths,
  preference: StorePreference,
  deps: StoreDeps,
): Promise<ResolvedStore> {
  let meta: StoreMeta | undefined | 'invalid'
  let envelopeText: string | undefined
  try {
    meta = await readMeta(paths.meta)
    envelopeText = await readOptional(paths.encrypted)
  } catch {
    return { mode: 'locked', reason: 'store-unavailable' }
  }
  if (meta === 'invalid') return { mode: 'locked', reason: 'meta-invalid' }

  let headerKeyId: string | undefined
  if (envelopeText !== undefined) {
    try {
      headerKeyId = readHeader(envelopeText).keyId
    } catch {
      return { mode: 'locked', reason: 'document-corrupt' }
    }
  }

  if (meta === undefined) {
    if (envelopeText !== undefined) return { mode: 'locked', reason: 'meta-missing' }
    try {
      await mkdir(paths.credentialsHome, { recursive: true, mode: 0o700 })
    } catch {
      return { mode: 'locked', reason: 'store-unavailable' }
    }
    let created: ResolvedStore | undefined | typeof lockBusy
    try {
      created = await withMetaLock(paths, lockWait.waitMs, async () =>
        (await readMeta(paths.meta)) === undefined
          ? establish(paths, preference, deps, (deps.newId ?? randomUUID)(), true)
          : undefined,
      )
    } catch {
      return { mode: 'locked', reason: 'store-unavailable' }
    }
    if (created === lockBusy) return { mode: 'locked', reason: 'store-unavailable' }
    return created ?? resolveStore(paths, preference, deps)
  }

  if (meta.tier === 'plaintext') {
    if (envelopeText !== undefined) return { mode: 'locked', reason: 'meta-invalid' }
    const installId = meta.installId
    const changed = Symbol('meta-changed')
    const stillPlaintext = async (): Promise<boolean> => {
      const again = await readMeta(paths.meta)
      return again !== undefined && again !== 'invalid' && again.tier === 'plaintext'
    }
    let upgraded: ResolvedStore | undefined | typeof lockBusy | typeof changed
    try {
      upgraded = await withMetaLock(paths, lockWait.upgradeWaitMs, async () =>
        (await stillPlaintext()) ? establish(paths, preference, deps, installId, false) : changed,
      )
    } catch {
      return { mode: 'locked', reason: 'store-unavailable' }
    }
    if (upgraded === lockBusy) {
      upgraded = (await stillPlaintext().catch(() => false))
        ? preference === 'auto'
          ? undefined
          : { mode: 'locked', reason: 'store-unavailable' }
        : changed
    }
    if (upgraded === changed) return resolveStore(paths, preference, deps)
    return upgraded ?? { mode: 'plaintext', meta }
  }

  const keyId = headerKeyId ?? meta.keyId
  if (keyId === undefined) return { mode: 'locked', reason: 'meta-invalid' }
  const key = await loadKey(meta, keyId, deps)
  if (!key) return { mode: 'locked', reason: 'key-unavailable' }
  return { mode: 'encrypted', meta: { ...meta, tier: meta.tier, keyId }, key }
}
