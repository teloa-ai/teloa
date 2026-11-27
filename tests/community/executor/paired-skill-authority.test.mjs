import assert from 'node:assert/strict'
import { generateKeyPairSync, randomUUID } from 'node:crypto'
import { mkdtemp, rm } from 'node:fs/promises'
import { join, resolve } from 'node:path'
import test from 'node:test'
import { firefox } from 'playwright'
import { workbenchPlugin } from '../../../packages/teloa/platform/lib/domains/workbench/index.js'
import { receiptRequest, startSkillHost } from './receipt-process.mjs'
import {
  NodeJournal,
  TeloaNode,
  listenForPlatform,
} from '../../../packages/teloa/node/lib/index.js'
import {
  canonicalJson,
  chatCapability,
  skillAuthorityCapability,
  filePartBytes,
  localSkillReceipt,
  publicIdentity,
  sha256,
  verifySkillPermit,
  verifySkillReceipt,
} from '../../../packages/teloa/protocol/lib/node/index.js'
import { registerTeamSkillHost } from '../../../packages/teloa/platform/lib/domains/nodes/index.js'
import {
  createContainerExecutor,
  openTeamSkillHost,
  toolRuntimeImage,
} from '../../../packages/teloa/tool-executor/lib/index.js'
import { teamTurnWorker } from '../background/team-turn-worker.mjs'
import { activateTeamEmployee } from '../business-fixture.mjs'
import { until } from '../compose-project.mjs'
import { protocolFixture } from '../protocol-fixture.mjs'
import { openPeer } from '../scripted-node.mjs'
import { sampleProgramArchive, sampleProgramManifest } from '../skill-program-sample.mjs'
import { adoptSkillProgram } from '../skill-program-team.mjs'

for (const dialer of ['platform', 'node']) {
  test(
    'a live team receives a fixed skill permit and rechecks the same invocation with ' +
      dialer +
      ' dialing',
    { timeout: 125000 },
    async (t) => {
      const f = await protocolFixture(t, { pairAssistant: false })
      const appScripts = Array.from({ length: dialer === 'node' ? 8 : 0 }, (_, i) => ({
        ...sampleProgramManifest.scripts.find((script) => script.id === 'stock'),
        id: 'app-' + i,
      }))
      const archive = sampleProgramArchive({
          level: 0,
          manifest: {
            ...sampleProgramManifest,
            scripts: [...appScripts, ...sampleProgramManifest.scripts],
          },
          skillText: '# 合成盘点\n' + 'x'.repeat(filePartBytes),
        }),
        digest = sha256(archive)
      const adopted = await adoptSkillProgram(f, '盘点执行权限', digest)
      const journal = new NodeJournal(':memory:')
      const employee = await activateTeamEmployee(
        f.json,
        { id: adopted.team, employees: adopted.employees },
        f.endpoint,
        journal.key,
        {
          provider: 'openai-compatible',
          model: 'offline-counter',
          url: 'http://127.0.0.1:1/v1',
          secret: { mode: 'none' },
        },
      )
      await employee.peer.stop()
      const binding = employee.pairing.binding
      const hostStatus = async () => (await f.json('GET', adopted.path)).executionHost
      const statusPath = '/api/teams/' + adopted.team + '/skill-host/status'
      const observation = () => f.json('GET', statusPath)
      assert.equal((await fetch(f.base + statusPath)).status, 401)
      assert.equal(
        (await f.api('GET', statusPath + '?asEmployee=' + employee.employee.id)).status,
        403,
      )
      assert.equal((await f.api('GET', statusPath)).status, 404)
      assert.deepEqual(await hostStatus(), {
        registration: 'unregistered',
        lastVerifiedReceiptAt: null,
      })
      const receiptDirectory = await mkdtemp('/tmp/teloa-receipts-')
      t.after(() => rm(receiptDirectory, { recursive: true, force: true }))
      const finish = Promise.withResolvers()
      const turns = []
      const node = new TeloaNode(
        journal,
        employee.pairing,
        async (turn) => {
          turns.push(turn.executionId)
          const context = JSON.parse(turn.text.split('\nWork context: ')[1])
          await finish.promise
          return JSON.stringify({
            action: 'submit',
            report: {
              title: '盘点完成',
              body: '已核对数量',
              basis: context.source.basis,
              evidence: [],
              gaps: [],
            },
          })
        },
        undefined,
        undefined,
        undefined,
        undefined,
        receiptDirectory,
      )
      const docker = createContainerExecutor({
        installationId: randomUUID(),
        image: toolRuntimeImage,
        socketPath: process.env.TELOA_TEST_EXECUTOR_SOCKET ?? '/var/run/docker.sock',
      })
      let starts = 0,
        connections = 0,
        listener,
        connected,
        worker,
        originalCommand,
        closeReader
      const admitted = journal.admit.bind(journal)
      journal.admit = (scope, command) => {
        if (command.action.kind === 'teamWork') originalCommand = command
        return admitted(scope, command)
      }
      const host = openTeamSkillHost({
        directory: join(f.dir, 'trusted-executor'),
        binding,
        platformKey: employee.pairing.platformKey,
        driver: {
          open(...args) {
            starts++
            return docker.open(...args)
          },
        },
        recheck: (check, signal) => node.skillAuthority.recheck(check, signal),
      })
      f.closePeers(async () => {
        finish.resolve()
        await listener?.close()
        await node.stop()
        await connected
        await worker?.close()
        await closeReader?.()
        await docker.dispose()
        host.close()
        journal.close()
      })
      const pin = await registerTeamSkillHost(f.ctx.database, adopted.team, {
        nodeId: binding.nodeId,
        executorKey: host.publicKey,
        previousRevision: 0,
      })
      const noReceipt = {
        registration: 'registered',
        nodeId: binding.nodeId,
        revision: pin.revision,
        lastVerifiedReceiptAt: null,
      }
      assert.deepEqual(await hostStatus(), noReceipt)
      if (dialer === 'node') {
        const older = await openPeer(f.endpoint, employee.pairing, journal.key, {
          versions: [2],
          capabilities: [chatCapability, skillAuthorityCapability],
        })
        try {
          assert.equal(older.version, 2)
          const status = await f.api('GET', statusPath)
          assert.equal(status.status, 409)
          assert.equal((await status.json()).error, 'skill_host_status_not_negotiated')
        } finally {
          await older.stop()
        }
      }
      const openReader = (options) =>
        startSkillHost(join(f.dir, 'trusted-executor'), receiptDirectory, pin, options)
      closeReader = await openReader()
      const login = await f.api('POST', '/api/session/login', { password: 'synthetic owner' })
      const fileHeaders = {
        'content-type': 'application/octet-stream',
        cookie: login.headers.get('set-cookie').split(';')[0],
      }
      const upload = await fetch(f.base + adopted.artifact, {
        method: 'PUT',
        body: archive,
        headers: fileHeaders,
      })
      assert.equal(upload.status, 200)
      await upload.body.cancel()
      const edition = { versionId: adopted.initial.versionId, digest }
      await f.json('POST', adopted.path + '/permissions', {
        requestId: randomUUID(),
        previousRevision: 0,
        granted: true,
        ...edition,
      })
      const path = adopted.path + '/employees/' + employee.employee.id + '/grants'
      const grant = (granted, previousRevision, script = 'total') =>
        f.json('POST', path, {
          requestId: randomUUID(),
          ...edition,
          script,
          installationRevision: 1,
          previousRevision,
          granted,
        })
      await grant(true, 0)
      for (const script of appScripts) await grant(true, 0, script.id)
      const connect = () => {
        connected = node
          .connect(f.endpoint, () => {
            connections++
          })
          .catch(() => {})
      }
      if (dialer === 'platform') {
        listener = await listenForPlatform(node, new URL('ws://127.0.0.1:0/node/control'), {
          onReady: () => {
            connections++
          },
        })
        await f.json('PUT', '/api/nodes/' + binding.nodeId + '/connection', {
          endpoint: listener.endpoint.href,
        })
      } else connect()
      await until(() => connections, Boolean, 'first authenticated socket')
      assert.deepEqual((await observation()).observation, { mode: 'receipts-only' })
      let panel
      if (dialer === 'platform') {
        f.ctx.plugin(workbenchPlugin, { directory: resolve('packages/teloa/workbench/dist') })
        await f.ctx.lifecycle.flush()
        const browser = await firefox.launch()
        t.after(() => browser.close())
        const page = await browser.newPage({ locale: 'zh-CN' })
        await page.request.post(f.base + '/api/session/login', {
          data: { password: 'synthetic owner' },
        })
        await page.goto(f.base + '/#market?extensionDirectory=skills', {
          waitUntil: 'domcontentloaded',
        })
        await page.getByRole('button', { name: /文件核对.*盘点执行权限/ }).click()
        panel = page.getByRole('dialog', { name: '文件核对' })
        await panel.getByRole('button', { name: '核对执行器' }).click()
        await panel.getByText('执行器当前只提供回执查询。', { exact: true }).waitFor()
      }
      const project = await f.json('POST', '/api/projects', {
        requestId: randomUUID(),
        fields: {
          title: '盘点',
          goal: '核对两项合成数量',
          employeeIds: [employee.employee.id],
        },
      })
      const task = await f.json('POST', '/api/projects/' + project.id + '/tasks', {
        requestId: randomUUID(),
        expectedRevision: 0,
        employeeId: employee.employee.id,
        title: '样品总数',
        goal: '核对两项合成数量',
        criteria: '写明数量',
      })
      worker = await teamTurnWorker(f.ctx.database.pool.options.connectionString)
      await until(() => turns[0], Boolean, 'issued project task', 35000)
      const signal = AbortSignal.timeout(45000)
      await assert.rejects(
        node.skillAuthority.list({ ...originalCommand, commandId: randomUUID() }, null, signal),
      )
      let directoryPage = await node.skillAuthority.list(originalCommand, null, signal)
      if (appScripts.length) {
        assert.deepEqual(directoryPage.items, [])
        assert.deepEqual(directoryPage.next, {
          resourceId: adopted.resource,
          script: appScripts.at(-1).id,
        })
        directoryPage = await node.skillAuthority.list(originalCommand, directoryPage.next, signal)
      }
      assert.deepEqual(
        directoryPage.items.map((item) => [
          item.resourceId,
          item.script,
          item.grants.employeeRevision,
        ]),
        [[adopted.resource, 'total', 1]],
      )
      assert.equal(directoryPage.next, null)
      const input = { first: 3, second: 5 }
      const call = {
        executionId: turns[0],
        invocationId: randomUUID(),
        resourceId: adopted.resource,
        versionId: edition.versionId,
        script: 'total',
        artifactDigest: digest,
        inputDigest: sha256(canonicalJson(input)),
      }
      await assert.rejects(
        node.skillAuthority.permit(originalCommand, { ...call, script: 'stock' }, signal),
      )
      await assert.rejects(
        node.skillAuthority.permit({ ...originalCommand, commandId: randomUUID() }, call, signal),
      )
      assert.equal(starts, 0)

      // Lose the real response after the platform transaction has committed its immutable permit.
      const channel = f.ctx.nodes.skillAuthority,
        receive = channel.receive.bind(channel)
      const cut = Promise.withResolvers()
      channel.receive = (socket, b, frame, current) => {
        if (
          frame.request.kind === 'permit' &&
          frame.request.call.invocationId === call.invocationId
        ) {
          channel.receive = receive
          const send = socket.send
          socket.send = function (data, ...args) {
            const reply = JSON.parse(data)
            if (reply.type === 'skillAuthorityResponse' && reply.ticket === frame.ticket) {
              socket.send = send
              cut.resolve(reply.reply)
              socket.terminate()
              return
            }
            return send.call(this, data, ...args)
          }
        }
        return receive(socket, b, frame, current)
      }
      const missing = assert.rejects(node.skillAuthority.permit(originalCommand, call, signal))
      const first = await cut.promise
      assert.equal(first.kind, 'permit')
      await missing
      if (dialer === 'node') {
        await connected
        connect()
      }
      await until(
        () => connections,
        (n) => n >= 2,
        'original team reconnects',
      )
      const permit = await node.skillAuthority.permit(originalCommand, call, signal)
      assert.deepEqual(permit, first.permit)
      assert.equal(permit.claim.employeeId, employee.employee.id)
      assert.equal(permit.claim.taskId, task.taskId)
      const transfer = permit.claim.artifact
      const stored = (
        await f.ctx.database.pool.query(
          'SELECT source_artifact_id FROM team_skill_invocations WHERE id=$1',
          [call.invocationId],
        )
      ).rows[0]
      assert.notEqual(transfer.id, stored.source_artifact_id)
      assert.equal((await f.api('GET', '/api/files/' + transfer.id)).status, 404)
      const parts = []
      const download = f.ctx.files.download.bind(f.ctx.files)
      let revokeOnSecondPart = false
      f.ctx.files.download = async (request, id, number, ...scope) => {
        if (id === transfer.id) {
          parts.push(number)
          if (revokeOnSecondPart && number === 1) {
            revokeOnSecondPart = false
            await grant(false, 1)
          }
        }
        return download(request, id, number, ...scope)
      }
      const received = await node.skillAuthority.readArchive(permit, signal)
      assert.deepEqual(parts, [0, 1])
      assert.deepEqual(received, archive)
      const request = permit.claim.receiptId
      const before = await host.inspect(permit, request, signal)
      assert.equal(before.body.state, 'absent')
      assert.deepEqual(await node.skillAuthority.recoverReceipt(permit, signal), before)
      await assert.rejects(node.skillAuthority.runProgram(permit, input, signal))
      assert.deepEqual(await host.inspect(permit, request, signal), before)
      const result = await host.run(permit, request, received, input, signal)
      assert.deepEqual(JSON.parse(result.result), { total: 8 })
      const permitDigest = verifySkillPermit(employee.pairing.platformKey, permit)
      assert.ok(
        verifySkillReceipt(host.publicKey, permitDigest, request, result.body, result.proof),
      )
      await closeReader()
      closeReader = await openReader()
      assert.deepEqual(await node.skillAuthority.recoverReceipt(permit, signal), result)
      const question = await receiptRequest(receiptDirectory, localSkillReceipt.challenge, permit)
      assert.equal(question.status, 200)
      const confirmation = {
        nonce: question.value.nonce,
        proof: await node.skillAuthority.recheck(question.value, signal),
      }
      const lookup = () => receiptRequest(receiptDirectory, localSkillReceipt.confirm, confirmation)
      assert.deepEqual(await lookup(), { status: 200, value: result })
      assert.deepEqual(await lookup(), { status: 403, value: null })
      assert.equal((await host.inspect(permit, randomUUID(), signal)).result, result.result)
      await assert.rejects(
        node.skillAuthority.recordReceipt(
          permit,
          { state: 'confirmed', resultDigest: sha256('different result') },
          result.proof,
          signal,
        ),
      )
      await node.skillAuthority.recordReceipt(permit, result.body, result.proof, signal)
      await node.skillAuthority.recordReceipt(permit, before.body, before.proof, signal)
      const fact = async () =>
        (
          await f.ctx.database.pool.query(
            'SELECT result_digest,receipt_signature,confirmed_at FROM team_skill_invocations WHERE id=$1',
            [call.invocationId],
          )
        ).rows[0]
      const original = await fact()
      assert.equal(original.result_digest, sha256(result.result))
      assert.equal(original.receipt_signature, result.proof)
      const verified = {
        ...noReceipt,
        lastVerifiedReceiptAt: original.confirmed_at.toISOString(),
      }
      assert.deepEqual(await hostStatus(), verified)
      if (dialer === 'platform') {
        const other = await adoptSkillProgram(f, '独立盘点组', digest)
        const { binding: otherBinding } = await f.json('POST', '/api/nodes', {
          teamId: other.team,
          nodeKey: publicIdentity(generateKeyPairSync('ed25519').privateKey),
        })
        await registerTeamSkillHost(f.ctx.database, other.team, {
          nodeId: otherBinding.nodeId,
          executorKey: host.publicKey,
          previousRevision: 0,
        })
        const prepared = await fetch(f.base + other.artifact, {
          method: 'PUT',
          body: archive,
          headers: fileHeaders,
        })
        assert.equal(prepared.status, 200)
        assert.deepEqual((await prepared.json()).executionHost, {
          ...noReceipt,
          nodeId: otherBinding.nodeId,
        })
      }
      await assert.rejects(
        node.skillAuthority.permit(originalCommand, { ...call, inputDigest: sha256('{}') }, signal),
      )
      revokeOnSecondPart = true
      await assert.rejects(node.skillAuthority.readArchive(permit, signal))
      assert.deepEqual(parts, [0, 1, 0, 1])
      await assert.rejects(host.inspect(permit, randomUUID(), signal))
      await assert.rejects(node.skillAuthority.recoverReceipt(permit, signal))
      await assert.rejects(node.skillAuthority.runProgram(permit, input, signal))
      await grant(true, 2)
      await assert.rejects(node.skillAuthority.readArchive(permit, signal))
      assert.deepEqual(parts, [0, 1, 0, 1])
      await assert.rejects(host.run(permit, randomUUID(), archive, input, signal))
      assert.equal(starts, 1)
      assert.equal(
        (await f.ctx.database.pool.query('SELECT count(*)::int AS n FROM team_skill_invocations'))
          .rows[0].n,
        1,
      )
      const separate = await node.skillAuthority.permit(
        originalCommand,
        {
          ...call,
          invocationId: randomUUID(),
        },
        signal,
      )
      assert.notEqual(separate.claim.artifact.id, transfer.id)
      assert.deepEqual(await node.skillAuthority.readArchive(separate, signal), archive)
      await closeReader()
      closeReader = await openReader({ scripts: true })
      const live = await observation()
      assert.equal(live.observation.mode, 'scripts')
      assert.ok(Date.parse(live.observation.isolationCheckedAt) <= Date.parse(live.observedAt))
      if (panel) {
        await panel.getByRole('button', { name: '核对执行器' }).click()
        await panel.getByText('执行器可以运行隔离脚本。', { exact: true }).waitFor()
        assert.equal(
          await panel
            .locator('time[datetime="' + live.observation.isolationCheckedAt + '"]')
            .count(),
          1,
        )
      }
      await assert.rejects(
        node.skillAuthority.runProgram(separate, { first: 1, second: 2 }, signal),
      )
      const originalRecord = node.skillAuthority.recordReceipt.bind(node.skillAuthority)
      let lostConfirmation = false
      node.skillAuthority.recordReceipt = async (p, body, proof, caller) => {
        if (
          !lostConfirmation &&
          p.claim.invocationId === separate.claim.invocationId &&
          body.state === 'confirmed'
        ) {
          lostConfirmation = true
          throw Error('Confirmation lost after the host saved its result')
        }
        return originalRecord(p, body, proof, caller)
      }
      await assert.rejects(
        node.skillAuthority.runProgram(separate, input, signal),
        /Confirmation lost/,
      )
      assert.equal(lostConfirmation, true)
      assert.deepEqual(await hostStatus(), verified)
      // Recover with a new read-only process. It cannot start Docker or repeat the calculation.
      await closeReader()
      assert.equal((await f.api('GET', statusPath)).status, 409)
      closeReader = await openReader()
      assert.deepEqual((await observation()).observation, { mode: 'receipts-only' })
      if (panel) {
        await panel.getByRole('button', { name: '核对执行器' }).click()
        await panel.getByText('执行器当前只提供回执查询。', { exact: true }).waitFor()
      }
      const recovered = await node.skillAuthority.runProgram(separate, input, signal)
      assert.deepEqual(JSON.parse(recovered.result), { total: 8 })
      assert.ok(
        verifySkillReceipt(
          host.publicKey,
          verifySkillPermit(pin.platformKey, separate),
          separate.claim.receiptId,
          recovered.body,
          recovered.proof,
        ),
      )
      const latest = await hostStatus()
      assert.ok(
        Date.parse(latest.lastVerifiedReceiptAt) > Date.parse(verified.lastVerifiedReceiptAt),
      )
      finish.resolve()
      await until(
        () => f.json('GET', '/api/teams/' + adopted.team + '/assignments/' + task.taskId),
        (r) => r.state === 'awaiting-review',
        'original task delivered',
      )
      assert.deepEqual(turns, [call.executionId])
      await node.skillAuthority.recordReceipt(permit, result.body, result.proof, signal)
      assert.deepEqual(await fact(), original)
      assert.deepEqual(await hostStatus(), latest)
      await f.ctx.database.pool.query(
        "UPDATE execution_file_grants SET expires_at=now()-interval '1 hour' WHERE file_id=$1",
        [transfer.id],
      )
      await f.ctx.database.pool.query(
        "UPDATE execution_files SET touched_at=now()-interval '2 days' WHERE id=$1",
        [transfer.id],
      )
      await f.ctx.files.collect()
      assert.equal(
        (
          await f.ctx.database.pool.query('SELECT staged FROM execution_files WHERE id=$1', [
            transfer.id,
          ])
        ).rows[0].staged,
        false,
      )
      await f.ctx.files.content.verify({ ...transfer, id: stored.source_artifact_id })
      // Re-registering the same public key still creates a new registration. Its history starts empty.
      const waiting = Promise.withResolvers(),
        release = Promise.withResolvers()
      const observe = node.skillAuthority.observeHost.bind(node.skillAuthority)
      node.skillAuthority.observeHost = async (frame) => {
        waiting.resolve()
        await release.promise
        return observe(frame)
      }
      const lateStatus = f.api('GET', statusPath)
      try {
        await waiting.promise
        await registerTeamSkillHost(f.ctx.database, adopted.team, {
          nodeId: binding.nodeId,
          executorKey: null,
          previousRevision: pin.revision,
        })
      } finally {
        release.resolve()
        node.skillAuthority.observeHost = observe
      }
      assert.equal((await lateStatus).status, 404)
      assert.deepEqual(await hostStatus(), {
        registration: 'unregistered',
        lastVerifiedReceiptAt: null,
      })
      assert.equal((await f.api('GET', statusPath)).status, 404)
      await registerTeamSkillHost(f.ctx.database, adopted.team, {
        nodeId: binding.nodeId,
        executorKey: host.publicKey,
        previousRevision: pin.revision + 1,
      })
      assert.deepEqual(await hostStatus(), { ...noReceipt, revision: pin.revision + 2 })
      const oldQuery = new URLSearchParams({ node: binding.nodeId, revision: String(pin.revision) })
      assert.equal((await f.api('GET', statusPath + '?' + oldQuery)).status, 409)
      // The process still holds its original pin. A re-registration requires the new receipt.
      assert.equal((await f.api('GET', statusPath)).status, 409)
    },
  )
}
