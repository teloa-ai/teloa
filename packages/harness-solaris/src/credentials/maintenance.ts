import { randomBytes } from 'node:crypto'
import { readdir, rename, rm, unlink, writeFile } from 'node:fs/promises'
import { homedir } from 'node:os'
import { dirname, join } from 'node:path'
import { withFileLock, writeFileAtomic } from './atomic-file.ts'
import { keyIdOf, open, readHeader, seal, type Envelope } from './envelope.ts'
import {
  createKeyFile,
  decodeKey,
  defaultKeyDir,
  encodeKey,
  keyringAccount,
  loadNativeKeyring,
  withKeyringTimeout,
  type Env,
  type KeyringPort,
} from './key-sources.ts'
import {
  inside,
  loadKey,
  lockWait,
  readMeta,
  readOptional,
  storePaths,
  trackKeyringAccount,
  writeMeta,
  type StorePaths,
} from './store-state.ts'
import { TeloaCredentialStore } from './store.ts'
import { credentialKey, parseCredentialsDocument } from './types.ts'

export type MaintenanceAction = 'export-plaintext' | 'reset' | 'rotate'
export type MaintenanceOptions = Readonly<{
  credentialsHome: string
  keyring?: KeyringPort | undefined
  env?: Env
  keyDir?: string
}>

const stamp = (): string => new Date().toISOString().replace(/[:.]/g, '-')

export async function assertHostStopped(credentialsHome: string): Promise<void> {
  const text = await readOptional(join(credentialsHome, '.credentials.host.pid'))
  const pid = Number(text?.trim())
  if (!Number.isInteger(pid) || pid <= 0 || pid === process.pid) return
  try {
    process.kill(pid, 0)
  } catch (error) {
    if ((error as NodeJS.ErrnoException).code === 'ESRCH') return
  }
  throw new Error(`宿主仍在运行（pid ${pid}），请先停止宿主再执行凭据维护。`)
}

async function cleanupForReset(paths: StorePaths, keyring: KeyringPort | undefined): Promise<number> {
  const meta = await readMeta(paths.meta).catch(() => 'invalid' as const)
  const text = await readOptional(paths.encrypted).catch(() => undefined)
  let header: Envelope | undefined
  try {
    header = text === undefined ? undefined : readHeader(text)
  } catch {
    header = undefined
  }
  const known = meta !== undefined && meta !== 'invalid' ? meta : undefined
  const installId = known?.installId ?? header?.fileId
  let removed = 0
  const registered = (await readOptional(paths.keyringAccounts).catch(() => undefined))
    ?.split('\n')
    .filter(Boolean)
  if (registered && installId && keyring) {
    const live = new Set(
      known && known.tier !== 'keyring' ? [] : [known?.keyId, header?.keyId].filter(Boolean),
    )
    const kept: string[] = []
    for (const account of new Set(registered)) {
      const keyId = account.startsWith(installId + ':') ? account.slice(installId.length + 1) : ''
      if (!/^[0-9a-f]{16}$/.test(keyId) || live.has(keyId)) {
        kept.push(account)
        continue
      }
      if ((await withKeyringTimeout(signal => keyring.delete(keyringAccount(installId, keyId), signal))) === undefined) {
        kept.push(account)
        continue
      }
      removed++
    }
    if (kept.length) {
      await writeFileAtomic(paths.keyringAccounts, kept.join('\n') + '\n', { mode: 0o600, dirMode: 0o700 })
    } else {
      await rm(paths.keyringAccounts, { force: true })
    }
  }
  for (const name of await readdir(paths.credentialsHome).catch(() => [] as string[])) {
    if (/^\.credentials\.(?:meta\.json|enc)\.lock$/.test(name)) {
      await rm(join(paths.credentialsHome, name), { force: true })
    }
  }
  return removed
}

export async function runCredentialMaintenance(
  action: string,
  options: MaintenanceOptions,
): Promise<string> {
  await assertHostStopped(options.credentialsHome)
  const paths = storePaths(options.credentialsHome)
  const env = options.env ?? process.env
  const keyring = 'keyring' in options ? options.keyring : await loadNativeKeyring(env)
  const keyDir = options.keyDir ?? defaultKeyDir(env, process.platform, homedir())
  const retire = async (): Promise<string> => {
    const suffix = '.bak-' + stamp()
    for (const filePath of [paths.encrypted, paths.meta]) {
      await rename(filePath, filePath + suffix).catch((error: NodeJS.ErrnoException) => {
        if (error.code !== 'ENOENT') throw error
      })
    }
    return suffix
  }

  if (action === 'reset') {
    const cleaned = await cleanupForReset(paths, keyring)
    const suffix = await retire()
    return `密钥存储已重置，原文件改名为 *${suffix} 留存${cleaned ? `，并清理了 ${cleaned} 个本安装遗留的钥匙串条目` : ''}。启动后请重新录入密钥。`
  }

  const meta = await readMeta(paths.meta)
  const envelope = await readOptional(paths.encrypted)
  if (meta === undefined || meta === 'invalid' || meta.tier === 'plaintext' || envelope === undefined) {
    return '没有可操作的加密凭据。'
  }
  const header = readHeader(envelope)
  const key = await loadKey(meta, header.keyId, { keyring })
  if (!key) throw new Error('取不到主密钥；请先恢复系统钥匙串或密钥文件，或改用 --action reset。')
  const plaintext = open(key, envelope).plaintext
  parseCredentialsDocument(plaintext)

  if (action === 'export-plaintext') {
    await writeFile(paths.legacy, plaintext, { flag: 'wx', mode: 0o600 })
    const suffix = await retire()
    return `已写出 0600 明文 ${paths.legacy}，加密文件改名为 *${suffix} 留存。`
  }
  if (action !== 'rotate') throw new Error(`未知凭据维护操作：${action}`)

  const next = randomBytes(32)
  const nextKeyId = keyIdOf(next)
  let keyFile = meta.keyFile
  if (meta.tier === 'keyring') {
    if (!keyring) throw new Error('系统钥匙串不可用，无法轮换。')
    const account = keyringAccount(meta.installId, nextKeyId)
    if (!(await trackKeyringAccount(paths, account))) throw new Error('钥匙串账户登记写入失败，已中止。')
    const stored = await withKeyringTimeout(async signal => {
      await keyring.set(account, encodeKey(next), signal)
      return keyring.get(account, signal)
    })
    if (stored === undefined || !decodeKey(stored)?.equals(next)) {
      throw new Error('新主密钥写入钥匙串后读回不一致，已中止。')
    }
  } else {
    if (!meta.keyFile || !inside(meta.keyFile, keyDir)) {
      throw new Error('外部提供的密钥文件请由部署方替换：先 export-plaintext，替换密钥文件后重启完成迁移。')
    }
    keyFile = join(dirname(meta.keyFile), `${meta.installId}.${nextKeyId}.key`)
    await createKeyFile(keyFile, next)
  }

  await withFileLock(
    paths.encrypted,
    () =>
      writeFileAtomic(paths.encrypted, seal(next, meta.installId, plaintext), {
        mode: 0o600,
        dirMode: 0o700,
      }),
    lockWait,
  )
  if (!(await writeMeta(paths.meta, { ...meta, keyId: nextKeyId, ...(keyFile ? { keyFile } : {}) }))) {
    throw new Error('meta 写入后读回不一致；加密文件已用新密钥，旧密钥未删除。')
  }
  if (meta.tier === 'keyring' && keyring) {
    await withKeyringTimeout(signal => keyring.delete(keyringAccount(meta.installId, header.keyId), signal))
  } else if (meta.keyFile) {
    await unlink(meta.keyFile).catch(() => {})
  }
  return '主密钥已轮换。'
}

export type LegacyCredentials = Readonly<{
  yaml?: string
  mcp?: Readonly<Record<string, string>>
}>

export type LegacyImportResult = Readonly<{
  imported: string[]
  failed: string[]
}>

export class CredentialImportBlocked extends Error {
  readonly pending: string[]
  readonly credentialImportBlocked = true
  constructor(pending: string[]) {
    super('密钥存储当前不可用（已锁定，或本机没有可用的系统钥匙串与密钥文件），旧备份里的明文密钥未导入。')
    this.name = 'CredentialImportBlocked'
    this.pending = pending
  }
}

export async function importLegacyCredentials(
  credentialsHome: string,
  input: LegacyCredentials,
  options: Omit<MaintenanceOptions, 'credentialsHome'> = {},
): Promise<LegacyImportResult> {
  const mcpEntries = Object.entries(input.mcp ?? {}).sort(([a], [b]) => a.localeCompare(b))
  const items = [
    ...(input.yaml !== undefined ? ['.credentials.yaml'] : []),
    ...mcpEntries.map(([name]) => `runtime/mcp/credentials/${name}`),
  ]
  const imported: string[] = []
  const failed: string[] = []
  if (!items.length) return { imported, failed }

  const store = new TeloaCredentialStore({
    credentialsHome,
    ...('keyring' in options ? { keyring: options.keyring } : {}),
    ...(options.keyDir !== undefined ? { keyDir: options.keyDir } : {}),
    ...(options.env !== undefined ? { env: options.env } : {}),
  })
  await store.open()
  try {
    const status = store.status()
    if (status.fault !== null || status.tier === null || status.tier === 'plaintext') {
      throw new CredentialImportBlocked(items)
    }
    if (input.yaml !== undefined) {
      try {
        const doc = parseCredentialsDocument(input.yaml)
        for (const [ref, value] of doc.refs) {
          if (value.length) await store.setSecret(ref, value)
        }
        for (const [key, record] of doc.records) {
          await store.modifyRecord(key, () => record)
        }
        imported.push('.credentials.yaml')
      } catch {
        failed.push('.credentials.yaml')
      }
    }
    for (const [name, text] of mcpEntries) {
      const label = `runtime/mcp/credentials/${name}`
      try {
        const parsed: unknown = JSON.parse(text)
        if (typeof parsed !== 'object' || parsed === null || Array.isArray(parsed)) {
          throw new Error('format')
        }
        const payload = Object.fromEntries(
          Object.entries(parsed).filter((entry): entry is [string, string] => typeof entry[1] === 'string'),
        )
        await store.modifyRecord(credentialKey('teloa-managed-mcp', name), () => ({
          kind: 'grant',
          payload,
        }))
        imported.push(label)
      } catch {
        failed.push(label)
      }
    }
    return { imported, failed }
  } finally {
    await store.close()
  }
}
