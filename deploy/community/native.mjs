import { fork, spawn } from 'node:child_process'
import { randomBytes } from 'node:crypto'
import { once } from 'node:events'
import { access, readFile, realpath, rm, stat } from 'node:fs/promises'
import { createServer } from 'node:net'
import { hostname, userInfo } from 'node:os'
import { join } from 'node:path'
import { DatabaseSync } from 'node:sqlite'
import { setTimeout as delay } from 'node:timers/promises'
import { parseArgs } from 'node:util'
import { allowTeamPreparation } from './native-operator.mjs'
import { componentDigest, installedNativeComponents } from './release/components.mjs'
import {
  baseEnvironment,
  composeArgs,
  docker,
  nodeEntry,
  platformEntry,
  platformEnvironment,
  privateDirectory,
  provisionInfrastructure,
  readInstallation,
  repository,
  requireLocalDocker,
  statePath,
  teamNetwork,
  validInstallation,
  workerEntry,
  writePrivate,
} from './native-installation.mjs'

const { positionals, values } = parseArgs({
  allowPositionals: true,
  options: {
    state: { type: 'string', default: process.env.TELOA_NATIVE_STATE },
    team: { type: 'string' },
    workspace: { type: 'string', default: process.env.TELOA_NODE_WORKSPACE },
    host: { type: 'string', default: process.env.TELOA_BIND_ADDRESS ?? '127.0.0.1' },
    port: { type: 'string', default: process.env.TELOA_WEB_PORT ?? '3000' },
    'no-build': { type: 'boolean' },
  },
})
const state = statePath(values.state)
const wrapper = new URL('./native-child.mjs', import.meta.url)

async function freePort() {
  const server = createServer()
  server.listen(0, '127.0.0.1')
  await once(server, 'listening')
  const port = server.address().port
  await new Promise((done) => server.close(done))
  return port
}

async function installation() {
  try {
    return await readInstallation(state)
  } catch (e) {
    if (e.code !== 'ENOENT') throw e
  }
  const project = 'teloa-native-' + randomBytes(8).toString('hex')
  const settings = validInstallation({
    project,
    nodePort: await freePort(),
    teamImage: process.env.TELOA_NODE_IMAGE || project + '-node:community',
  })
  await writePrivate(join(state, 'installation.json'), JSON.stringify(settings))
  return settings
}

async function command(executable, args, options) {
  const child = spawn(executable, args, { cwd: repository, ...options })
  const [code, signal] = await once(child, 'exit')
  if (code !== 0) throw new Error('Could not complete ' + args[0] + ' (' + (signal ?? code) + ')')
}

async function start() {
  const workspace = await realpath(values.workspace ?? process.cwd())
  if (!(await stat(workspace)).isDirectory())
    throw new Error('Choose a project directory for the local assistant')
  const webPort = Number(values.port)
  if (!Number.isInteger(webPort) || webPort < 1 || webPort > 65535)
    throw new Error('Choose a web port between 1 and 65535')
  await privateDirectory(state)
  const lock = new DatabaseSync(join(state, 'launcher.sqlite'))
  try {
    lock.exec('BEGIN IMMEDIATE')
  } catch (e) {
    lock.close()
    if (e.errcode === 5)
      throw new Error('This native installation already has a running launcher', { cause: e })
    throw e
  }
  const stop = new AbortController(),
    signal = stop.signal
  const onStop = () => stop.abort()
  process.once('SIGTERM', onStop)
  process.once('SIGINT', onStop)
  const children = new Map()
  let project,
    infraStarted = false,
    restored = false,
    assistantStartup,
    failure
  function launch(name, entry, args, env) {
    const child = fork(wrapper, [entry, ...args], {
      cwd: repository,
      env,
      execArgv: [],
      stdio: ['ignore', 'inherit', 'inherit', 'ipc'],
    })
    const completed = new Promise((resolve) => {
      child.once('error', (error) => {
        if (!signal.aborted) {
          failure = error
          onStop()
        }
      })
      child.once('close', (code) => {
        children.delete(child)
        if (!signal.aborted) {
          if (name === 'assistant') console.error('本机助手已离线，请核对配对和 Node 日志。')
          else {
            failure = new Error(name + ' exited (' + code + ')')
            onStop()
          }
        }
        resolve()
      })
    })
    children.set(child, completed)
    return child
  }
  try {
    const { project: id, nodePort, teamImage } = await installation()
    project = id
    allowTeamPreparation(state, false)
    for (const name of ['platform', 'node']) await privateDirectory(join(state, name))
    if (!values['no-build'])
      await command(
        process.platform === 'win32' ? 'pnpm.cmd' : 'pnpm',
        ['build:community-native'],
        {
          env: baseEnvironment(),
          stdio: 'inherit',
          signal,
          shell: process.platform === 'win32',
        },
      )
    signal.throwIfAborted()
    const host = hostname(),
      account = userInfo().username
    console.log(
      '本机助手将在 ' +
        host +
        ' 使用系统账号 ' +
        account +
        '。它可读写该账号能访问的 Teloa 数据、配置和凭据主密钥，也能使用该账号的 Docker 权限。初始项目目录为 ' +
        workspace +
        '。',
    )
    await requireLocalDocker(signal)
    const network = await teamNetwork(project, signal)
    infraStarted = true
    const temporal = await provisionInfrastructure(project, state, signal)
    const platform = platformEnvironment(state)
    const publicFile = join(state, 'node', 'identity.json'),
      pairingFile = join(state, 'node', 'pairing.json')
    const node = {
      ...baseEnvironment(),
      TELOA_NODE_DATABASE: join(state, 'node', 'journal.sqlite'),
      TELOA_DSH_HOME: join(state, 'node', 'dsh'),
      TELOA_NODE_WORKSPACE: workspace,
      TELOA_NODE_KIND: 'computer',
      TELOA_NODE_PLATFORM_HOST: '1',
      TELOA_NODE_NAME: host,
      ...(process.env.TELOA_MODEL_KEY_ENV
        ? {
            TELOA_MODEL_KEY_ENV: process.env.TELOA_MODEL_KEY_ENV,
            [process.env.TELOA_MODEL_KEY_ENV]: process.env[process.env.TELOA_MODEL_KEY_ENV],
          }
        : {}),
      ...(process.env.TELOA_MODEL_KEY_FILE
        ? { TELOA_MODEL_KEY_FILE: process.env.TELOA_MODEL_KEY_FILE }
        : {}),
    }
    const identity = spawn(process.execPath, [nodeEntry, 'identity'], {
      cwd: repository,
      env: node,
      stdio: ['ignore', 'pipe', 'inherit'],
      signal,
    })
    const exited = once(identity, 'close')
    let publicIdentity = ''
    for await (const chunk of identity.stdout) publicIdentity += chunk
    if ((await exited)[0] !== 0 || typeof JSON.parse(publicIdentity).nodeKey !== 'string')
      throw new Error('Could not read the local Node identity')
    await writePrivate(publicFile, publicIdentity)
    // The service republishes the pairing from the current business database after checking revocation.
    await rm(pairingFile, { force: true })
    const platformChild = launch('platform', platformEntry, ['serve'], {
      ...platform,
      TELOA_NATIVE_STATE: state,
      TELOA_HOST: values.host,
      TELOA_PORT: String(webPort),
      TELOA_DEFAULT_NODE_PUBLIC_FILE: publicFile,
      TELOA_DEFAULT_NODE_PAIRING_FILE: pairingFile,
      TELOA_NODE_INGRESS_HOST: network.bind,
      TELOA_NODE_INGRESS_PORT: String(nodePort),
      ...(process.env.TELOA_PUBLIC_ORIGIN
        ? { TELOA_PUBLIC_ORIGIN: process.env.TELOA_PUBLIC_ORIGIN }
        : {}),
    })
    const [ready] = await once(platformChild, 'message', { signal })
    if (ready?.type !== 'teloa-platform-ready')
      throw new Error('Unexpected platform startup response')
    const endpoint = 'ws://' + network.target + ':' + nodePort + '/node/control'
    let release
    try {
      const pnpm = /^pnpm\/([\w.+-]+)\b/.exec(process.env.npm_config_user_agent ?? '')
      release = {
        digest: componentDigest(installedNativeComponents(repository)),
        launcher: pnpm
          ? { name: 'pnpm', version: pnpm[1] }
          : { name: 'node', version: process.versions.node },
      }
    } catch {
      console.warn('本次启动缺少完整的发行组件信息，无法核对这次安装的版本。')
    }
    await writePrivate(
      join(state, 'runtime.json'),
      JSON.stringify({ project, teamImage, endpoint, pid: process.pid, release }),
    )
    allowTeamPreparation(state, true)
    launch('worker', workerEntry, [], {
      ...baseEnvironment(),
      TELOA_DATABASE_URL_FILE: platform.TELOA_DATABASE_URL_FILE,
      TELOA_TEMPORAL_ADDRESS: temporal,
    })
    const local =
      'http://' +
      (values.host === '0.0.0.0'
        ? '127.0.0.1'
        : values.host === '::'
          ? '[::1]'
          : values.host.includes(':')
            ? '[' + values.host + ']'
            : values.host) +
      ':' +
      webPort
    console.log(
      '工作台 ' +
        local +
        '。首次登录可在另一个终端执行 pnpm community:setup-code，并使用相同的 --state 目录。',
    )
    async function connectAssistantWhenPaired() {
      for (;;) {
        signal.throwIfAborted()
        try {
          await access(pairingFile)
          break
        } catch (e) {
          if (e.code !== 'ENOENT') throw e
        }
        await delay(200, undefined, { signal })
      }
      signal.throwIfAborted()
      launch('assistant', nodeEntry, ['connect'], {
        ...node,
        TELOA_NODE_PAIRING: pairingFile,
        TELOA_NODE_ENDPOINT: local.replace(/^http:/, 'ws:') + '/node/control',
      })
    }
    assistantStartup = connectAssistantWhenPaired().catch((error) => {
      if (!signal.aborted) {
        failure = error
        onStop()
      }
    })
    let previous
    try {
      previous = JSON.parse(await readFile(join(state, 'running-teams.json'), 'utf8'))
    } catch (e) {
      if (e.code !== 'ENOENT') throw e
    }
    for (const team of previous ?? []) {
      try {
        await command(
          process.execPath,
          [
            join(repository, 'deploy/community/prepare-team-environment.mjs'),
            '--native',
            state,
            '--team',
            team,
          ],
          { stdio: ['ignore', 'ignore', 'inherit'], signal },
        )
      } catch {
        signal.throwIfAborted()
        console.error('团队环境未恢复，请核对原配对。', team)
      }
    }
    restored = true
    if (!signal.aborted) await once(signal, 'abort')
  } catch (e) {
    if (!signal.aborted) failure = e
  } finally {
    onStop()
    await assistantStartup
    try {
      if (project) allowTeamPreparation(state, false)
    } catch (e) {
      failure ??= e
    }
    const wait = [...children.values()]
    for (const child of children.keys()) child.kill('SIGTERM')
    const timer = setTimeout(() => {
      for (const child of children.keys()) child.kill('SIGKILL')
    }, 10000)
    try {
      await Promise.all(wait)
    } finally {
      clearTimeout(timer)
    }
    try {
      if (infraStarted) {
        const running = await docker([
          'ps',
          '--filter',
          'label=ai.teloa.project=' + project,
          '--filter',
          'label=ai.teloa.team',
          '--format',
          '{{.ID}} {{.Label "ai.teloa.team"}}',
        ])
        const teams = running
          .split('\n')
          .filter(Boolean)
          .map((line) => line.split(' '))
        if (restored)
          await writePrivate(
            join(state, 'running-teams.json'),
            JSON.stringify(teams.map(([, team]) => team)),
          )
        if (teams.length) await docker(['stop', '-t', '5', ...teams.map(([id]) => id)])
        await docker([...composeArgs(project), 'stop', '-t', '8', 'temporal', 'database'])
      }
    } finally {
      process.off('SIGINT', onStop)
      process.off('SIGTERM', onStop)
      try {
        if (project) await rm(join(state, 'runtime.json'), { force: true })
      } finally {
        lock.close()
      }
    }
  }
  if (failure) throw failure
}

try {
  if (positionals.length === 1 && positionals[0] === 'start') await start()
  else if (positionals.length === 1 && positionals[0] === 'prepare-voice') {
    await readInstallation(state)
    await command(
      process.execPath,
      [nodeEntry, 'prepare-voice', '--database', join(state, 'node', 'journal.sqlite')],
      {
        env: baseEnvironment(),
        stdio: 'inherit',
      },
    )
  } else if (
    positionals.length === 1 &&
    ['setup-code', 'register-team-skill-host'].includes(positionals[0])
  ) {
    const args = [platformEntry, positionals[0]]
    if (positionals[0] === 'register-team-skill-host') {
      if (!values.team) throw new Error('Pass the team UUID with --team')
      args.push('--team', values.team)
    }
    await readInstallation(state)
    await command(process.execPath, args, {
      env: platformEnvironment(state),
      stdio: 'inherit',
    })
  } else throw new Error('Use start, prepare-voice, setup-code or register-team-skill-host')
} catch (error) {
  console.error(error.message)
  process.exitCode = 1
}
