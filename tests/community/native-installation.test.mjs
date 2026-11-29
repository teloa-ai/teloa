import { openTeamPage } from './team-directory-actions.mjs'
import assert from 'node:assert/strict'
import { execFile, spawn } from 'node:child_process'
import { randomUUID } from 'node:crypto'
import { once } from 'node:events'
import { mkdir, mkdtemp, readFile, realpath, rm, stat, writeFile } from 'node:fs/promises'
import { createServer } from 'node:http'
import { hostname, tmpdir, userInfo } from 'node:os'
import { join } from 'node:path'
import { DatabaseSync } from 'node:sqlite'
import { test } from 'node:test'
import { promisify } from 'node:util'
import { firefox } from 'playwright'
import { composeArgs } from '../../deploy/community/native-installation.mjs'
import { configurePlatformModel } from './auxiliary-fixture.mjs'
import { recordTeam } from './business-fixture.mjs'
import { until } from './compose-project.mjs'
import { terminalClient } from './terminal-client.mjs'
import { readRelease, verifyRelease } from './release-versions.mjs'

const run = promisify(execFile)
const docker = async (args) => (await run('docker', args)).stdout.trim()
// A fresh installation builds its first team image under the launcher's 20-minute build timeout.
const firstImageBuild = process.env.TELOA_NODE_IMAGE ? 0 : 20 * 60_000
const firstSourceBuild = 5 * 60_000

test(
  'native pnpm starts the host assistant, restores paired teams and retains its original database and Node identity',
  { timeout: 5 * 60_000 + firstImageBuild + firstSourceBuild },
  async (t) => {
    const root = await realpath(await mkdtemp(join(tmpdir(), 'teloa-native-test-')))
    const state = join(root, "owner's state"),
      workspace = join(root, 'project')
    await mkdir(workspace)
    await writeFile(join(workspace, 'native-marker.txt'), 'only this host project')
    const listener = createServer()
    listener.listen(0, '127.0.0.1')
    await once(listener, 'listening')
    const webPort = listener.address().port
    await new Promise((done) => listener.close(done))
    const base = 'http://127.0.0.1:' + webPort
    const env = Object.fromEntries(
      Object.entries(process.env).filter(([k]) => !/^(TELOA_|DEEPSEEK_API_KEY|COMPOSE_)/.test(k)),
    )
    if (process.env.TELOA_NODE_IMAGE) env.TELOA_NODE_IMAGE = process.env.TELOA_NODE_IMAGE
    let active,
      project,
      cookie = '',
      logs = ''
    async function launch(build = false) {
      logs = ''
      const child = spawn(
        'pnpm',
        [
          'community:start',
          ...(build ? [] : ['--no-build']),
          '--state',
          state,
          '--workspace',
          workspace,
          '--port',
          String(webPort),
        ],
        { env, stdio: ['ignore', 'pipe', 'pipe'], detached: process.platform !== 'win32' },
      )
      child.stdout.on('data', (s) => {
        logs = (logs + s).slice(-12000)
      })
      child.stderr.on('data', (s) => {
        logs = (logs + s).slice(-12000)
      })
      const exited = once(child, 'close')
      active = { child, exited }
      const waitForOutput = (marker, label, timeout) =>
        until(
          () => {
            if (child.exitCode !== null || child.signalCode)
              throw new Error('Native startup failed: ' + logs)
            return logs.includes(marker)
          },
          Boolean,
          label,
          timeout,
        )
      if (build) {
        const started = Date.now()
        await waitForOutput(
          '本机助手将在 ' + hostname(),
          'native source build from pnpm',
          firstSourceBuild,
        )
        t.diagnostic('Native source build completed after ' + (Date.now() - started) + ' ms')
      }
      await waitForOutput('工作台 ' + base, 'native workbench from pnpm', 125000)
      const runtime = JSON.parse(await readFile(join(state, 'runtime.json'), 'utf8'))
      active.pid = runtime.pid
      project = runtime.project
      return runtime
    }
    async function stop() {
      if (!active) return
      const { child, exited, pid } = active
      if (child.exitCode === null && !child.signalCode) {
        if (pid) process.kill(pid, 'SIGTERM')
        else if (process.platform !== 'win32') process.kill(-child.pid, 'SIGINT')
        else child.kill()
      }
      const [code] = await exited
      active = undefined
      return code
    }
    t.after(async () => {
      try {
        await stop()
      } finally {
        const saved = await readFile(join(state, 'installation.json'), 'utf8')
          .then(JSON.parse)
          .catch(() => ({}))
        project ??= saved.project
        if (project && /^teloa-native-[0-9a-f]{16}$/.test(project)) {
          const filter = 'label=ai.teloa.project=' + project
          const matching = async (args) => (await docker(args)).split(/\s+/).filter(Boolean)
          const containers = await matching(['ps', '-aq', '--filter', filter])
          if (containers.length) await docker(['rm', '-f', ...containers])
          const volumes = await matching(['volume', 'ls', '-q', '--filter', filter])
          if (volumes.length) await docker(['volume', 'rm', ...volumes])
          await docker([...composeArgs(project), 'down', '--volumes', '--remove-orphans'])
          const networks = await matching(['network', 'ls', '-q', '--filter', filter])
          if (networks.length) await docker(['network', 'rm', ...networks])
          const tag = project + '-node:community'
          if (await docker(['image', 'ls', '-q', tag]))
            await docker(['image', 'rm', '--no-prune', tag])
        }
        await rm(root, { recursive: true, force: true })
      }
    })
    async function api(method, path, body, session = cookie) {
      return fetch(base + path, {
        method,
        headers: { cookie: session, 'content-type': 'application/json' },
        body: body === undefined ? undefined : JSON.stringify(body),
      })
    }
    async function json(method, path, body) {
      const r = await api(method, path, body)
      assert.ok(r.ok, path + ': ' + r.status)
      if (r.headers.has('set-cookie')) cookie = r.headers.get('set-cookie').split(';')[0]
      return r.json()
    }
    const runtime = await launch(true)
    assert.match(logs, /Teloa 数据、配置和凭据主密钥/)
    assert.ok(logs.indexOf('本机助手将在 ' + hostname()) < logs.indexOf('工作台 ' + base))
    assert.ok(logs.includes('系统账号 ' + userInfo().username))
    const noSecondLauncher = run(
      process.execPath,
      ['deploy/community/native.mjs', 'start', '--state', state, '--no-build'],
      { env },
    )
    await assert.rejects(noSecondLauncher, /already has a running launcher/)
    const proof = (
      await run('pnpm', ['--silent', 'community:setup-code', '--state', state], { env })
    ).stdout.trim()
    const password = 'one synthetic local owner ' + randomUUID()
    await json('POST', '/api/session/initialize', { setupCode: proof, password })
    const { market } = await json('GET', '/api/catalog/teams')
    const bundled = JSON.parse(
      await readFile(new URL('../../team-packages/market-directory.json', import.meta.url), 'utf8'),
    )
    assert.equal(market.entries.length, bundled.entries.length)
    assert.ok(market.entries.some((entry) => entry.compatibility === 'browse-only'))
    const allNodes = () => json('GET', '/api/nodes').then((r) => r.nodes.filter((n) => n.online))
    const [initial] = await until(
      allNodes,
      (rows) => rows.length === 1,
      'the native assistant online',
    )
    await verifyRelease({
      args: ['--native', state],
      mode: 'native',
      base,
      get: (path) => json('GET', path),
      evidence: process.env.TELOA_TEST_RELEASE_EVIDENCE,
    })
    const wrongRelease = join(root, 'different build')
    await mkdir(wrongRelease)
    await writeFile(
      join(wrongRelease, 'installation.json'),
      await readFile(join(state, 'installation.json')),
    )
    await writeFile(
      join(wrongRelease, 'runtime.json'),
      JSON.stringify({ ...runtime, release: { ...runtime.release, digest: '0'.repeat(64) } }),
    )
    await assert.rejects(
      readRelease(['--native', wrongRelease]),
      /differ from the native startup receipt/,
    )
    const conversation = await json('POST', '/conversations/assistant', {}),
      parent = '/conversations/' + conversation.id
    const place = await until(
      () => json('GET', parent + '/context'),
      (p) => p.environments.some((e) => e.profile),
      'host account and project',
    )
    const profile = place.environments.find((e) => e.id === place.environmentId).profile
    assert.deepEqual(
      [profile.kind, profile.platformHost, profile.account, profile.name, profile.directory],
      ['computer', true, userInfo().username, hostname(), workspace],
    )
    assert.equal((await stat(join(state, 'platform', 'business-url'))).mode & 0o077, 0)
    assert.equal((await stat(join(state, 'node', 'pairing.json'))).mode & 0o077, 0)
    const { nodePort } = JSON.parse(await readFile(join(state, 'installation.json'), 'utf8'))
    const nodeHost = new URL(runtime.endpoint).hostname
    const ingress =
      'http://' + (nodeHost === 'host.docker.internal' ? '127.0.0.1' : nodeHost) + ':' + nodePort
    for (const path of ['/', '/api/session', '/node/../api/session', '/conversations/assistant'])
      assert.equal((await fetch(ingress + path)).status, 404)
    const tc = await terminalClient({ base, api }, parent, cookie)
    const tab = await tc.open(place.environmentId, place.revision),
      terminal = await tc.attach(tab.id)
    try {
      await terminal.message('ready')
      terminal.credit(65536)
      terminal.write(
        'printf \'native-owner=%s file=%s\\n\' "$(id -u)" "$(cat native-marker.txt)"\r',
      )
      await until(
        terminal.output,
        (s) => s.includes('native-owner=' + process.getuid() + ' file=only this host project'),
        'actual host PTY',
      )
    } finally {
      terminal.close()
      await tc.request('DELETE', '/' + tab.id)
    }
    const seen = []
    const model = createServer(async (req, res) => {
      const chunks = []
      for await (const x of req) chunks.push(x)
      const body = JSON.parse(Buffer.concat(chunks).toString())
      if (!body.stream) {
        res.writeHead(200, { 'content-type': 'application/json' })
        res.end(
          JSON.stringify({
            model: 'fixture',
            choices: [{ message: { content: 'Synthetic project' } }],
          }),
        )
        return
      }
      seen.push(JSON.stringify(body.messages).includes(workspace))
      const delta = {
        role: 'assistant',
        content: 'Native assistant received the selected project.',
      }
      res.writeHead(200, { 'content-type': 'text/event-stream' })
      const event = (choices) =>
        res.write(
          'data: ' +
            JSON.stringify({
              id: 'native-test',
              object: 'chat.completion.chunk',
              created: 1,
              model: 'fixture',
              choices,
            }) +
            '\n\n',
        )
      event([{ index: 0, delta, finish_reason: null }])
      event([{ index: 0, delta: {}, finish_reason: 'stop' }])
      res.end('data: [DONE]\n\n')
    })
    model.listen(0, '127.0.0.1')
    await once(model, 'listening')
    t.after(async () => {
      model.closeAllConnections()
      await new Promise((done) => model.close(done))
    })
    await configurePlatformModel(json, 'http://127.0.0.1:' + model.address().port + '/v1')
    const accepted = await json('POST', parent + '/messages', {
      requestId: randomUUID(),
      text: 'Confirm the selected project directory.',
      contextRevision: place.revision,
    })
    const result = await until(
      () => json('GET', '/executions/' + accepted.executionId),
      (r) => ['failed', 'completed'].includes(r.state),
      'fixed DSH on the host',
    )
    assert.equal(result.state, 'completed', result.reason)
    assert.deepEqual(seen, [true], 'the actual DSH request includes the selected host directory')
    const teams = [await recordTeam(json, 'Native team A'), await recordTeam(json, 'Native team B')]
    const browser = await firefox.launch()
    try {
      const context = await browser.newContext({ locale: 'zh-CN' })
      await context.addCookies([
        { name: 'teloa_session', value: cookie.slice('teloa_session='.length), url: base },
      ])
      const page = await context.newPage()
      await page.goto(base)
      await openTeamPage(page, teams[0].id, 'staff')
      const details = page
        .locator('details')
        .filter({ has: page.locator('summary', { hasText: '准备团队容器' }) })
      await details.locator('summary').click()
      assert.equal(
        await details.locator('code').innerText(),
        'pnpm community:team-environment --team ' +
          teams[0].id +
          " --native '" +
          state.replaceAll("'", "'\\''") +
          "'",
      )
    } finally {
      await browser.close()
    }
    const teamEnv = async (team, ...flags) =>
      JSON.parse(
        (
          await run(
            process.execPath,
            [
              'deploy/community/prepare-team-environment.mjs',
              '--native',
              state,
              '--team',
              team.id,
              ...flags,
            ],
            { env },
          )
        ).stdout,
      )
    const exampleSource = (await json('GET', '/api/team-examples')).examples[0].package
    const example = await json('POST', '/api/team-examples', {
      requestId: randomUUID(),
      package: exampleSource,
    })
    await assert.rejects(teamEnv({ id: example.teamId }), /formal_team_required/)
    assert.equal(
      await docker(['volume', 'ls', '-q', '--filter', 'label=ai.teloa.team=' + example.teamId]),
      '',
    )
    const preparing = Date.now()
    const environments = await Promise.all([teamEnv(teams[0], '--executor-ipc'), teamEnv(teams[1])])
    t.diagnostic(`Prepared both team environments in ${Date.now() - preparing} ms`)
    assert.equal(new Set(environments.map((e) => e.environmentId)).size, 2)
    const executorIdentity = await run(process.execPath, [
      'packages/teloa/tool-executor/lib/server.js',
      'identity',
      '--state',
      join(root, 'executor-state'),
    ])
    const { executorKey } = JSON.parse(executorIdentity.stdout)
    const registration = run(
      process.execPath,
      [
        'deploy/community/native.mjs',
        'register-team-skill-host',
        '--state',
        state,
        '--team',
        teams[0].id,
      ],
      { env },
    )
    registration.child.stdin.end(
      JSON.stringify({ nodeId: environments[0].nodeId, executorKey, previousRevision: 0 }),
    )
    const pin = JSON.parse((await registration).stdout)
    assert.equal(pin.binding.nodeId, environments[0].nodeId)
    assert.equal(pin.binding.teamId, teams[0].id)
    assert.equal(pin.executorKey, executorKey)
    const online = await until(
      allNodes,
      (n) => n.length === 3,
      'two container Nodes and host assistant',
    )
    const folderPath = '/work/sample-project'
    const folderLists = environments.map(
      (e) => '/api/environments/' + e.environmentId + '/project-folders',
    )
    const favorites = []
    for (const [i, e] of environments.entries()) {
      const [info] = JSON.parse(await docker(['inspect', e.container]))
      const ipc = info.Mounts.filter((m) => m.Destination === '/run/teloa/executor')
      assert.deepEqual(
        ipc.map((m) => [m.Name, m.RW]),
        i === 0 ? [[e.executorVolume, false]] : [],
      )
      assert.equal(info.Config.User, '0:0')
      assert.deepEqual(Object.keys(info.NetworkSettings.Networks), [project + '-teams'])
      assert.ok(!info.Mounts.some((m) => m.Type === 'bind'))
      assert.ok(!info.Config.Env.some((v) => v.startsWith('TELOA_DATABASE')))
      await docker([
        'exec',
        '--user',
        'node',
        e.container,
        'node',
        '-e',
        [
          "const fs = require('node:fs')",
          'const [marker, directory] = process.argv.slice(1)',
          'fs.mkdirSync(directory)',
          "fs.writeFileSync(directory + '/marker.txt', marker)",
          "fs.writeFileSync('/work/native-marker.txt', marker)",
        ].join('\n'),
        'team ' + i,
        folderPath,
      ])
      assert.deepEqual(await json('GET', folderLists[i]), { revision: 0, folders: [] })
      favorites.push(
        await json('POST', folderLists[i] + '/changes', {
          requestId: randomUUID(),
          expectedRevision: 0,
          change: { kind: 'add', path: folderPath },
        }),
      )
    }
    assert.notEqual(favorites[0].id, favorites[1].id)
    const remove = (favorite) => ({
      requestId: randomUUID(),
      expectedRevision: favorite.revision,
      change: { kind: 'remove', id: favorite.id, confirmed: true },
    })
    assert.equal((await api('POST', folderLists[1] + '/changes', remove(favorites[0]))).status, 404)
    assert.equal(
      await readFile(join(workspace, 'native-marker.txt'), 'utf8'),
      'only this host project',
    )
    assert.equal(await stop(), 0)
    await assert.rejects(
      readRelease(['--native', state]),
      /runtime.json|Start the selected native installation/,
    )
    await assert.rejects(teamEnv(teams[0]), /Start this native installation/)
    assert.equal(await docker(['ps', '-q', '--filter', 'label=ai.teloa.project=' + project]), '')
    const imageLock = new DatabaseSync(join(state, 'team-image.sqlite'))
    try {
      imageLock.exec('BEGIN IMMEDIATE')
      const resumed = await launch()
      assert.equal(resumed.endpoint, runtime.endpoint)
      cookie = ''
      await json('POST', '/api/session/login', { password })
      const ready = await until(
        allNodes,
        (nodes) => nodes.some((n) => n.nodeId === initial.nodeId),
        'private assistant while team image preparation is waiting',
      )
      assert.deepEqual(
        ready.map((n) => n.nodeId),
        [initial.nodeId],
      )
    } finally {
      imageLock.close()
    }
    const peers = await until(
      allNodes,
      (nodes) => nodes.length === 3,
      'original Nodes after restart',
    )
    assert.deepEqual(peers.map((n) => n.nodeId).sort(), online.map((n) => n.nodeId).sort())
    assert.ok(peers.some((n) => n.nodeId === initial.nodeId))
    assert.ok(
      (await json('GET', parent + '/messages')).messages.some(
        (m) => m.body === 'Native assistant received the selected project.',
      ),
    )
    for (const [i, e] of environments.entries()) {
      const { folders } = await json('GET', folderLists[i])
      assert.deepEqual(
        folders.map(({ id, path }) => ({ id, path })),
        [{ id: favorites[i].id, path: folderPath }],
      )
      assert.equal(
        await docker(['exec', '--user', 'node', e.container, 'cat', '/work/native-marker.txt']),
        'team ' + i,
      )
    }
    await json('POST', folderLists[0] + '/changes', remove(favorites[0]))
    assert.deepEqual((await json('GET', folderLists[0])).folders, [])
    assert.deepEqual(
      (await json('GET', folderLists[1])).folders.map((f) => f.id),
      [favorites[1].id],
    )
    for (const [i, e] of environments.entries()) {
      const query = new URLSearchParams({ path: folderPath + '/marker.txt', exactPath: '1' })
      const file = await api('GET', '/api/environments/' + e.environmentId + '/file?' + query)
      assert.equal(file.status, 200)
      assert.equal(await file.text(), 'team ' + i)
    }
  },
)
