import assert from 'node:assert/strict'
import { execFile, execFileSync } from 'node:child_process'
import { generateKeyPairSync } from 'node:crypto'
import { join } from 'node:path'
import test from 'node:test'
import { publicIdentity } from '../../packages/teloa/protocol/lib/node/index.js'
import { registerTeamSkillHost } from '../../packages/teloa/platform/lib/domains/nodes/index.js'
import { inventoryPackage, recordTeam } from './business-fixture.mjs'
import { protocolFixture } from './protocol-fixture.mjs'

const newPublicKey = () => publicIdentity(generateKeyPairSync('ed25519').publicKey)
test(
  'the operator pins an independent executor to one team environment and reconciles a lost registration',
  { timeout: 90000 },
  async (t) => {
    const f = await protocolFixture(t)
    const team = await recordTeam(f.json, '合成盘点组', inventoryPackage())
    const other = await recordTeam(f.json, '合成复核组', inventoryPackage())
    const paired = await f.json('POST', '/api/nodes', { nodeKey: newPublicKey(), teamId: team.id })
    const alternate = await f.json('POST', '/api/nodes', {
      nodeKey: newPublicKey(),
      teamId: team.id,
    })
    const identify = () =>
      JSON.parse(
        execFileSync(
          process.execPath,
          [
            'packages/teloa/tool-executor/lib/server.js',
            'identity',
            '--state',
            join(f.dir, 'executor'),
          ],
          { encoding: 'utf8' },
        ),
      )
    const identity = identify()
    assert.deepEqual(Object.keys(identity), ['executorKey'])
    assert.deepEqual(identify(), identity)
    const { nodeId } = paired.binding
    const change = { nodeId, ...identity, previousRevision: 0 }
    assert.equal((await f.ctx.nodes.registry.deploymentEnvironment(team.id)).skillHost, undefined)
    assert.equal(
      (await f.api('POST', '/api/nodes', { nodeKey: paired.nodeKey, teamId: team.id, ...identity }))
        .status,
      400,
    )
    // The trusted CLI and the live platform share the business database, with no network enrollment by the Node.
    const confirmed = await new Promise((resolve, reject) => {
      const child = execFile(
        process.execPath,
        ['packages/teloa/platform/lib/server.js', 'register-team-skill-host', '--team', team.id],
        {
          env: {
            PATH: process.env.PATH,
            TELOA_DATABASE_URL: f.ctx.database.pool.options.connectionString,
            TELOA_MASTER_KEY_FILE: join(f.dir, 'credential-master.key'),
            TELOA_CONTENT_DIR: join(f.dir, 'sealed'),
          },
          timeout: 30_000,
        },
        (error, stdout) => (error ? reject(error) : resolve(JSON.parse(stdout))),
      )
      child.stdin.end(JSON.stringify(change))
    })
    assert.deepEqual(confirmed, {
      binding: paired.binding,
      platformKey: paired.platformKey,
      ...identity,
      revision: 1,
    })
    const register = (input, target = team.id) =>
      registerTeamSkillHost(f.ctx.database, target, input)
    assert.deepEqual(await register(change), confirmed)
    assert.deepEqual((await f.ctx.nodes.registry.deploymentEnvironment(team.id)).skillHost, {
      nodeId,
      ...identity,
      revision: 1,
    })
    await assert.rejects(register(change, other.id), { status: 404 })
    await assert.rejects(register({ ...change, nodeId: alternate.binding.nodeId }), { status: 404 })
    await assert.rejects(register({ ...change, nodeId: f.pairing.binding.nodeId }), { status: 404 })
    for (const executorKey of [
      paired.nodeKey,
      alternate.nodeKey,
      f.pairing.nodeKey,
      paired.platformKey,
    ])
      await assert.rejects(register({ ...change, executorKey, previousRevision: 1 }), {
        status: 409,
      })
    const decisions = await Promise.allSettled(
      [newPublicKey(), newPublicKey()].map((executorKey) =>
        register({ nodeId, executorKey, previousRevision: 1 }),
      ),
    )
    assert.equal(decisions.filter((item) => item.status === 'fulfilled').length, 1)
    assert.equal(decisions.find((item) => item.status === 'rejected').reason.status, 409)
    assert.equal((await register({ nodeId, executorKey: null, previousRevision: 2 })).revision, 3)
    await assert.rejects(register(change), { status: 409 })
    assert.equal((await f.api('POST', '/api/nodes', { nodeKey: identity.executorKey })).status, 409)
    assert.equal((await register({ ...change, previousRevision: 3 })).revision, 4)
    await f.json('DELETE', '/api/nodes/' + nodeId)
    await assert.rejects(register({ ...change, previousRevision: 4 }), { status: 404 })
    assert.equal((await f.ctx.nodes.registry.deploymentEnvironment(team.id)).skillHost, undefined)
  },
)
