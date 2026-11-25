import assert from 'node:assert/strict'
import { randomUUID } from 'node:crypto'
import test from 'node:test'
import { sha256 } from '../../../packages/teloa/protocol/lib/node/index.js'
import { sampleProgramArchive, sampleProgramManifest } from '../skill-program-sample.mjs'
import {
  createContainerExecutor,
  runSkillProgram,
  toolRuntimeImage,
} from '../../../packages/teloa/tool-executor/lib/index.js'

function runtime(t) {
  const driver = createContainerExecutor({
    installationId: randomUUID(),
    image: toolRuntimeImage,
    socketPath: process.env.TELOA_TEST_EXECUTOR_SOCKET ?? '/var/run/docker.sock',
  })
  t.after(() => driver.dispose())
  return driver
}
function invoke(archive, scriptId, input) {
  return { archive, digest: sha256(archive), invocationId: randomUUID(), scriptId, input }
}
test(
  'a fixed skill calculates in its own container and only its declared operation reaches the application port',
  { timeout: 90000 },
  async (t) => {
    const driver = runtime(t)
    const archive = sampleProgramArchive({ root: 'inventory-1' })
    const signal = AbortSignal.timeout(60000)
    const calls = []
    const ports = {
      assertCurrent: async (cancel) => cancel.throwIfAborted(),
      application: async (call, cancel) => {
        cancel.throwIfAborted()
        calls.push(call)
        return '8 units'
      },
    }
    const total = invoke(archive, 'total', { first: 3, second: 5 })
    assert.deepEqual(JSON.parse(await runSkillProgram(driver, total, ports, signal)), { total: 8 })
    await assert.rejects(
      runSkillProgram(
        driver,
        { ...total, input: { first: Number.MAX_VALUE, second: Number.MAX_VALUE } },
        ports,
        signal,
      ),
      { code: 'executor/skill-result-unconfirmed' },
    )
    assert.equal(calls.length, 0)
    const stock = invoke(archive, 'stock', { label: '合成样品' })
    assert.equal(JSON.parse(await runSkillProgram(driver, stock, ports, signal)), '8 units')
    assert.deepEqual(calls, [
      {
        callId: stock.invocationId + '/skill/1',
        application: 'sample/inventory',
        operation: 'read',
        parameters: { label: '合成样品' },
      },
    ])

    const noOperations = sampleProgramArchive({
      manifest: {
        ...sampleProgramManifest,
        scripts: [{ ...sampleProgramManifest.scripts[1], applications: [] }],
      },
    })
    await assert.rejects(
      runSkillProgram(driver, invoke(noOperations, 'stock', {}), ports, signal),
      { code: 'executor/undeclared-application' },
    )
    await assert.rejects(
      runSkillProgram(driver, { ...stock, digest: '0'.repeat(64) }, ports, signal),
    )
    await assert.rejects(
      runSkillProgram(driver, { ...stock, scriptId: 'scripts/stock.mjs' }, ports, signal),
      { code: 'executor/invalid-input' },
    )
    assert.equal(calls.length, 1)
  },
)

test(
  'withdrawal while a declared application is pending suppresses the result and never sends the call again',
  { timeout: 60000 },
  async (t) => {
    const driver = runtime(t)
    let granted = true,
      calls = 0
    const archive = sampleProgramArchive()
    const call = invoke(archive, 'stock', { label: 'sample' })
    const signal = AbortSignal.timeout(45000)
    const ports = {
      assertCurrent: async (check) => {
        check.throwIfAborted()
        if (!granted) throw Error('withdrawn')
      },
      application: async () => {
        calls++
        granted = false
        return 'obsolete result'
      },
    }
    await assert.rejects(runSkillProgram(driver, call, ports, signal))
    await assert.rejects(runSkillProgram(driver, call, ports, signal))
    assert.equal(calls, 1)
  },
)
