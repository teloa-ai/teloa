import assert from 'node:assert/strict'
import { generateKeyPairSync, randomUUID } from 'node:crypto'
import test from 'node:test'
import { runApplicationCli } from '../../../packages/teloa/tool-executor/lib/index.js'
import { sampleCli as sample, containerRuntime as runtime } from './cli-fixture.mjs'
import { answerCliCredential } from '../../../packages/teloa/node/lib/local-cli-credential.js'
import {
  cliCredentialPayload,
  openScopedInput,
  publicIdentity,
  scopedKey,
  sha256,
  signCliCredentialChallenge,
} from '../../../packages/teloa/protocol/lib/node/index.js'

test('only the pinned executor can request the selected variable under an unchanged live permit', async (t) => {
  const variable = 'SAMPLE_CLI_ACCOUNT_SCOPE'
  process.env[variable] = randomUUID()
  t.after(() => delete process.env[variable])
  const key = generateKeyPairSync('ed25519').privateKey
  const other = generateKeyPairSync('ed25519').privateKey
  const keys = await scopedKey()
  const digest = sha256(randomUUID())
  const claim = {
    kind: 'application-cli',
    invocationId: randomUUID(),
    executorKey: publicIdentity(key),
    credentialVariable: variable,
  }
  const request = {
    kind: 'cliCredential',
    ticket: randomUUID(),
    permitDigest: digest,
    key: keys.publicKey,
  }
  const signed = signCliCredentialChallenge(key, request)
  const signal = AbortSignal.timeout(8000)
  let checks = 0
  const current = async (check) => {
    checks++
    assert.equal(check.invocationId, claim.invocationId)
    assert.equal(check.permitDigest, digest)
    assert.equal(check.purpose, 'continue')
  }
  for (const bad of [
    signCliCredentialChallenge(other, request),
    { ...signed, ticket: randomUUID() },
    { ...signed, key: (await scopedKey()).publicKey },
  ]) {
    await assert.rejects(answerCliCredential(bad, { claim }, digest, current, signal))
  }
  await assert.rejects(
    answerCliCredential(signed, { claim }, sha256('different permit'), current, signal),
  )
  await assert.rejects(
    answerCliCredential(
      signed,
      { claim: { ...claim, credentialVariable: undefined } },
      digest,
      current,
      signal,
    ),
  )
  assert.equal(checks, 0)
  await assert.rejects(
    answerCliCredential(
      signed,
      { claim },
      digest,
      async () => {
        throw Error('withdrawn')
      },
      signal,
    ),
    /withdrawn/,
  )
  const delivery = await answerCliCredential(signed, { claim }, digest, current, signal)
  assert.equal(checks, 1)
  assert.ok(!JSON.stringify(delivery).includes(process.env[variable]))
  assert.equal(delivery.ticket, request.ticket)
  assert.deepEqual(await openScopedInput(keys.privateKey, cliCredentialPayload, delivery.sealed), {
    ticket: request.ticket,
    permitDigest: digest,
    value: process.env[variable],
  })
  await assert.rejects(
    openScopedInput((await scopedKey()).privateKey, cliCredentialPayload, delivery.sealed),
  )
})

test(
  'managed CLI installs the frozen dependency offline, then receives only the declared arguments in its own container',
  { timeout: 90000 },
  async (t) => {
    const driver = runtime(t)
    const { archives, invoke, label } = sample()
    const reads = []
    let starts = 0
    const ports = {
      assertCurrent: async (signal) => signal.throwIfAborted(),
      beforeStart: async () => {
        starts++
      },
      archive: async (url) => {
        reads.push(url.href)
        return archives.get(url.href)
      },
    }
    const result = await runApplicationCli(driver, invoke, ports, AbortSignal.timeout(60000))
    assert.equal(result.exitCode, 0)
    assert.deepEqual(JSON.parse(result.output), {
      count: 7,
      args: ['--format', 'json', 'count', '--label=' + label, '--units=3', '--scope=local'],
      uid: 1000,
      installedByScript: false,
    })
    assert.equal(starts, 1)
    assert.deepEqual(reads, [...archives.keys()].reverse())
  },
)

test('a changed dependency, unknown flag, mixed-up edition or withdrawn permission cannot start a managed CLI', async () => {
  const { invoke, archives } = sample()
  const impossible = async () => assert.fail('attempted to open a container')
  const driver = { open: impossible }
  const ports = {
    assertCurrent: async () => {},
    beforeStart: impossible,
    archive: async (url) => archives.get(url.href),
  }
  const signal = AbortSignal.timeout(5000)
  for (const parameters of [
    {},
    { label: 'one', units: '3' },
    { label: 'one', units: 1.5 },
    { label: true },
    { label: 'one', scope: 'all groups' },
    { label: 'one', arbitrary: true },
  ]) {
    await assert.rejects(
      runApplicationCli(
        driver,
        { ...invoke, parameters },
        { ...ports, archive: impossible },
        signal,
      ),
      /invalid_application_cli_arguments/,
    )
  }
  await assert.rejects(
    runApplicationCli(driver, { ...invoke, definitionDigest: '0'.repeat(64) }, ports, signal),
    { code: 'executor/invalid-input' },
  )
  await assert.rejects(
    runApplicationCli(driver, { ...invoke, lock: Buffer.from('{}') }, ports, signal),
    /lock_digest_mismatch/,
  )
  await assert.rejects(
    runApplicationCli(
      driver,
      invoke,
      { ...ports, archive: async () => Buffer.from('different content') },
      signal,
    ),
    { code: 'executor/application-package-unavailable' },
  )
  await assert.rejects(
    runApplicationCli(
      driver,
      invoke,
      {
        ...ports,
        assertCurrent: async () => {
          throw Error('permission revoked')
        },
        archive: impossible,
      },
      signal,
    ),
    /permission revoked/,
  )
})

test(
  'a program that prints the literal account credential has its output withheld from the receipt',
  { timeout: 60000 },
  async (t) => {
    const { invoke, archives } = sample({ environmentAccount: true })
    const credential = randomUUID()
    let state = 'preparing'
    const result = await runApplicationCli(
      runtime(t),
      {
        ...invoke,
        credentialVariable: 'SAMPLE_STOCK_TOKEN',
        parameters: { ...invoke.parameters, label: 'echo-selected-credential' },
      },
      {
        assertCurrent: async () => {},
        archive: async (url) => {
          assert.equal(state, 'preparing')
          return archives.get(url.href)
        },
        credentialValue: async () => {
          assert.equal(state, 'preparing')
          state = 'ready'
          return credential
        },
        beforeStart: async () => {
          assert.equal(state, 'ready')
          state = 'issued'
        },
      },
      AbortSignal.timeout(45000),
    )
    assert.deepEqual(result, { exitCode: 0, output: '', outputWithheld: 'credential' })
    assert.equal(state, 'issued')
  },
)

test(
  'a tarball with the expected digest but a different published name is rejected before its operation can start',
  { timeout: 60000 },
  async (t) => {
    const { invoke, archives } = sample({ programName: '@sample-desk/other-counter' })
    const driver = runtime(t)
    let starts = 0
    await assert.rejects(
      runApplicationCli(
        driver,
        invoke,
        {
          assertCurrent: async () => {},
          beforeStart: async () => {
            starts++
          },
          archive: async (url) => archives.get(url.href),
        },
        AbortSignal.timeout(45000),
      ),
      { code: 'executor/application-package-unavailable' },
    )
    assert.equal(starts, 0)
  },
)
