import { existsSync } from 'node:fs'
import { mkdir, open } from 'node:fs/promises'
import { dirname, isAbsolute, join } from 'node:path'

export const keyringService = 'Teloa Credentials'
export const keyringProbeTimeoutMs = 3_000
export const keyringReadTimeoutMs = 60_000

export type KeyringPort = {
  get(account: string, signal: AbortSignal): Promise<string | undefined>
  set(account: string, value: string, signal: AbortSignal): Promise<void>
  delete(account: string, signal: AbortSignal): Promise<boolean>
}

export const keyringAccount = (installId: string, keyId: string): string => `${installId}:${keyId}`
export type Env = Readonly<Record<string, string | undefined>>

const acceptance = (env: Env): boolean => env.TELOA_BROWSER_ACCEPTANCE === '1'

export async function loadNativeKeyring(env: Env = process.env): Promise<KeyringPort | undefined> {
  if (acceptance(env) && env.TELOA_CREDENTIALS_KEYRING === 'off') return undefined
  try {
    const { AsyncEntry } = await import('@napi-rs/keyring')
    return {
      get: (account, signal) => new AsyncEntry(keyringService, account).getPassword(signal),
      set: (account, value, signal) => new AsyncEntry(keyringService, account).setPassword(value, signal),
      delete: (account, signal) => new AsyncEntry(keyringService, account).deletePassword(signal),
    }
  } catch {
    return undefined
  }
}

export async function withKeyringTimeout<T>(
  run: (signal: AbortSignal) => Promise<T>,
  timeoutMs: number = keyringReadTimeoutMs,
): Promise<T | undefined> {
  try {
    return await run(AbortSignal.timeout(timeoutMs))
  } catch {
    return undefined
  }
}

export const encodeKey = (key: Uint8Array): string => Buffer.from(key).toString('base64')

export function decodeKey(text: string): Buffer | undefined {
  const value = text.trim()
  const bytes = /^[0-9a-f]{64}$/i.test(value)
    ? Buffer.from(value, 'hex')
    : /^[A-Za-z0-9+/]{43}=$/.test(value)
      ? Buffer.from(value, 'base64')
      : undefined
  return bytes?.length === 32 ? bytes : undefined
}

export async function readKeyFile(
  path: string,
  options: { external?: boolean } = {},
): Promise<Buffer | undefined> {
  if (!isAbsolute(path)) return undefined
  const handle = await open(path, 'r')
  try {
    const info = await handle.stat()
    const uid = process.getuid?.()
    if (process.platform !== 'win32') {
      if (!info.isFile()) throw new Error('credentials key file is not a regular file')
      if (uid !== undefined && info.uid !== uid && !(options.external && info.uid === 0)) {
        throw new Error('credentials key file is owned by another user')
      }
      if ((info.mode & (options.external ? 0o027 : 0o077)) !== 0) {
        throw new Error('credentials key file permissions are too open')
      }
    }
    return decodeKey(await handle.readFile('utf8'))
  } finally {
    await handle.close()
  }
}

export async function createKeyFile(path: string, key: Uint8Array): Promise<void> {
  await mkdir(dirname(path), { recursive: true, mode: 0o700 })
  const handle = await open(path, 'wx', 0o600)
  try {
    await handle.writeFile(Buffer.from(key).toString('hex') + '\n')
    await handle.sync()
  } finally {
    await handle.close()
  }
  if (process.platform === 'win32') return
  const dir = await open(dirname(path), 'r')
  try {
    await dir.sync()
  } finally {
    await dir.close()
  }
}

export function explicitKeyFile(env: Env): string | undefined {
  if (env.TELOA_CREDENTIALS_KEY_FILE) return env.TELOA_CREDENTIALS_KEY_FILE
  if (env.CREDENTIALS_DIRECTORY) return join(env.CREDENTIALS_DIRECTORY, 'teloa-credentials-key')
  return existsSync('/run/secrets/teloa-credentials-key')
    ? '/run/secrets/teloa-credentials-key'
    : undefined
}

export function defaultKeyDir(env: Env, platform: NodeJS.Platform, home: string): string {
  if (acceptance(env) && env.TELOA_CREDENTIALS_KEY_DIR && isAbsolute(env.TELOA_CREDENTIALS_KEY_DIR)) {
    return env.TELOA_CREDENTIALS_KEY_DIR
  }
  if (platform === 'darwin') return join(home, 'Library', 'Application Support', 'Teloa', 'credential-keys')
  const absolute = (value: string | undefined): string | undefined =>
    value && isAbsolute(value) ? value : undefined
  if (platform === 'win32') {
    return join(absolute(env.APPDATA) ?? join(home, 'AppData', 'Roaming'), 'Teloa', 'credential-keys')
  }
  return join(absolute(env.XDG_CONFIG_HOME) ?? join(home, '.config'), 'teloa', 'credential-keys')
}
