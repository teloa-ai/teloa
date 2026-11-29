import assert from 'node:assert/strict'
import { execFile } from 'node:child_process'
import { randomUUID } from 'node:crypto'
import { readFile, writeFile } from 'node:fs/promises'
import { join } from 'node:path'
import { promisify } from 'node:util'

const exec = promisify(execFile)

export async function recoverExtensionState({ cli, installation, socketPath, directory, host }) {
  const filter = 'label=ai.teloa.extension.installation=' + installation
  const names = () =>
    cli('volume', 'ls', '-q', '--filter', filter, '--filter', 'label=ai.teloa.extension.role=state')
  const volume = await names()
  assert.match(volume, /^teloa-extension-[a-f0-9]{64}-state$/)
  const env = { ...process.env, DOCKER_HOST: 'unix://' + socketPath }
  delete env.DOCKER_CONTEXT
  async function run(command, owner = installation, target = volume, overrides = {}) {
    const { stdout } = await exec(
      process.execPath,
      [
        'deploy/community/recovery/extension-state.mjs',
        command,
        '--installation',
        owner,
        '--volume',
        target,
        '--directory',
        directory,
      ],
      { cwd: process.env.TELOA_TEST_EXTENSION_RELEASE, env: { ...env, ...overrides } },
    )
    return JSON.parse(stdout).state
  }

  await assert.rejects(run('backup'), /Stop the extension host/)
  await host.close()
  await assert.rejects(run('backup', randomUUID()), /source volume does not belong/)
  assert.equal(await run('backup'), 'backed-up')
  assert.equal(
    await run('verify', installation, volume, { DOCKER_HOST: 'unix:///missing' }),
    'verified',
  )
  await assert.rejects(run('restore', randomUUID()), /does not match/)
  await assert.rejects(
    run('restore', installation, 'teloa-extension-' + '0'.repeat(64) + '-state'),
    /does not match/,
  )
  await assert.rejects(run('restore'), /already exists/)

  // Only remove the fixture volume identified by this test's random installation and backed-up scope.
  assert.equal(await names(), volume)
  assert.equal(await cli('ps', '-aq', '--filter', 'volume=' + volume), '')
  assert.equal(await cli('volume', 'rm', volume), volume)
  const file = join(directory, 'state.tar.gz')
  const bytes = await readFile(file)
  await writeFile(file, Buffer.concat([bytes, Buffer.from('damaged')]))
  await assert.rejects(run('restore'), /digest mismatch/)
  assert.equal(await names(), '')
  await writeFile(file, bytes)
  assert.equal(await run('restore'), 'restored-stopped')
  assert.equal(await names(), volume)
  assert.equal(await cli('ps', '-aq', '--filter', 'volume=' + volume), '')
}
