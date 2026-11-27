import assert from 'node:assert/strict'
import { generateKeyPairSync, randomUUID } from 'node:crypto'
import { chmod, mkdtemp, rm, stat } from 'node:fs/promises'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { DatabaseSync } from 'node:sqlite'
import test from 'node:test'
import {
  canonicalJson,
  makeHostQuery,
  publicIdentity,
  sha256,
  signSkillPermit,
  signSkillRecheck,
  skillHostStatusPath,
  verifyHostStatus,
  verifySkillPermit,
  verifySkillReceipt,
} from '../../../packages/teloa/protocol/lib/node/index.js'
import {
  createContainerExecutor,
  openTeamSkillHost,
  toolRuntimeImage,
} from '../../../packages/teloa/tool-executor/lib/index.js'
import { sampleProgramArchive } from '../skill-program-sample.mjs'
import { listenForSkillReceipts } from '../../../packages/teloa/tool-executor/lib/receipt-listener.js'
import { listenForSkillRuns } from '../../../packages/teloa/tool-executor/lib/run-listener.js'
import { runOnSkillHost } from '../../../packages/teloa/node/lib/host-skill-run.js'
import { SkillReceiptStore } from '../../../packages/teloa/tool-executor/lib/skill-receipts.js'
import { receiptRequest } from './receipt-process.mjs'

async function fixture(t) {
  const directory = await mkdtemp(join(tmpdir(), 'teloa-skill-permit-'))
  t.after(() => rm(directory, { recursive: true, force: true }))
  const platform = generateKeyPairSync('ed25519').privateKey
  const platformKey = publicIdentity(platform)
  const binding = Object.fromEntries(
    ['platformId', 'userId', 'workspaceId', 'nodeId', 'environmentId', 'teamId'].map((k) => [
      k,
      randomUUID(),
    ]),
  )
  const archive = sampleProgramArchive(),
    input = { second: 5, first: 3 }
  const signal = AbortSignal.timeout(60_000)
  const options = {
    directory,
    binding,
    platformKey,
    driver: {
      open() {
        throw Error('unexpected container')
      },
    },
    recheck: async (check) => signSkillRecheck(platform, check),
  }
  function open(changes = {}) {
    const host = openTeamSkillHost({ ...options, ...changes })
    t.after(() => host.close())
    return host
  }
  function permit(host, changes = {}) {
    const now = Date.now()
    return signSkillPermit(platform, {
      binding,
      executorKey: host.publicKey,
      invocationId: randomUUID(),
      receiptId: randomUUID(),
      executionId: randomUUID(),
      taskId: randomUUID(),
      employeeId: randomUUID(),
      resourceId: randomUUID(),
      versionId: randomUUID(),
      artifact: { id: randomUUID(), digest: sha256(archive), bytes: archive.length },
      script: 'total',
      inputDigest: sha256(canonicalJson(input)),
      installationRevision: 3,
      employeeRevision: 1,
      issuedAt: now - 10,
      expiresAt: now + 60000,
      ...changes,
    })
  }
  return {
    directory,
    platform,
    platformKey,
    binding,
    archive,
    input,
    signal,
    options,
    open,
    permit,
  }
}

test('a receipt listener uses an existing read-only ledger and an independent socket directory', async (t) => {
  const f = await fixture(t)
  const host = f.open()
  const ipc = await mkdtemp('/tmp/teloa-receipts-')
  t.after(() => rm(ipc, { recursive: true, force: true }))
  const pin = {
    binding: f.binding,
    platformKey: f.platformKey,
    executorKey: host.publicKey,
    revision: 1,
  }
  await assert.rejects(listenForSkillReceipts(f.directory, f.directory, pin))
  await assert.rejects(
    listenForSkillReceipts(f.directory, ipc, { ...pin, executorKey: f.platformKey }),
  )
  const missing = join(ipc, 'missing')
  await assert.rejects(listenForSkillReceipts(missing, ipc, pin))
  await assert.rejects(stat(missing), { code: 'ENOENT' })
  const reader = new SkillReceiptStore(f.directory, 'read-only')
  try {
    const call = randomUUID(),
      digest = sha256('sample')
    assert.throws(() => reader.claim(call, digest), /readonly/iu)
    assert.deepEqual(reader.read(call, digest), { state: 'absent' })
  } finally {
    reader.close()
  }
})

test('a version-one receipt ledger keeps its identity and confirmed result when employee MCP sessions are enabled', async (t) => {
  const f = await fixture(t)
  const path = join(f.directory, 'skill-receipts.sqlite')
  const key = generateKeyPairSync('ed25519').privateKey
  const id = randomUUID(),
    digest = sha256('original request'),
    result = '{"total":8}'
  const original = new DatabaseSync(path)
  try {
    original.exec(`CREATE TABLE executor_identity(singleton INTEGER PRIMARY KEY CHECK(singleton=1), pem TEXT NOT NULL);
      CREATE TABLE skill_receipts(id TEXT PRIMARY KEY, permit_digest TEXT NOT NULL, result TEXT);
      PRAGMA user_version=1`)
    original
      .prepare('INSERT INTO executor_identity VALUES(1,?)')
      .run(key.export({ type: 'pkcs8', format: 'pem' }))
    original.prepare('INSERT INTO skill_receipts VALUES(?,?,?)').run(id, digest, result)
  } finally {
    original.close()
  }
  await chmod(path, 0o600)
  for (const mode of ['read-only', 'writable']) {
    const store = new SkillReceiptStore(f.directory, mode)
    try {
      assert.equal(publicIdentity(store.key), publicIdentity(key))
      assert.deepEqual(store.read(id, digest), { state: 'confirmed', result })
      if (mode === 'writable')
        assert.equal(store.claimMcpRead(randomUUID(), sha256('sample'), 'session', 'holder'), true)
    } finally {
      store.close()
    }
  }
  const reopened = new SkillReceiptStore(f.directory, 'read-only')
  try {
    assert.equal(reopened.acceptsMcpSession('session', 'another holder'), false)
    assert.deepEqual(reopened.read(id, digest), { state: 'confirmed', result })
  } finally {
    reopened.close()
  }
})

test('a registered executor can report unavailable isolation without a run, only to its paired platform', async (t) => {
  const f = await fixture(t)
  const ipc = await mkdtemp('/tmp/teloa-status-')
  t.after(() => rm(ipc, { recursive: true, force: true }))
  const pin = {
    binding: f.binding,
    platformKey: f.platformKey,
    executorKey: f.open().publicKey,
    revision: 1,
  }
  let checks = 0
  const listener = await listenForSkillReceipts(f.directory, ipc, pin, async () => {
    checks++
    return { mode: 'isolation-unavailable' }
  })
  try {
    const query = makeHostQuery(f.platform, randomUUID(), pin)
    const stale = makeHostQuery(f.platform, randomUUID(), { ...pin, revision: 2 })
    const foreign = makeHostQuery(generateKeyPairSync('ed25519').privateKey, randomUUID(), pin)
    for (const invalid of [stale, foreign]) {
      assert.equal((await receiptRequest(ipc, skillHostStatusPath, invalid)).status, 403)
    }
    assert.equal(checks, 0)
    const response = await receiptRequest(ipc, skillHostStatusPath, query)
    assert.equal(response.status, 200)
    assert.deepEqual(response.value.observation, { mode: 'isolation-unavailable' })
    assert.ok(verifyHostStatus(query, response.value))
    assert.equal(checks, 1)
  } finally {
    await listener.close()
  }
})

test('the host refuses an unrelated grant proof, mismatched archive and unbound application before reserving a run', async (t) => {
  const f = await fixture(t)
  const host = f.open()
  const ipc = await mkdtemp('/tmp/teloa-scripts-')
  t.after(() => rm(ipc, { recursive: true, force: true }))
  const pin = {
    binding: f.binding,
    platformKey: f.platformKey,
    executorKey: host.publicKey,
    revision: 1,
  }
  let starts = 0,
    downloads = 0
  const server = await listenForSkillRuns(f.directory, ipc, pin, {
    async open() {
      starts++
      throw Error('unexpected container')
    },
  })
  try {
    const job = f.permit(host)
    const stock = f.permit(host, { script: 'stock' })
    function attempt(permit, contents, sign) {
      return runOnSkillHost(
        ipc,
        permit,
        verifySkillPermit(f.platformKey, permit),
        f.input,
        async () => {
          downloads++
          return contents
        },
        sign,
        f.signal,
      )
    }
    const sign = (check) => signSkillRecheck(f.platform, check)
    await assert.rejects(
      attempt(job, f.archive, () =>
        signSkillRecheck(f.platform, {
          invocationId: randomUUID(),
          nonce: f.platformKey,
          purpose: 'continue',
          permitDigest: sha256('other'),
        }),
      ),
    )
    assert.equal(downloads, 0)
    const changed = Buffer.from(f.archive)
    changed[0] ^= 1
    await assert.rejects(attempt(job, changed, sign))
    await assert.rejects(attempt(stock, f.archive, sign))
    assert.equal(downloads, 2)
    assert.equal(starts, 0)
    for (const permit of [job, stock]) {
      assert.equal(
        (await host.inspect(permit, permit.claim.receiptId, f.signal)).body.state,
        'absent',
      )
    }
  } finally {
    await server.close()
  }
})

test('only the pinned platform, host, team, fixed file and exact input can reserve an invocation', async (t) => {
  const f = await fixture(t)
  let checks = 0
  const host = f.open({
    recheck: async (check) => {
      checks++
      return signSkillRecheck(f.platform, check)
    },
  })
  const job = f.permit(host)
  const run = (p, bytes = f.archive, input = f.input) =>
    host.run(p, randomUUID(), bytes, input, f.signal)
  const foreign = generateKeyPairSync('ed25519').privateKey
  for (const p of [
    signSkillPermit(foreign, job.claim),
    { ...job, claim: { ...job.claim, employeeId: randomUUID() } },
    f.permit(host, { binding: { ...f.binding, teamId: randomUUID() } }),
    f.permit(host, { binding: { ...f.binding, environmentId: randomUUID() } }),
    f.permit(host, { executorKey: publicIdentity(foreign) }),
    f.permit(host, { issuedAt: Date.now() - 10_000, expiresAt: Date.now() - 1 }),
  ])
    await assert.rejects(run(p))
  const substituted = Buffer.from(f.archive)
  substituted[0] ^= 1
  await assert.rejects(run(job, substituted))
  await assert.rejects(run(job, f.archive, { first: 5, second: 3 }))
  assert.equal(checks, 0)
  assert.equal((await host.inspect(job, randomUUID(), f.signal)).body.state, 'absent')
  assert.equal(checks, 1)

  const stale = await f.options.recheck({
    invocationId: job.claim.invocationId,
    permitDigest: verifySkillPermit(f.platformKey, job),
    purpose: 'continue',
    nonce: publicIdentity(foreign),
  })
  const staleHost = f.open({ recheck: async () => stale })
  await assert.rejects(staleHost.run(job, randomUUID(), f.archive, f.input, f.signal))
  await assert.rejects(staleHost.inspect(job, randomUUID(), f.signal))
  assert.equal((await host.inspect(job, randomUUID(), f.signal)).body.state, 'absent')
  if (process.platform !== 'win32') {
    await chmod(f.directory, 0o755)
    assert.throws(() => openTeamSkillHost(f.options), /private state directory/u)
    await chmod(f.directory, 0o700)
  }
})

test(
  'two host instances and a lost receipt run one fixed calculation and recover its signed result',
  { timeout: 90000 },
  async (t) => {
    const f = await fixture(t)
    const docker = createContainerExecutor({
      installationId: randomUUID(),
      image: toolRuntimeImage,
      socketPath: process.env.TELOA_TEST_EXECUTOR_SOCKET ?? '/var/run/docker.sock',
    })
    t.after(() => docker.dispose())
    const opening = Promise.withResolvers(),
      release = Promise.withResolvers()
    let starts = 0
    const driver = {
      async open(...args) {
        starts++
        opening.resolve()
        await release.promise
        return docker.open(...args)
      },
    }
    // The operator owns the directory and pinned binding independently of the relaying Node.
    const host = f.open({ driver }),
      concurrentHost = f.open({ driver })
    const job = f.permit(host)
    assert.equal(host.publicKey, concurrentHost.publicKey)
    const firstId = randomUUID()
    const first = host.run(job, firstId, f.archive, f.input, f.signal)
    try {
      await opening.promise
      const duplicate = await concurrentHost.run(job, randomUUID(), f.archive, f.input, f.signal)
      assert.equal(duplicate.body.state, 'unconfirmed')
      assert.equal(duplicate.result, undefined)
      assert.equal(starts, 1)
    } finally {
      release.resolve()
    }
    const completed = await first
    assert.deepEqual(JSON.parse(completed.result), { total: 8 })
    const recovery = f.open()
    const readId = randomUUID(),
      recovered = await recovery.inspect(job, readId, f.signal)
    const digest = verifySkillPermit(f.platformKey, job)
    assert.equal(recovered.result, completed.result)
    assert.deepEqual(recovered.body, { state: 'confirmed', resultDigest: sha256(recovered.result) })
    assert.ok(verifySkillReceipt(host.publicKey, digest, readId, recovered.body, recovered.proof))
    assert.equal(
      verifySkillReceipt(host.publicKey, digest, firstId, recovered.body, recovered.proof),
      false,
    )
    assert.equal(
      verifySkillReceipt(f.platformKey, digest, readId, recovered.body, recovered.proof),
      false,
    )
    const changed = f.permit(host, { ...job.claim, employeeRevision: 2 })
    await assert.rejects(concurrentHost.run(changed, randomUUID(), f.archive, f.input, f.signal))
    assert.equal(
      (await concurrentHost.run(job, randomUUID(), f.archive, f.input, f.signal)).result,
      completed.result,
    )
    assert.equal(starts, 1)
  },
)

test('an interrupted launch stays unresolved after restart, with a separate fresh check for reading', async (t) => {
  const f = await fixture(t)
  let starts = 0,
    readAllowed = true
  const options = {
    driver: {
      async open() {
        starts++
        throw Error('interrupted')
      },
    },
    recheck: async (check) => {
      if (check.purpose === 'receipt' && !readAllowed) throw Error('read withdrawn')
      return signSkillRecheck(f.platform, check)
    },
  }
  const host = openTeamSkillHost({ ...f.options, ...options })
  const job = f.permit(host)
  try {
    await assert.rejects(host.run(job, randomUUID(), f.archive, f.input, f.signal), /interrupted/u)
  } finally {
    host.close()
  }
  const recovered = f.open(options)
  assert.equal(recovered.publicKey, host.publicKey)
  assert.equal(
    (await recovered.run(job, randomUUID(), f.archive, f.input, f.signal)).body.state,
    'unconfirmed',
  )
  t.mock.timers.enable({ apis: ['Date'], now: job.claim.expiresAt + 1000 })
  assert.equal((await recovered.inspect(job, randomUUID(), f.signal)).body.state, 'unconfirmed')
  await assert.rejects(recovered.run(job, randomUUID(), f.archive, f.input, f.signal))
  readAllowed = false
  await assert.rejects(recovered.inspect(job, randomUUID(), f.signal), /read withdrawn/u)
  assert.equal(starts, 1)
})
