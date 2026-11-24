import assert from 'node:assert/strict'
import { generateKeyPairSync, randomUUID } from 'node:crypto'
import { readFile, rm, writeFile } from 'node:fs/promises'
import { join, resolve } from 'node:path'
import { firefox } from 'playwright'
import { workbenchPlugin } from '../../packages/teloa/platform/lib/domains/workbench/index.js'
import { test } from 'node:test'
import { setTimeout as delay } from 'node:timers/promises'
import { TeloaNode } from '../../packages/teloa/node/lib/index.js'
import {
  contentDigest,
  filePartBytes,
  requestProof,
  sha256,
} from '../../packages/teloa/protocol/lib/node/index.js'
import { protocolFixture } from './protocol-fixture.mjs'
import { checkPinnedAttachment, recordTeam } from './business-fixture.mjs'
import { openPeer } from './scripted-node.mjs'

test(
  'execution-scoped HTTP transfers survive a partial upload and preserve ordered multibyte conversation history',
  { timeout: 120_000 },
  async (t) => {
    const { dir, journal, ctx, endpoint, base, api, json, pairing, closePeers } =
      await protocolFixture(t)
    let peer, node, connection
    closePeers(async () => {
      if (peer) await peer.stop()
      if (node) await node.stop()
      if (connection) await connection
    })
    const conversation = await json('POST', '/conversations', {})
    const messages = '/conversations/' + conversation.id + '/messages'
    peer = await openPeer(endpoint, pairing, journal.key)
    const run = await json('POST', messages, {
      requestId: randomUUID(),
      text: 'synthetic partial transfer',
    })
    const cmd = await peer.receive('command')
    assert.equal(journal.admit(pairing.binding, cmd), 'accepted')
    const emit = async (data) => {
      const event = journal.append(pairing.binding, run.executionId, data)
      peer.send(event)
      assert.equal((await peer.receive('received')).through, event.seq)
    }
    await emit({ kind: 'started' })
    const longText = '证据🔎'.repeat(60_000)
    const event = journal.append(pairing.binding, run.executionId, {
      kind: 'messageCommitted',
      messageId: run.replyMessageId,
      text: longText,
    })
    const bytes = Buffer.from(JSON.stringify(event.data))
    const file = { id: event.eventId, digest: sha256(bytes), bytes: bytes.length }
    const offer = {
      type: 'fileOffer',
      executionId: run.executionId,
      file,
      purpose: { kind: 'event', eventId: event.eventId, seq: event.seq },
    }
    const grantFor = async (frame) => {
      peer.send(frame)
      return peer.receive('fileGrant')
    }
    const httpFile = async (grant, method, suffix, value, options = {}) => {
      const path = '/node/files/' + grant.file.id + (suffix ? '/' + suffix : '')
      const digest = options.digest ?? sha256(value ?? '')
      const token = options.token ?? grant.token
      return fetch(base + path, {
        method,
        headers: {
          authorization: 'Bearer ' + token,
          'x-teloa-proof': requestProof(options.key ?? journal.key, token, method, path, digest),
          ...(value ? { 'content-digest': contentDigest(digest) } : {}),
        },
        ...(value ? { body: value } : {}),
      })
    }
    let grant = await grantFor(offer)
    const chunk = (n) => bytes.subarray(n * filePartBytes, (n + 1) * filePartBytes)
    const last = Math.ceil(bytes.length / filePartBytes) - 1
    assert.ok(last >= 2)
    assert.equal(
      (
        await httpFile(grant, 'PUT', 'parts/' + last, chunk(last), {
          key: generateKeyPairSync('ed25519').privateKey,
        })
      ).status,
      403,
    )
    assert.equal(
      (await httpFile(grant, 'PUT', 'parts/' + last, chunk(last), { digest: sha256('other') }))
        .status,
      422,
    )
    assert.equal((await httpFile(grant, 'PUT', 'parts/' + last, chunk(last))).status, 200)
    assert.equal((await httpFile(grant, 'PUT', 'parts/' + last, chunk(last))).status, 200)
    assert.equal(
      (await httpFile(grant, 'PUT', 'parts/' + last, Buffer.alloc(chunk(last).length))).status,
      409,
    )
    assert.equal((await httpFile(grant, 'POST', 'complete')).status, 409)
    const progress = await httpFile(grant, 'GET', '')
    assert.equal(progress.status, 200)
    assert.deepEqual(await progress.json(), {
      executionId: run.executionId,
      file,
      complete: false,
      received: [last],
    })
    assert.equal(
      (
        await httpFile(grant, 'GET', '', undefined, {
          key: generateKeyPairSync('ed25519').privateKey,
        })
      ).status,
      403,
    )
    assert.equal((await json('GET', messages)).messages.length, 1)
    await peer.stop()
    peer = await openPeer(endpoint, pairing, journal.key)
    assert.equal((await peer.receive('reconcile')).through, 1)
    peer.send(journal.snapshot(pairing.binding, run.executionId))
    assert.deepEqual(await peer.receive('command'), cmd)
    peer.send({
      type: 'ack',
      executionId: run.executionId,
      commandId: cmd.commandId,
      status: 'duplicate',
    })
    grant = await grantFor(offer)
    assert.deepEqual(grant.received, [last])
    for (let i = 0; i < last; i++)
      assert.equal((await httpFile(grant, 'PUT', 'parts/' + i, chunk(i))).status, 200)
    const whole = await httpFile(grant, 'POST', 'complete')
    assert.equal(whole.status, 200)
    assert.deepEqual((await whole.json()).file, file)
    assert.deepEqual(await (await httpFile(grant, 'GET', '')).json(), {
      executionId: run.executionId,
      file,
      complete: true,
      received: [],
    })
    assert.deepEqual((await peer.receive('fileReceipt')).file, file)
    assert.equal((await grantFor(offer)).complete, true)
    const referenced = { ...event, data: { kind: 'fileRef', file } }
    peer.send(referenced)
    assert.equal((await peer.receive('received')).through, 2)
    peer.send(referenced)
    assert.equal((await peer.receive('received')).through, 2)
    assert.equal((await api('GET', '/api/files/' + file.id)).status, 404)
    const data = Buffer.from([0, 255, 127, 8, 37])
    const attachment = { id: randomUUID(), bytes: data.length, digest: sha256(data) }
    const output = {
      type: 'fileOffer',
      executionId: run.executionId,
      file: attachment,
      purpose: { kind: 'attachment', name: 'evidence.bin' },
    }
    const attachmentGrant = await grantFor(output)
    assert.equal(
      (await httpFile(attachmentGrant, 'PUT', 'parts/0', data, { token: grant.token })).status,
      403,
    )
    assert.equal((await httpFile(attachmentGrant, 'PUT', 'parts/0', data)).status, 200)
    assert.equal((await httpFile(attachmentGrant, 'POST', 'complete')).status, 200)
    assert.deepEqual((await peer.receive('fileReceipt')).file, attachment)
    const publicPath = '/api/files/' + attachment.id
    const target = await recordTeam(json, '合成文件接收团队'),
      list = '/conversations/' + conversation.id + '/files'
    const share = {
      source: { kind: 'file', fileId: attachment.id, executionId: run.executionId },
      target: { kind: 'team', id: target.id },
    }
    assert.equal((await api('GET', publicPath)).status, 404)
    assert.deepEqual(await json('GET', list), { items: [], next: null, total: 0 })
    assert.equal((await api('POST', '/api/publications/preview', share)).status, 404)
    await emit({ kind: 'outputCommitted', file: attachment })
    assert.equal((await api('GET', list, undefined, '')).status, 401)
    assert.equal((await api('GET', '/conversations/' + randomUUID() + '/files')).status, 404)
    assert.deepEqual((await json('GET', list)).items, [
      { ...attachment, executionId: run.executionId, title: 'evidence.bin' },
    ])
    const unused = await json('POST', '/conversations', {})
    assert.deepEqual((await json('GET', '/conversations/' + unused.id + '/files')).items, [])
    assert.equal(
      (
        await api('POST', '/api/publications/preview', {
          ...share,
          source: { ...share.source, executionId: randomUUID() },
        })
      ).status,
      404,
    )
    const visible = await json('POST', '/api/publications/preview', share)
    const publication = await json('POST', '/api/publications', {
      ...share,
      requestId: randomUUID(),
      digest: visible.digest,
    })
    const scope = '/api/publications/' + publication.id
    const fixed = (await json('GET', scope)).content.files[0]
    assert.notEqual(fixed.id, attachment.id)
    assert.deepEqual(
      Buffer.from(await (await api('GET', scope + '/files/' + fixed.id)).arrayBuffer()),
      data,
    )
    assert.equal((await api('GET', scope + '/files/' + attachment.id)).status, 404)
    assert.equal((await api('GET', publicPath, undefined, '')).status, 401)
    const publicFile = await api('GET', publicPath)
    assert.equal(publicFile.headers.get('content-digest'), contentDigest(attachment.digest))
    assert.deepEqual(Buffer.from(await publicFile.arrayBuffer()), data)
    await checkPinnedAttachment(ctx, api, json, attachment, data, endpoint)
    const partial = { ...attachment, id: randomUUID() }
    const partialOffer = { ...output, file: partial },
      partialGrant = await grantFor(partialOffer)
    assert.equal((await httpFile(partialGrant, 'PUT', 'parts/0', data)).status, 200)
    await ctx.database.pool.query(
      "UPDATE execution_files SET touched_at=now()-interval '2 days' WHERE id=ANY($1::uuid[])",
      [[partial.id, attachment.id, file.id]],
    )
    await ctx.database.pool.query(
      "UPDATE execution_file_grants SET expires_at=now()-interval '1 second' WHERE file_id=ANY($1::uuid[])",
      [[partial.id, attachment.id, file.id]],
    )
    await ctx.files.collect()
    assert.equal((await httpFile(partialGrant, 'POST', 'complete')).status, 403)
    const restarted = await grantFor(partialOffer)
    assert.deepEqual(restarted.received, [])
    assert.equal(restarted.complete, false)
    assert.equal((await api('GET', publicPath)).status, 200)
    const empty = { id: randomUUID(), bytes: 0, digest: sha256('') },
      emptyGrant = await grantFor({ ...output, file: empty })
    assert.equal((await httpFile(emptyGrant, 'POST', 'complete')).status, 200)
    assert.deepEqual((await peer.receive('fileReceipt')).file, empty)
    const incorrect = { ...attachment, id: randomUUID(), digest: sha256('mismatch') },
      incorrectGrant = await grantFor({ ...output, file: incorrect })
    assert.equal((await httpFile(incorrectGrant, 'PUT', 'parts/0', data)).status, 200)
    assert.equal((await httpFile(incorrectGrant, 'POST', 'complete')).status, 422)
    await emit({ kind: 'completed' })
    await peer.stop()
    peer = undefined
    assert.equal((await json('GET', messages)).messages[1].body, longText)
    assert.equal((await json('GET', publicPath + '/metadata')).executionId, run.executionId)
    assert.equal((await json('GET', list)).total, 1)
    assert.equal((await api('GET', list + '?asEmployee=' + randomUUID())).status, 403)
    ctx.plugin(workbenchPlugin, { directory: resolve('packages/teloa/workbench/dist') })
    await ctx.lifecycle.flush()
    const browser = await firefox.launch()
    try {
      const context = await browser.newContext({
        locale: 'zh-CN',
        viewport: { width: 1440, height: 900 },
      })
      await context.request.post(base + '/api/session/login', {
        data: { password: 'synthetic owner' },
      })
      const page = await context.newPage()
      await page.goto(base + '/#conversation=' + conversation.id)
      await page.getByRole('button', { name: '工作概览', exact: true }).click()
      const card = page
        .locator('[data-work-overview] [data-teloa-artifact-row]')
        .filter({ hasText: 'evidence.bin' })
      await card.getByRole('button').first().click()
      await page.getByRole('dialog').getByRole('heading', { name: 'evidence.bin' }).waitFor()
      await page
        .getByRole('dialog')
        .locator('[data-evidence-id="' + attachment.id + '"]')
        .waitFor()
      await page.locator('[data-artifact-close]').click()
      const downloaded = page.waitForEvent('download')
      await card.getByRole('button').last().click()
      const result = await downloaded
      assert.equal(result.suggestedFilename(), 'evidence.bin')
      assert.deepEqual(await readFile(await result.path()), data)
    } finally {
      await browser.close()
    }
    const saved = await ctx.database.pool.query(
      'SELECT payload FROM execution_events WHERE id=$1',
      [file.id],
    )
    assert.deepEqual(saved.rows[0].payload, referenced)

    // Exercise the real Node's upload and download clients and its per-conversation arrival order.
    const bigInput = '项目📂'.repeat(40000)
    const reply = '反馈📎'.repeat(70000)
    const observed = []
    node = new TeloaNode(journal, pairing, async (turn) => {
      observed.push(turn.text)
      if (turn.text === bigInput) {
        turn.onText(reply)
        return reply
      }
      return 'received second'
    })
    const ready = Promise.withResolvers()
    connection = node.connect(endpoint, ready.resolve)
    await ready.promise
    const fresh = await json('POST', '/conversations', {})
    const path = '/conversations/' + fresh.id + '/messages'
    const first = await json('POST', path, { requestId: randomUUID(), text: bigInput })
    const second = await json('POST', path, { requestId: randomUUID(), text: 'second' })
    for (const item of [first, second]) {
      const until = Date.now() + 15000
      let state
      do {
        state = (await json('GET', '/executions/' + item.executionId)).state
        if (state === 'completed') break
        await delay(40)
      } while (Date.now() < until)
      assert.equal(state, 'completed')
    }
    assert.deepEqual(
      observed.map((s) => sha256(s)),
      [sha256(bigInput), sha256('second')],
    )
    const history = (await json('GET', path)).messages
    assert.equal(sha256(history.find((m) => m.id === first.replyMessageId).body), sha256(reply))
    assert.equal(history.find((m) => m.id === second.replyMessageId).body, 'received second')
    const stored = await ctx.database.pool.query(
      "SELECT purpose->>'kind' AS kind,complete FROM execution_files WHERE execution_id=$1 ORDER BY kind",
      [first.executionId],
    )
    assert.deepEqual(stored.rows, [
      { kind: 'event', complete: true },
      { kind: 'input', complete: true },
    ])
    const grantInput = {
      environmentId: pairing.binding.environmentId,
      tool: 'synthetic-registry',
      action: 'register',
      target: 'test-registry',
      account: 'synthetic-owner',
    }
    const toolGrant = await json('POST', '/api/tool-grants', grantInput)
    const task = await json('POST', '/conversations/' + fresh.id + '/work', {
      requestId: randomUUID(),
      title: 'Synthetic large parameters',
      parameters: { query: bigInput },
      grantId: toolGrant.id,
    })
    const location = join(dir, 'sealed', task.operationId, 'content')
    const original = await readFile(location)
    const decision = '/api/approvals/' + task.approvalId + '/decisions',
      parameters = { decision: 'approved', digest: task.digest }
    await rm(location)
    assert.equal((await api('POST', decision, parameters)).status, 409)
    await writeFile(location, Buffer.alloc(original.length))
    assert.equal((await api('POST', decision, parameters)).status, 409)
    assert.equal(
      (
        await ctx.database.pool.query(
          'SELECT count(*)::int AS n FROM approval_decisions WHERE approval_id=$1',
          [task.approvalId],
        )
      ).rows[0].n,
      0,
    )
    await writeFile(location, original)
    assert.equal((await api('POST', decision, parameters)).status, 200)
  },
)
