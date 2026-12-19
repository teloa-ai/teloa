import { spawn } from 'node:child_process'
import { existsSync } from 'node:fs'
import { lstat, mkdir, readFile, realpath } from 'node:fs/promises'
import { createServer } from 'node:net'
import { dirname, isAbsolute, relative, resolve } from 'node:path'
import { fileURLToPath } from 'node:url'
import { stripCredentialEnv, warnRemoved } from './lib/credential-env.mjs'
import { findStartupUrl, guardTeloaReadiness } from './核对宿主就绪.mjs'

const projectRoot = resolve(dirname(fileURLToPath(import.meta.url)), '..')
const args = process.argv.slice(2)

if (args.includes('--version')) {
  const pkg = JSON.parse(await readFile(resolve(projectRoot, 'packages/cli/package.json'), 'utf8'))
  process.stdout.write(`${pkg.version}\n`)
  process.exit(0)
}

function isInside(parent, candidate) {
  const rel = relative(parent, candidate)
  return rel === '' || (!rel.startsWith('..') && !isAbsolute(rel))
}

async function resolveSafePath(target) {
  const abs = resolve(target)
  let current = abs
  const suffix = []
  while (true) {
    try {
      const real = await realpath(current)
      return suffix.length ? resolve(real, ...suffix.reverse()) : real
    } catch {
      const parent = dirname(current)
      if (parent === current) return abs
      suffix.push(current.slice(parent.length + (parent.endsWith('/') ? 0 : 1)))
      current = parent
    }
  }
}

async function validateWorkspaceRoot(workspacePath) {
  const repoReal = await realpath(projectRoot)
  const runtimeDir = resolve(repoReal, '.runtime')
  const candidate = await resolveSafePath(workspacePath)
  const badWorkspace = () => {
    process.stderr.write(
      '工作区不能落在本程序所在目录及其上级，也不能落在该目录内运行目录之外的位置；请改用专用工作区后重新启动。\n',
    )
    process.exit(1)
  }
  // Reject repo root itself or any ancestor of repo root
  if (candidate === repoReal || isInside(candidate, repoReal)) badWorkspace()
  // Reject runtime dir itself or anything inside repo root outside .runtime/<subdir>
  if (isInside(repoReal, candidate)) {
    if (candidate === runtimeDir || !isInside(runtimeDir, candidate)) badWorkspace()
  }
}

async function resolveStubHost(spec) {
  const repoReal = await realpath(projectRoot)
  const testsReal = resolve(repoReal, 'tests')
  const raw = resolve(projectRoot, spec)
  try {
    const info = await lstat(raw)
    if (!info.isFile() && !info.isSymbolicLink()) throw Error('not file')
    const real = await realpath(raw)
    if (!isInside(testsReal, real) || !real.endsWith('.mjs')) throw Error('outside tests')
    return real
  } catch {
    process.stderr.write('桩宿主只能是本仓库 tests 目录下的 .mjs 脚本。\n')
    process.exit(1)
  }
}

async function checkPortAvailable(host, port) {
  await new Promise((done, fail) => {
    const probe = createServer()
    probe.once('error', fail)
    probe.listen(port, host, () => probe.close(err => (err ? fail(err) : done())))
  })
}

const host = process.env.TELOA_HOST || '127.0.0.1'
const port = Number(process.env.TELOA_PORT || process.env.TELOA_DSH_PORT || '3100')
const runtimeRoot = resolve(projectRoot, process.env.TELOA_RUNTIME_ROOT || '.runtime/teloa')
const workspaceRoot = resolve(
  projectRoot,
  process.env.TELOA_WORKSPACE_ROOT || resolve(runtimeRoot, 'workspace'),
)
const solarisHome = resolve(
  projectRoot,
  process.env.TELOA_SOLARIS_HOME || process.env.TELOA_CREDENTIALS_HOME || '.runtime/solaris',
)

const stubSpec = process.env.TELOA_SOLARIS_STUB_HOST || process.env.TELOA_DSH_STUB_HOST
const entryScript = stubSpec
  ? await resolveStubHost(stubSpec)
  : resolve(projectRoot, 'packages/harness-solaris/lib/cli-host.js')

await validateWorkspaceRoot(workspaceRoot)

try {
  await checkPortAvailable(host, port)
} catch {
  process.stderr.write(`端口 ${port} 不可用；未停止其他服务。\n`)
  process.exit(1)
}

await Promise.all([
  mkdir(runtimeRoot, { recursive: true, mode: 0o700 }),
  mkdir(workspaceRoot, { recursive: true, mode: 0o700 }),
  mkdir(solarisHome, { recursive: true, mode: 0o700 }),
])

const stripped = stripCredentialEnv(process.env, {
  acceptance: process.env.TELOA_BROWSER_ACCEPTANCE === '1',
})
warnRemoved(stripped.removed, [])

const dbConfig = process.env.TELOA_DB_CONFIG || resolve(runtimeRoot, 'database.json')
const childEnv = {
  ...stripped.env,
  TELOA_HOST: host,
  TELOA_PORT: String(port),
  TELOA_DSH_PORT: String(port),
  TELOA_RUNTIME_ROOT: runtimeRoot,
  TELOA_WORKSPACE_ROOT: workspaceRoot,
  TELOA_SOLARIS_HOME: solarisHome,
  ...(process.env.TELOA_DB_CONFIG || existsSync(dbConfig) ? { TELOA_DB_CONFIG: dbConfig } : {}),
}

const child = spawn(process.execPath, [entryScript, ...args], {
  cwd: workspaceRoot,
  env: childEnv,
  stdio: ['inherit', 'pipe', 'pipe'],
})

let cancelled = false
let resolveUrl
let rejectUrl
let urlSettled = false
const startupUrl = new Promise((res, rej) => {
  resolveUrl = value => {
    if (!urlSettled) {
      urlSettled = true
      res(value)
    }
  }
  rejectUrl = error => {
    if (!urlSettled) {
      urlSettled = true
      rej(error)
    }
  }
})

const expectedHost = `${host}:${port}`
let stdoutBuffer = ''
child.stdout.setEncoding('utf8')
child.stdout.on('data', chunk => {
  process.stdout.write(chunk)
  stdoutBuffer += chunk
  const lines = stdoutBuffer.split('\n')
  stdoutBuffer = lines.pop() ?? ''
  for (const line of lines) {
    const found = findStartupUrl(line, expectedHost)
    if (found) resolveUrl(found)
  }
})
child.stderr.on('data', chunk => {
  process.stderr.write(chunk)
})

const startupTimeout = setTimeout(() => {
  rejectUrl(Error('宿主在 120 秒内没有打印启动地址。'))
}, 120_000)
startupTimeout.unref?.()

const childExited = new Promise(done => {
  child.once('exit', (code, signal) => {
    clearTimeout(startupTimeout)
    if (stdoutBuffer) {
      const found = findStartupUrl(stdoutBuffer, expectedHost)
      if (found) resolveUrl(found)
    }
    rejectUrl(Error('宿主在打印启动地址前已退出。'))
    done({ code, signal })
  })
  child.once('error', error => {
    clearTimeout(startupTimeout)
    rejectUrl(error)
    done({ code: 1, signal: null })
  })
})

for (const sig of ['SIGINT', 'SIGTERM']) {
  process.on(sig, () => {
    cancelled = true
    child.kill(sig)
  })
}

const readinessPromise = guardTeloaReadiness({
  child,
  startupUrl,
  ...(stubSpec ? { mountTimeout: 1_500 } : {}),
  report: message => {
    if (!cancelled) process.stderr.write(`${message}\n`)
  },
})

const [readinessCode, exitInfo] = await Promise.all([readinessPromise, childExited])
if (cancelled) {
  process.exitCode = 0
} else if (readinessCode !== 0) {
  process.exitCode = readinessCode
} else {
  process.exitCode = exitInfo.code ?? (exitInfo.signal ? 1 : 0)
}
