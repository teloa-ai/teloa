import assert from 'node:assert/strict'
import { execFile } from 'node:child_process'
import { generateKeyPairSync } from 'node:crypto'
import { realpath } from 'node:fs/promises'
import { hostname, userInfo } from 'node:os'
import { join } from 'node:path'
import { test } from 'node:test'
import { promisify } from 'node:util'
import {
  makePersonalNodeOffer,
  reviewPersonalNode,
} from '../../packages/teloa/protocol/lib/node/index.js'
import { recordTeam } from './business-fixture.mjs'
import { protocolFixture } from './protocol-fixture.mjs'

test('only the owner can confirm the reviewed personal Node; retries return its original binding and a withdrawn offer stays withdrawn', async (t) => {
  const { dir, api, json } = await protocolFixture(t, { pairAssistant: false })
  const path = '/api/nodes/pairing'
  const makeOffer = async () =>
    JSON.parse(
      (
        await promisify(execFile)(process.execPath, [
          'packages/teloa/node/lib/cli.js',
          'pairing-info',
          '--workspace',
          dir,
          '--name',
          'Synthetic personal machine',
          '--database',
          join(dir, 'personal.sqlite'),
          '--platform-host',
        ])
      ).stdout,
    )
  const offer = await makeOffer()
  assert.equal(offer.machine, hostname())
  assert.deepEqual(offer.profile, {
    kind: 'computer',
    name: 'Synthetic personal machine',
    account: userInfo().username,
    directory: await realpath(dir),
    platformHost: true,
  })
  const preview = await json('POST', path + '/preview', offer)
  const confirmation = { offer, digest: preview.digest }
  assert.equal((await api('POST', path + '/preview', offer, '')).status, 401)
  assert.equal((await api('POST', path + '/confirm', confirmation, '')).status, 401)
  assert.equal(
    (
      await api('POST', path + '/preview', {
        ...offer,
        profile: { ...offer.profile, platformHost: false },
      })
    ).status,
    422,
  )
  assert.equal(
    (await api('POST', path + '/preview', { ...offer, privateKey: 'synthetic private field' }))
      .status,
    422,
  )
  assert.equal(
    (await api('POST', path + '/confirm', { ...confirmation, teamId: null })).status,
    422,
  )
  assert.equal(
    (await api('POST', path + '/confirm', { ...confirmation, digest: '0'.repeat(64) })).status,
    409,
  )
  assert.deepEqual(await json('GET', '/api/nodes'), { nodes: [] })
  const [first, second] = await Promise.all([
    json('POST', path + '/confirm', confirmation),
    json('POST', path + '/confirm', confirmation),
  ])
  assert.deepEqual(first, second)
  const { nodes } = await json('GET', '/api/nodes')
  assert.equal(nodes.length, 1)
  assert.deepEqual(
    [nodes[0].nodeId, nodes[0].teamId, nodes[0].online, nodes[0].machine, nodes[0].profile],
    [first.binding.nodeId, null, false, hostname(), offer.profile],
  )
  const team = await recordTeam(json, 'Synthetic isolated team')
  const teamOffer = makePersonalNodeOffer(
    generateKeyPairSync('ed25519').privateKey,
    'synthetic-team',
    offer.profile,
  )
  await json('POST', '/api/nodes', { nodeKey: teamOffer.nodeKey, teamId: team.id })
  assert.equal(
    (
      await api('POST', path + '/confirm', {
        offer: teamOffer,
        digest: reviewPersonalNode(teamOffer).digest,
      })
    ).status,
    409,
  )
  await json('DELETE', '/api/nodes/' + first.binding.nodeId)
  assert.equal((await api('POST', path + '/confirm', confirmation)).status, 410)
  const next = await makeOffer()
  assert.equal(next.nodeKey, offer.nodeKey)
  const fresh = await json('POST', path + '/confirm', {
    offer: next,
    digest: (await json('POST', path + '/preview', next)).digest,
  })
  assert.notEqual(fresh.binding.environmentId, first.binding.environmentId)
  assert.equal((await api('POST', path + '/confirm', confirmation)).status, 410)
})
