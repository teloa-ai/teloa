import test from 'node:test'
import assert from 'node:assert/strict'
import { execFileSync } from 'node:child_process'
import { mkdtempSync, readFileSync, rmSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { fileURLToPath } from 'node:url'
import { createRemoteProfile } from '../profile.mjs'

const valid = {
  host: 'prod-box',
  node: '/opt/node/bin/node',
  helper: '/opt/teloa/helper.mjs',
  helperHash: 'a'.repeat(64),
  workspace: '/srv/work',
  mode: 'read-only',
}

test('@teloa/native-remote validates coordinates and produces a zero-DSH Solaris remote profile', () => {
  const manifest = JSON.parse(readFileSync(new URL('../package.json', import.meta.url), 'utf8'))
  assert.ok(!('dsh' in manifest))
  assert.equal(manifest.dependencies, undefined)

  const profile = createRemoteProfile(valid)
  assert.equal(profile.schema, 'teloa.solaris-remote-ssh/v1')
  assert.equal(profile.ssh.host, 'prod-box')
  assert.equal(profile.sandbox.mode, 'read-only')
  assert.equal(profile.toolGroup, 'remote:ssh')

  assert.throws(() => createRemoteProfile({ ...valid, helper: '/srv/work/helper.mjs' }))
  assert.throws(() => createRemoteProfile({ ...valid, helperHash: 'not-a-hash' }))
  assert.throws(() => createRemoteProfile({ ...valid, extra: true }))

  const dir = mkdtempSync(join(tmpdir(), 'teloa-remote-'))
  try {
    const outDir = join(dir, 'profile')
    execFileSync(process.execPath, [fileURLToPath(new URL('../bin.mjs', import.meta.url)), '--directory', outDir], {
      input: JSON.stringify(valid),
      encoding: 'utf8',
    })
    const written = JSON.parse(readFileSync(join(outDir, 'solaris-remote.json'), 'utf8'))
    assert.deepEqual(written, profile)
  } finally {
    rmSync(dir, { recursive: true, force: true })
  }
})
