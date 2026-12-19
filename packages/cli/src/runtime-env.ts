import { join } from 'node:path'

const ALLOWED_EXACT = new Set([
  'HOME',
  'USER',
  'LOGNAME',
  'SHELL',
  'TERM',
  'TMPDIR',
  'TEMP',
  'TMP',
  'LANG',
  'TZ',
  'COLORTERM',
  'NO_COLOR',
  'FORCE_COLOR',
  'HTTP_PROXY',
  'HTTPS_PROXY',
  'ALL_PROXY',
  'NO_PROXY',
  'http_proxy',
  'https_proxy',
  'all_proxy',
  'no_proxy',
  'SSL_CERT_FILE',
  'SSL_CERT_DIR',
  'NODE_EXTRA_CA_CERTS',
  'XDG_CONFIG_HOME',
  'XDG_DATA_HOME',
  'XDG_CACHE_HOME',
  'XDG_RUNTIME_DIR',
  'DBUS_SESSION_BUS_ADDRESS',
  'DISPLAY',
  'WAYLAND_DISPLAY',
  'CI',
  'NODE_ENV',
  'TELOA_BROWSER_ACCEPTANCE',
  'TELOA_USAGE_STATS',
  'TELOA_MARKET_REMOTE',
  'TELOA_CREDENTIALS_STORE',
  'TELOA_CREDENTIALS_KEY_FILE',
  'CREDENTIALS_DIRECTORY',
  'TELOA_PLANNED_RESTART',
])

const BLOCKED_EXACT = new Set([
  'TELOA_CREDENTIALS_KEYRING',
  'TELOA_CREDENTIALS_KEY_DIR',
  'NODE_OPTIONS',
  'DSH_HOME',
  'TELOA_DSH_HOME',
  'DSH_PROFILE',
])

export type RuntimeEnvironmentLayout = Readonly<{
  programRoot: string
  dshHome: string
  runtimeRoot: string
  workspaceRoot: string
  profileName?: string
}>

/**
 * Assemble a minimal, sanitized environment for launching the local Solaris host.
 * Rejects ambient credential-shaped variables (`*_API_KEY`, `AWS_*`, `NODE_OPTIONS`, etc.)
 * while permitting `*_FILE` pointers and keychain IPC variables.
 */
export function runtimeEnvironment(
  layout: RuntimeEnvironmentLayout,
  sourceEnv: NodeJS.ProcessEnv = process.env,
): NodeJS.ProcessEnv {
  const out: NodeJS.ProcessEnv = {}
  for (const [key, value] of Object.entries(sourceEnv)) {
    if (value === undefined) continue
    if (BLOCKED_EXACT.has(key)) continue
    if (
      ALLOWED_EXACT.has(key) ||
      key.startsWith('LC_') ||
      (key.endsWith('_FILE') && /^[A-Z][A-Z0-9_]*_FILE$/.test(key))
    ) {
      out[key] = value
    }
  }

  const binDir = join(layout.programRoot, 'node_modules', '.bin')
  const basePath = sourceEnv.PATH ?? '/usr/local/bin:/usr/bin:/bin'
  out.PATH = `${binDir}:${basePath}`
  out.TELOA_PROJECT_ROOT = layout.programRoot
  out.TELOA_WORKSPACE_ROOT = layout.workspaceRoot
  out.TELOA_RUNTIME_ROOT = layout.runtimeRoot
  out.TELOA_SOLARIS_HOME = layout.dshHome
  out.TELOA_USAGE_STATS = sourceEnv.TELOA_USAGE_STATS ?? 'on'
  out.TELOA_MARKET_REMOTE = sourceEnv.TELOA_MARKET_REMOTE ?? 'on'
  return out
}
