import assert from 'node:assert/strict'
import { execFile } from 'node:child_process'
import { createHash, randomBytes, randomUUID } from 'node:crypto'
import { mkdir, mkdtemp, readFile, rename, rm, stat, writeFile } from 'node:fs/promises'
import { tmpdir } from 'node:os'
import { join, resolve } from 'node:path'
import { parseArgs, promisify } from 'node:util'
import { isolatedCompose, until } from '../compose-project.mjs'
import { replaceCompatiblePlatform } from './compatible-programs.mjs'
import {
  completedReport,
  conversationTurn,
  describeRun,
  modelAccount,
  nativeSession,
  owner,
  pg,
  prepareTeam,
  registryIdentity,
  workLookup,
} from './scenario.mjs'

const exec = promisify(execFile)
const { values } = parseArgs({
  options: {
    platform: { type: 'string' },
    'previous-platform': { type: 'string' },
    node: { type: 'string' },
    worker: { type: 'string' },
    evidence: { type: 'string' },
  },
})
const previousPlatform = values['previous-platform']
if (previousPlatform && !values.platform) throw new Error('--previous-platform requires --platform')
const dir = await mkdtemp(join(tmpdir(), 'teloa-recovery-'))
const directory = join(dir, 'point'),
  keyFile = join(dir, 'key'),
  wrong = join(dir, 'another-key')
const network = 'teloa-recovery-fixture-' + randomUUID().slice(0, 10)
// Test fixtures live with this driver. Deployment files come from the installation under test.
const overlay = join(import.meta.dirname, 'compose.yaml')
const toolsFixture = resolve(import.meta.dirname, '../background/tools.json')
const options = {
  ...values,
  files: [overlay],
  environment: {
    TELOA_RECOVERY_TEST_NETWORK: network,
    TELOA_RECOVERY_TEST_TOOLS: toolsFixture,
  },
}
const source = isolatedCompose({ ...options, platform: previousPlatform ?? values.platform }),
  target = isolatedCompose(options),
  missing = isolatedCompose(options)
const fixture = network + '-registry',
  modelName = network + '-model',
  token = randomUUID()
const tool = async (...args) =>
  JSON.parse(
    (
      await exec(process.execPath, [
        'deploy/community/recovery.mjs',
        ...args,
        '--directory',
        directory,
      ])
    ).stdout,
  )
const run = (deploy, args) => deploy.compose(['exec', '-T', ...args])
const registry = async (path, data) =>
  JSON.parse(
    await source.docker([
      'exec',
      fixture,
      'node',
      '-e',
      'fetch("http://localhost:9082"+process.argv[1],process.argv[2]?{method:"POST",headers:{"content-type":"application/json"},body:process.argv[2]}:{}).then(r=>r.json()).then(r=>console.log(JSON.stringify(r)))',
      path,
      ...(data ? [JSON.stringify(data)] : []),
    ]),
  )
const counts = (id) => registry('/counts/' + id)
const interruptedRequests = async () =>
  Number(
    await source.docker([
      'exec',
      modelName,
      'node',
      '-e',
      'fetch("http://127.0.0.1:9084/interrupted-requests").then(r=>r.json()).then(n=>console.log(n))',
    ]),
  )
const baseImage =
  'node:24-bookworm@sha256:9d266751ca3d7fdbe651c878ffd5ad0a42fed49a18c283509267c97f025b7496'
async function fixtureContainer(name, alias, file, environment = []) {
  await source.docker([
    'run',
    '-d',
    '--name',
    name,
    '--pull',
    'never',
    '--network',
    network,
    '--network-alias',
    alias,
    '--read-only',
    '--cap-drop',
    'ALL',
    '--security-opt',
    'no-new-privileges:true',
    '--user',
    'node',
    '--tmpfs',
    '/tmp',
    '--mount',
    'type=bind,source=' + file + ',target=/srv/fixture.mjs,readonly',
    ...environment,
    '--entrypoint',
    'node',
    baseImage,
    '/srv/fixture.mjs',
  ])
}
async function cleanup(deploy) {
  const label = 'label=ai.teloa.project=' + deploy.project
  const containers = (await deploy.docker(['ps', '-aq', '--filter', label]))
    .split('\n')
    .filter(Boolean)
  if (containers.length) await deploy.docker(['rm', '-f', ...containers])
  await deploy.compose(['down', '-v', '--remove-orphans', '-t', '8'])
  const volumes = (await deploy.docker(['volume', 'ls', '-q', '--filter', label]))
    .split('\n')
    .filter(Boolean)
  if (volumes.length) await deploy.docker(['volume', 'rm', ...volumes])
}
async function finish() {
  try {
    const errors = []
    for (const deploy of [missing, target, source])
      try {
        await cleanup(deploy)
      } catch (e) {
        errors.push(e)
      }
    for (const resource of [fixture, modelName]) {
      if (await source.docker(['ps', '-aq', '--filter', 'name=^/' + resource + '$']))
        await source.docker(['rm', '-f', resource])
    }
    if (await source.docker(['network', 'ls', '-q', '--filter', 'name=^' + network + '$']))
      await source.docker(['network', 'rm', network])
    if (errors.length) throw new AggregateError(errors, 'Clean up recovery test installations')
  } finally {
    await rm(dir, { recursive: true, force: true })
  }
}

const proof = {}
try {
  await source.docker(['network', 'create', '--internal', network])
  await fixtureContainer(
    fixture,
    'test-target',
    resolve(import.meta.dirname, '../background/target.mjs'),
  )
  await fixtureContainer(modelName, 'recovery-model', join(import.meta.dirname, 'model.mjs'), [
    '--env',
    'TEST_MODEL_TOKEN=' + token,
  ])
  await source.compose(['up', '-d', '--wait', '--no-build', '--pull', 'never'])
  let { json } = await owner(source, true)
  const individual = (
    await until(
      () => json('GET', '/api/nodes'),
      (r) => r.nodes.some((n) => !n.teamId && n.online),
      'private assistant',
    )
  ).nodes[0]
  const { model, credential } = await modelAccount(json, token)
  const conversation = (await json('POST', '/conversations/assistant', {})).id
  const first = await conversationTurn(json, conversation, 'BEFORE-RECOVERY')
  assert.ok(first.messages.at(-1).body.length > 65536)
  const nativeId = await nativeSession(source, conversation)
  assert.ok(nativeId)
  const interrupted = (await json('POST', '/conversations', {})).id
  const interruptedRoot = '/conversations/' + interrupted
  const place = await json('GET', interruptedRoot + '/context')
  const workingDirectory = place.environments.find((entry) => entry.id === individual.environmentId)
    ?.profile?.directory
  assert.ok(workingDirectory)
  await json('POST', interruptedRoot + '/context', {
    requestId: randomUUID(),
    expectedRevision: place.revision,
    change: { kind: 'directory', environmentId: individual.environmentId, path: workingDirectory },
  })
  const failedInput = await json('POST', interruptedRoot + '/messages', {
    requestId: randomUUID(),
    text: 'Summarize the INTERRUPTED-INVENTORY sample.',
  })
  const failure = await until(
    () => json('GET', '/executions/' + failedInput.executionId),
    (run) => ['completed', 'failed', 'cancelled', 'needs-review'].includes(run.state),
    'original unanswered inventory turn',
  )
  assert.equal(failure.state, 'failed')
  const checkpointPath = interruptedRoot + '/continuation'
  const checkpoint = await json('GET', checkpointPath)
  assert.equal(checkpoint.sessionId, interrupted)
  assert.equal(checkpoint.available, true)
  assert.match(checkpoint.prefixSha256, /^[a-f0-9]{64}$/)
  const attempted = await interruptedRequests()
  assert.ok(attempted > 0)
  const sealed = await pg(
    source,
    'teloa',
    "select digest from execution_files where complete and execution_id='" +
      first.run.executionId +
      "'",
  )
  assert.match(sealed, /^[a-f0-9]{64}$/)
  const fileDigests = (d) =>
    run(d, [
      'platform',
      'sh',
      '-ec',
      'find /var/lib/teloa/platform/content -type f -exec sha256sum {} + | sort',
    ])
  const beforeFiles = await fileDigests(source)
  assert.ok(beforeFiles.includes(sealed))
  await source.compose(['stop', '-t', '30', 'worker'])
  const delivered = await completedReport(source, json, model)
  await source.compose(['start', 'worker'])
  const grant = await json('POST', '/api/tool-grants', {
    ...registryIdentity,
    environmentId: individual.environmentId,
  })
  const workPath = '/conversations/' + conversation + '/work'
  async function admit(title) {
    const work = await json('POST', workPath, {
      title,
      parameters: { text: title },
      requestId: randomUUID(),
      grantId: grant.id,
    })
    return until(
      workLookup(json, workPath, work.operationId),
      (v) => v?.runId && v.approval === 'pending',
      title + ' waiting',
    )
  }
  const decide = (j, w, decision) =>
    j('POST', '/api/approvals/' + w.approvalId + '/decisions', { digest: w.digest, decision })
  const done = await admit('已办结的合成登记')
  await decide(json, done, 'approved')
  const completed = await until(
    workLookup(json, workPath, done.operationId),
    (v) => v?.state === 'completed' && v.receipt,
    'first receipt',
  )
  if (previousPlatform) {
    const beforeReplacement = await counts(done.operationId)
    assert.equal(beforeReplacement.writes, 1)
    proof.compatiblePrograms = await replaceCompatiblePlatform({
      deploy: source,
      directory: dir,
      overlay,
      previous: previousPlatform,
      next: values.platform,
      async check() {
        json = (await owner(source)).json
        await until(
          () => json('GET', '/api/nodes'),
          (r) => r.nodes.some((n) => n.nodeId === individual.nodeId && n.online),
          'original assistant after program replacement',
        )
        const history = await json('GET', '/conversations/' + conversation + '/messages')
        for (const message of first.messages)
          assert.deepEqual(
            history.messages.find((item) => item.id === message.id),
            message,
          )
        assert.equal(await nativeSession(source, conversation), nativeId)
        assert.equal(await fileDigests(source), beforeFiles)
        assert.deepEqual(await json('GET', delivered.path), delivered.report)
        const work = await workLookup(json, workPath, done.operationId)()
        assert.equal(work.runId, completed.runId)
        assert.equal(work.approval, 'approved')
        assert.equal(work.receipt, completed.receipt)
        assert.deepEqual(await counts(done.operationId), beforeReplacement)
        return json
      },
    })
  }
  const waiting = await admit('仍待本人批准')
  const held = await admit('已写入但丢回执')
  await registry('/test/fault', { operationId: held.operationId, mode: 'hold' })
  await decide(json, held, 'approved')
  await until(
    () => counts(held.operationId),
    (v) => v.writes === 1 && v.records === 1,
    'one external write without response',
  )
  await source.compose(['kill', '-s', 'SIGKILL', 'assistant'])
  await until(
    workLookup(json, workPath, held.operationId),
    (v) => v?.reason === 'connection_lost_after_permit',
    'uncertain business fact',
  )
  for (const w of [waiting, held])
    assert.equal(await describeRun(source, w), 'WORKFLOW_EXECUTION_STATUS_RUNNING')
  await assert.rejects(tool('backup', '--project', source.project), /Stop all services/)
  await source.docker(['stop', '-t', '20', delivered.binding.container])
  assert.equal(
    await source.docker([
      'inspect',
      '--format',
      '{{.State.ExitCode}}',
      delivered.binding.container,
    ]),
    '0',
  )
  await source.compose(['stop', '-t', '35', 'worker', 'platform'])
  await source.compose(['stop', '-t', '35', 'temporal'])
  await source.compose(['stop', '-t', '45', 'database'])
  const snapshot = await tool(
    'backup',
    '--project',
    source.project,
    '--key-file',
    keyFile,
    '--config',
    overlay,
    '--config',
    toolsFixture,
  )
  assert.equal(snapshot.credentialKey, 'saved-separately')
  assert.equal(snapshot.volumes, 11)
  assert.equal((await stat(keyFile)).mode & 0o077, 0)
  assert.equal((await stat(keyFile)).size, 32)
  const manifestFile = join(directory, 'manifest.json')
  const originalManifest = await readFile(manifestFile, 'utf8')
  const saved = JSON.parse(originalManifest)
  assert.equal(saved.volumes.length, 11)
  assert.ok(!saved.volumes.some((v) => v.role.endsWith('executor-ipc')))
  assert.ok(saved.volumes.some((v) => v.role === 'team-' + delivered.team.id + '-work'))
  assert.ok(saved.configuration.some((v) => v.index === 1 && v.name === 'compose.yaml'))
  await writeFile(wrong, randomBytes(32), { mode: 0o600, flag: 'wx' })
  await assert.rejects(
    tool('restore', '--project', target.project, '--key-file', wrong),
    /different backup/,
  )
  const archived = join(directory, 'volumes', 'assistant-work.tar.gz')
  await rename(archived, archived + '.original')
  const damaged = 'truncated'
  await writeFile(archived, damaged, { mode: 0o600 })
  await assert.rejects(tool('restore', '--project', target.project), /digest mismatch/)
  const assertEmpty = async () => {
    for (const label of ['com.docker.compose.project', 'ai.teloa.project']) {
      const volumes = await target.docker([
        'volume',
        'ls',
        '-q',
        '--filter',
        'label=' + label + '=' + target.project,
      ])
      assert.equal(volumes, '')
    }
  }
  await assertEmpty()
  // Make the digest match an unreadable second archive, after the first volume has been restored.
  assert.deepEqual(
    saved.volumes.slice(0, 2).map((part) => part.role),
    ['assistant-state', 'assistant-work'],
  )
  saved.volumes[1].digest = createHash('sha256').update(damaged).digest('hex')
  await writeFile(manifestFile, JSON.stringify(saved))
  await assert.rejects(
    tool('restore', '--project', target.project),
    /not in gzip format|unexpected end of file/i,
  )
  await assertEmpty()
  await writeFile(manifestFile, originalManifest)
  await rename(archived + '.original', archived)
  assert.equal((await tool('verify', '--key-file', keyFile)).status, 'verified')
  assert.equal(
    (await tool('restore', '--project', missing.project)).credentialKey,
    'required-separately',
  )
  await missing.compose(['up', '-d', '--wait', '--no-build', '--pull', 'never', 'platform'])
  const without = await owner(missing)
  assert.deepEqual(await without.json('GET', delivered.path), delivered.report)
  assert.deepEqual(await without.json('GET', checkpointPath), {
    sessionId: interrupted,
    available: false,
  })
  const unavailable = await without.api('POST', '/api/credentials', {
    name: '缺少原密钥核对',
    value: 'synthetic',
  })
  assert.equal(unavailable.status, 503)
  assert.equal((await unavailable.json()).error, 'credential_master_unavailable')
  assert.equal(
    await run(missing, [
      'platform',
      'sh',
      '-ec',
      'test ! -e /var/lib/teloa/platform/credential-master.key && echo missing',
    ]),
    'missing',
  )
  await cleanup(missing)
  const restored = await tool('restore', '--project', target.project, '--key-file', keyFile)
  assert.equal(restored.status, 'restored-stopped')
  await assert.rejects(
    tool('restore', '--project', target.project, '--key-file', keyFile),
    /unused destination/,
  )
  await target.compose(['up', '-d', '--wait', '--no-build', '--pull', 'never'])
  const next = await owner(target)
  const nodes = await until(
    () => next.json('GET', '/api/nodes'),
    (r) => r.nodes.some((n) => n.nodeId === individual.nodeId && n.online),
    'restored assistant',
  )
  assert.ok(nodes.nodes.some((n) => n.nodeId === delivered.binding.nodeId))
  const replacement = await prepareTeam(target, delivered.team.id, '--executor-ipc')
  assert.notEqual(replacement.executorVolume, delivered.binding.executorVolume)
  assert.equal(replacement.nodeId, delivered.binding.nodeId)
  assert.equal(replacement.environmentId, delivered.binding.environmentId)
  assert.equal(
    await target.docker(['exec', replacement.container, 'cat', '/work/team-proof.txt']),
    'team-work-proof',
  )
  assert.equal(await fileDigests(target), beforeFiles)
  assert.deepEqual(await next.json('GET', delivered.path), delivered.report)
  assert.equal((await next.json('GET', delivered.root)).state, 'completed')
  assert.ok(
    (await next.json('GET', '/api/credentials')).credentials.some((c) => c.id === credential.id),
  )
  assert.equal(await nativeSession(target, conversation), nativeId)
  assert.deepEqual(await next.json('GET', checkpointPath), checkpoint)
  const restoredFailure = await next.json('GET', '/executions/' + failedInput.executionId)
  assert.equal(restoredFailure.state, 'failed')
  assert.equal(restoredFailure.inputMessageId, failedInput.inputMessageId)
  assert.equal(await interruptedRequests(), attempted)
  const history = await next.json('GET', '/conversations/' + conversation + '/messages')
  assert.ok(
    history.messages.some(
      (m) => m.id === first.run.replyMessageId && m.body === first.messages.at(-1).body,
    ),
  )
  const resumed = await conversationTurn(next.json, conversation, 'AFTER-RECOVERY')
  assert.equal(resumed.messages.at(-1).body, 'RESUMED-ORIGINAL-TURN')
  assert.equal(await nativeSession(target, conversation), nativeId)
  assert.equal(
    (await workLookup(next.json, workPath, done.operationId)()).receipt,
    completed.receipt,
  )
  const found = await until(
    workLookup(next.json, workPath, held.operationId),
    (v) => v?.state === 'completed' && v.receipt,
    'original external receipt after recovery',
  )
  assert.equal(found.runId, held.runId)
  assert.equal(found.receipt, 'test-receipt-' + held.operationId)
  assert.equal(completed.receipt, 'test-receipt-' + done.operationId)
  assert.equal((await counts(held.operationId)).writes, 1)
  assert.ok((await counts(held.operationId)).queries >= 1)
  assert.equal((await counts(done.operationId)).writes, 1)
  assert.equal(await describeRun(target, waiting), 'WORKFLOW_EXECUTION_STATUS_RUNNING')
  assert.equal((await workLookup(next.json, workPath, waiting.operationId)()).approval, 'pending')
  await decide(next.json, waiting, 'rejected')
  await until(
    workLookup(next.json, workPath, waiting.operationId),
    (v) => v?.approval === 'rejected',
    'restored owner decision',
  )
  await until(
    () => describeRun(target, waiting),
    (s) => s === 'WORKFLOW_EXECUTION_STATUS_COMPLETED',
    'original waiting workflow closes',
  )
  const rejected = await counts(waiting.operationId)
  assert.deepEqual(rejected, { writes: 0, queries: 0, records: 0 })
  for (const db of ['temporal', 'temporal_visibility'])
    assert.ok(
      Number(
        await pg(
          target,
          db,
          "select count(*) from information_schema.tables where table_schema='public'",
        ),
      ) > 0,
    )
  Object.assign(proof, {
    stoppedAt: snapshot.stoppedAt,
    volumes: snapshot.volumes,
    postgres: ['teloa', 'temporal', 'temporal_visibility'],
    confirmedBodyBytes: Buffer.byteLength(first.messages.at(-1).body),
    credentialWithheldStatus: unavailable.status,
    keptNativeSession: true,
    keptFailedInputCheckpoint: true,
    interruptedRequests: attempted,
    restoredTeamEnvironment: true,
    acceptedReportVersion: 1,
    pendingAfterRestore: 'rejected by owner',
    rejected,
    partialRestoreRolledBack: true,
    uncertain: await counts(held.operationId),
    previouslyCompleted: await counts(done.operationId),
  })
  if (values.evidence) {
    await mkdir(values.evidence, { recursive: true })
    await writeFile(
      join(values.evidence, 'cold-recovery.json'),
      JSON.stringify(proof, null, 2) + '\n',
    )
  }
  console.log(JSON.stringify(proof))
} finally {
  await finish()
}
