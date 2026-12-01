import assert from 'node:assert/strict'
import { createHash } from 'node:crypto'
import { writeFile } from 'node:fs/promises'
import { join } from 'node:path'
import { pg } from './scenario.mjs'

// Replace only the platform program, leaving data and the other services in place.
export async function replaceCompatiblePlatform({
  deploy,
  directory,
  overlay,
  previous,
  next,
  check,
}) {
  const base = 'deploy/community/compose.yaml'
  const replacement = join(directory, 'compatible-platform.yaml')
  const inspectImage = (image) => deploy.docker(['image', 'inspect', '--format', '{{.Id}}', image])
  const previousId = await inspectImage(previous)
  const nextId = await inspectImage(next)
  assert.notEqual(previousId, nextId, 'Expected two distinct compatible platform programs')

  async function inventory() {
    const services = ['database', 'temporal', 'worker', 'assistant']
    const containers = await Promise.all(
      services.map((service) => deploy.compose(['ps', '-q', service])),
    )
    for (const container of containers) assert.ok(container)
    const volumes = await Promise.all(
      ['com.docker.compose.project', 'ai.teloa.project'].map((label) =>
        deploy.docker(['volume', 'ls', '-q', '--filter', 'label=' + label + '=' + deploy.project]),
      ),
    )
    const schemas = await Promise.all([
      pg(deploy, 'teloa', 'SELECT json_agg(version ORDER BY version) FROM teloa_migrations'),
      pg(deploy, 'temporal', 'TABLE schema_version'),
      pg(deploy, 'temporal_visibility', 'TABLE schema_version'),
    ])
    return { containers, volumes, schemas }
  }
  async function servedWorkbench(expectedImage) {
    const platform = await deploy.compose(['ps', '-q', 'platform'])
    assert.equal(
      await deploy.docker(['inspect', '--format', '{{.Image}}', platform]),
      expectedImage,
    )
    const address = await deploy.address('platform', 3000)
    const response = await fetch(address)
    assert.equal(response.status, 200)
    return createHash('sha256')
      .update(Buffer.from(await response.arrayBuffer()))
      .digest('hex')
  }

  const original = await inventory()
  const previousWorkbench = await servedWorkbench(previousId)
  let newConversation
  const workbenchDigests = [previousWorkbench]
  for (const [image, imageId] of [
    [next, nextId],
    [previous, previousId],
    [next, nextId],
  ]) {
    await writeFile(replacement, JSON.stringify({ services: { platform: { image } } }))
    await deploy.docker([
      'compose',
      '-f',
      base,
      '-f',
      overlay,
      '-f',
      replacement,
      '-p',
      deploy.project,
      'up',
      '-d',
      '--no-deps',
      '--force-recreate',
      '--wait',
      '--no-build',
      '--pull',
      'never',
      'platform',
    ])
    workbenchDigests.push(await servedWorkbench(imageId))
    assert.deepEqual(await inventory(), original)
    const json = await check()
    if (!newConversation) newConversation = await json('POST', '/conversations', {})
    assert.deepEqual(
      (await json('GET', '/conversations/' + newConversation.id + '/messages')).messages,
      [],
    )
  }
  const [, nextWorkbench, rolledBackWorkbench, returnedWorkbench] = workbenchDigests
  assert.notEqual(previousWorkbench, nextWorkbench)
  assert.equal(rolledBackWorkbench, previousWorkbench)
  assert.equal(returnedWorkbench, nextWorkbench)
  return {
    previous,
    next,
    previousId,
    nextId,
    workbenchDigests,
    migrations: JSON.parse(original.schemas[0]).length,
  }
}
