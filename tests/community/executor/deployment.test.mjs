import assert from 'node:assert/strict'
import { execFile } from 'node:child_process'
import { randomUUID } from 'node:crypto'
import { test } from 'node:test'
import { promisify } from 'node:util'
import { isolatedCompose, until } from '../compose-project.mjs'
import { releaseConfig, inventory } from '../../../deploy/community/recovery/volumes.mjs'

const exec = promisify(execFile)

test(
  'a prepared team container reads its registered executor through its private read-only volume',
  { timeout: 360000 },
  async (t) => {
    const { project, docker, compose, address } = isolatedCompose({
      platform: process.env.TELOA_PLATFORM_IMAGE,
      node: process.env.TELOA_NODE_IMAGE,
      worker: process.env.TELOA_WORKER_IMAGE,
    })
    const image = process.env.TELOA_EXECUTOR_IMAGE ?? 'teloa-executor:community'
    const service = project + '-executor'
    const storage = project + '-private-executor'
    const label = 'ai.teloa.project=' + project
    t.after(async () => {
      const containers = (await docker(['ps', '-aq', '--filter', 'label=' + label]))
        .split(/\s+/)
        .filter(Boolean)
      if (containers.length) await docker(['rm', '-f', ...containers])
      const volumes = (await docker(['volume', 'ls', '-q', '--filter', 'label=' + label]))
        .split(/\s+/)
        .filter(Boolean)
      if (volumes.length) await docker(['volume', 'rm', ...volumes])
      await compose(['down', '-v', '--remove-orphans'])
    })
    await compose(['up', '-d', '--no-build', '--pull', 'never'])
    const base = await address('platform', 3000)
    const admin = (args, input) =>
      compose(['exec', '-T', 'platform', 'node', 'lib/server.js', ...args], input)
    const setupCode = await admin(['setup-code'])
    const login = await fetch(base + '/api/session/initialize', {
      method: 'POST',
      headers: { 'content-type': 'application/json' },
      body: JSON.stringify({ setupCode, password: randomUUID() }),
    })
    assert.equal(login.status, 200)
    const cookie = login.headers.get('set-cookie').split(';')[0]
    await login.arrayBuffer()
    const get = (path) => fetch(base + path, { headers: { cookie } })
    const team = (await (await get('/api/session')).json()).workspace.generalTeamId
    const prepare = async (...flags) =>
      JSON.parse(
        (
          await exec(process.execPath, [
            'deploy/community/prepare-team-environment.mjs',
            '--team',
            team,
            '--project',
            project,
            ...flags,
          ])
        ).stdout,
      )
    const inspect = async (name) => JSON.parse(await docker(['inspect', name]))[0]
    const original = await prepare()
    const originalId = (await inspect(original.container)).Id
    assert.equal(original.executorVolume, undefined)
    await assert.rejects(prepare('--executor-ipc'), /existing team container must be recreated/)
    assert.equal((await inspect(original.container)).Id, originalId)
    await docker([
      'exec',
      originalId,
      'node',
      '-e',
      "require('node:fs').writeFileSync('/work/example.txt','prepared')",
    ])
    await docker(['stop', originalId])
    await docker(['rm', originalId])
    const setup = await prepare('--executor-ipc')
    assert.deepEqual(await prepare(), setup)
    assert.equal(setup.nodeId, original.nodeId)
    assert.equal(setup.environmentId, original.environmentId)
    assert.equal(await docker(['exec', setup.container, 'cat', '/work/example.txt']), 'prepared')
    const node = await inspect(setup.container)
    const ipc = '/run/teloa/executor'
    const state = '/var/lib/teloa/executor'
    assert.deepEqual(
      node.Mounts.filter((m) => m.Type !== 'tmpfs')
        .map((m) => [m.Destination, m.RW])
        .sort(),
      [
        [ipc, false],
        ['/var/lib/teloa/node', true],
        ['/work', true],
      ].sort(),
    )
    assert.equal(node.Mounts.find((m) => m.Destination === ipc).Name, setup.executorVolume)
    const recovery = inventory(project, releaseConfig().base)
    assert.ok(recovery.some((v) => v.role === 'team-' + team + '-state'))
    assert.ok(recovery.some((v) => v.role === 'team-' + team + '-work'))
    assert.ok(!recovery.some((v) => v.role.endsWith('executor-ipc')))

    // Private state belongs only to the operator, outside the standard team volume inventory.
    await docker(['volume', 'create', '--label', 'ai.teloa.executor-test=' + project, storage])
    t.after(() => docker(['volume', 'rm', storage]))
    const isolated = [
      '--rm',
      '--pull',
      'never',
      '--network',
      'none',
      '--read-only',
      '--cap-drop',
      'ALL',
      '--security-opt',
      'no-new-privileges:true',
      '--mount',
      'type=volume,source=' + storage + ',target=' + state,
    ]
    const identity = async () =>
      JSON.parse(await docker(['run', ...isolated, image, 'identity', '--state', state]))
    const { executorKey } = await identity()
    const pin = await admin(
      ['register-team-skill-host', '--team', team],
      JSON.stringify({ nodeId: setup.nodeId, executorKey, previousRevision: 0 }),
    )
    const status = () => get('/api/teams/' + team + '/skill-host/status')
    const dockerSocket = '/var/run/docker.sock'
    const engineMount = [
      '--mount',
      'type=bind,source=' + dockerSocket + ',target=' + dockerSocket + ',readonly',
    ]
    for (const mode of ['receipts-only', 'scripts']) {
      const engine = []
      if (mode === 'scripts') {
        const gid = await docker([
          'run',
          ...isolated,
          ...engineMount,
          '--entrypoint',
          'stat',
          image,
          '-c',
          '%g',
          dockerSocket,
        ])
        assert.match(gid, /^\d+$/)
        engine.push(...engineMount, '--group-add', gid)
      }
      const run = docker(
        [
          'run',
          '-i',
          '--name',
          service,
          '--label',
          label,
          ...isolated,
          ...engine,
          '--mount',
          'type=volume,source=' + setup.executorVolume + ',target=' + ipc,
          image,
          mode === 'scripts' ? 'serve-scripts' : 'serve-receipts',
          '--state',
          state,
          '--socket-dir',
          ipc,
        ],
        pin,
      )
      const exited = run.then(() => {
        throw Error('Executor exited before the signed status arrived')
      })
      const observation = await Promise.race([
        exited,
        until(
          async () => {
            const response = await status()
            const body = await response.json()
            return response.ok ? body.observation : null
          },
          (value) => value?.mode === mode,
          'registered executor signed its ' + mode + ' status',
          90000,
        ),
      ])
      if (mode === 'scripts') assert.ok(Number.isFinite(Date.parse(observation.isolationCheckedAt)))
      const host = await inspect(service)
      assert.equal(host.HostConfig.NetworkMode, 'none')
      assert.equal(host.Config.User, 'node')
      assert.equal(
        host.Mounts.some((m) => m.Destination === dockerSocket),
        mode === 'scripts',
      )
      await docker(['stop', service])
      await run
    }
    const stopped = await status()
    assert.ok(!stopped.ok)
    assert.equal((await stopped.json()).error, 'team_skill_host_unavailable')
    assert.deepEqual(await identity(), { executorKey })
  },
)
