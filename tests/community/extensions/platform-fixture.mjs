import assert from 'node:assert/strict'
import { generateKeyPairSync, randomUUID } from 'node:crypto'
import { publicIdentity, sha256 } from '../../../packages/teloa/protocol/lib/node/index.js'
import { recordTeam } from '../business-fixture.mjs'

/** Two adoptions of the same portable team definition produce independent platform decisions. */
export async function adoptTestExtension(f, teamName, bytes) {
  const name = '@fixture/ledger',
    version = '1.0.0',
    digest = sha256(bytes)
  const resource = {
    kind: 'extension',
    source: 'test-fixtures',
    key: 'ledger',
    version,
    title: '设备备注',
    description: '合成设备备注',
    dependencies: [],
    definition: {
      runtime: 'dsh',
      artifact: name,
      artifactVersion: version,
      digest,
    },
  }
  const team = await recordTeam(f.json, teamName, {
    kind: 'file',
    document: JSON.stringify({
      format: 'teloa.team/v1',
      source: 'test-fixtures',
      key: 'equipment-extensions',
      version,
      title: '设备交接',
      description: '合成资源',
      resources: [resource],
    }),
  })
  const pair = await f.json('POST', '/api/nodes', {
    nodeKey: publicIdentity(generateKeyPairSync('ed25519').privateKey),
    teamId: team.id,
  })
  const resourceId = team.resources.find((r) => r.resource.kind === 'extension').id
  const base = '/api/teams/' + team.id + '/extensions/' + resourceId
  const initial = await f.json('GET', base)
  const { nodeId, environmentId } = pair.binding
  assert.equal(initial.environment.id, environmentId)
  assert.equal(initial.environment.nodeId, nodeId)
  const selection = { teamId: team.id, environmentId, resourceId, name, version, digest }
  const path = base + '/permissions',
    target = { name, version, digest, environmentId, nodeId, versionId: initial.versionId }
  const command = (level, previousRevision) => ({
    requestId: randomUUID(),
    versionId: initial.versionId,
    digest,
    nodeId,
    environmentId,
    previousRevision,
    level,
  })
  async function upload() {
    const login = await f.api('POST', '/api/session/login', { password: 'synthetic owner' })
    const res = await fetch(
      f.base + base + '/versions/' + initial.versionId + '/artifacts/' + digest,
      {
        method: 'PUT',
        headers: {
          cookie: login.headers.get('set-cookie').split(';')[0],
          'content-type': 'application/octet-stream',
        },
        body: bytes,
      },
    )
    assert.equal(res.status, 200)
    assert.equal((await res.json()).file.state, 'verified')
  }
  const check = (receipt, action, override = {}) =>
    f.api('POST', path + '/' + receipt.requestId + '/check', { ...target, action, ...override })
  return { team, initial, base, path, selection, command, upload, check, target }
}
