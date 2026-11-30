import assert from 'node:assert/strict'
import { randomUUID } from 'node:crypto'
import { readFile } from 'node:fs/promises'
import { test } from 'node:test'
import { TeloaNode } from '../../packages/teloa/node/lib/index.js'
import { sha256 } from '../../packages/teloa/protocol/lib/node/index.js'
import { resourceKinds } from '../../packages/teloa/protocol/lib/index.js'
import { protocolFixture } from './protocol-fixture.mjs'
import { recordTeam, inventoryPackage } from './business-fixture.mjs'
import { until } from './compose-project.mjs'

test(
  'resource draft review binds the selected version, target and owner; no formal resources exist until adoption',
  { timeout: 150000 },
  async (t) => {
    const f = await protocolFixture(t),
      target = await protocolFixture(t, { pairAssistant: false })
    const { json, api } = f,
      path = '/api/resource-drafts'
    const bundle = JSON.parse(
      await readFile('team-packages/teams/teloa/security-operations/1.1.0/team.json', 'utf8'),
    )
    bundle.resources.push({
      kind: 'extension',
      source: 'example',
      key: 'reading-menu',
      version: '1.0.0',
      title: '阅读目录',
      description: '合成扩展定义',
      dependencies: [],
      definition: {
        runtime: 'dsh',
        artifact: 'reading-menu',
        artifactVersion: '1.0.0',
        digest: sha256('example menu'),
      },
    })
    const document = JSON.stringify(bundle)
    const reply = '这段仅供本人参考。\n' + document + '\n仅限自己查看的附注。'
    const peer = new TeloaNode(f.journal, f.pairing, async () => reply),
      ready = Promise.withResolvers(),
      connected = peer.connect(f.endpoint, ready.resolve)
    f.closePeers(async () => {
      await peer.stop()
      await connected
    })
    await ready.promise
    const conversation = await json('POST', '/conversations/assistant')
    const run = await json('POST', '/conversations/' + conversation.id + '/messages', {
      requestId: randomUUID(),
      text: '整理团队资源定义',
    })
    const assistant = (
      await until(
        () => json('GET', '/conversations/' + conversation.id + '/messages'),
        (v) => v.messages.some((m) => m.id === run.replyMessageId),
        'confirmed reply',
      )
    ).messages.find((m) => m.id === run.replyMessageId)
    const start = assistant.body.indexOf(document)
    const source = {
      kind: 'assistant-message',
      conversationId: conversation.id,
      messageId: assistant.id,
      start,
      end: start + document.length,
      digest: sha256(document),
    }
    const create = {
      requestId: randomUUID(),
      title: '设备工作团队',
      teamId: null,
      origin: 'home',
      source,
    }
    const before = (await json('GET', '/api/teams')).teams.length
    assert.equal((await api('POST', path, create, '')).status, 401)
    assert.equal((await api('POST', path + '?asEmployee=' + randomUUID(), create)).status, 403)
    assert.equal(
      (await api('POST', path, { ...create, source: { ...source, digest: '0'.repeat(64) } }))
        .status,
      409,
    )
    assert.equal(
      (await api('POST', path, { ...create, source: { ...source, messageId: run.inputMessageId } }))
        .status,
      404,
    )
    const first = await json('POST', path, create),
      root = path + '/' + first.id
    assert.deepEqual(await json('POST', path, create), first)
    const draft = await json('GET', root)
    assert.equal(draft.document, document)
    assert.equal(draft.source.messageId, assistant.id)
    assert.equal(draft.originMessageId, assistant.id)
    assert.equal((await json('GET', path + '?team=new')).items[0].document, undefined)
    assert.equal((await target.api('GET', root)).status, 404)
    let p = await json('POST', root + '/preview', { expectedRevision: 1 })
    assert.deepEqual([...new Set(p.resources.map((r) => r.kind))].sort(), [...resourceKinds].sort())
    assert.equal((await json('GET', '/api/teams')).teams.length, before)
    assert.equal(p.canAdopt, false)
    assert.deepEqual(
      p.unavailablePlugins.map((entry) => entry.key),
      ['reading-menu'],
    )
    const blocked = await api('POST', root + '/adopt', {
      requestId: randomUUID(),
      expectedRevision: 1,
      previewDigest: p.previewDigest,
      createAnother: false,
    })
    assert.equal(blocked.status, 422)
    assert.equal((await blocked.json()).error, 'team_dsh_plugin_unavailable')
    assert.equal((await json('GET', '/api/teams')).teams.length, before)
    const supported = {
      ...bundle,
      resources: bundle.resources.filter((r) => r.kind !== 'extension'),
    }
    const revised = {
      requestId: randomUUID(),
      expectedRevision: 1,
      title: '核验后的设备团队',
      source: { kind: 'manual', document: JSON.stringify(supported) },
    }
    const edit = await json('PUT', root, revised)
    const original = await json('GET', root + '/editions/1')
    assert.equal(original.source.messageId, assistant.id)
    assert.equal(original.document, document)
    assert.deepEqual(
      (await json('GET', root + '/editions')).items.map((e) => e.revision),
      [2, 1],
    )
    assert.deepEqual(await json('PUT', root, revised), edit)
    assert.equal(
      (await api('PUT', root, { ...revised, requestId: randomUUID(), title: '另一草稿' })).status,
      409,
    )
    assert.equal(
      (
        await api('POST', root + '/adopt', {
          requestId: randomUUID(),
          expectedRevision: 2,
          previewDigest: p.previewDigest,
          createAnother: false,
        })
      ).status,
      409,
    )
    p = await json('POST', root + '/preview', { expectedRevision: 2 })
    const confirm = {
      requestId: randomUUID(),
      expectedRevision: 2,
      previewDigest: p.previewDigest,
      createAnother: false,
    }
    const [one, two] = await Promise.all([
      json('POST', root + '/adopt', confirm),
      json('POST', root + '/adopt', confirm),
    ])
    assert.deepEqual(one, two)
    assert.equal(one.status, 'adopted')
    assert.equal((await json('GET', '/api/teams')).teams.length, before + 1)
    const team = await json('GET', '/api/teams/' + one.teamId)
    assert.equal(team.name, revised.title)
    for (const r of team.resources) assert.equal(r.enabled, false)
    assert.equal(
      (await api('POST', root + '/adopt', { ...confirm, createAnother: true })).status,
      409,
    )
    assert.equal((await json('GET', root)).preparationId, one.preparationId)
    const exp = '/api/teams/' + one.teamId + '/exports',
      offer = { version: '1.0.0', title: '跟岗模板', description: '只含可分发资源', materials: [] }
    const preview = await json('POST', exp + '/preview', offer),
      response = await api('POST', exp + '/download', { ...offer, digest: preview.digest })
    assert.equal(response.status, 200)
    const exported = await response.text()
    for (const forbidden of [
      one.teamId,
      draft.id,
      source.messageId,
      '仅限自己查看的附注',
      '这段仅供本人参考',
    ])
      assert.ok(!exported.includes(forbidden))
    const adopted = await recordTeam(target.json, '接收方', { kind: 'file', document: exported })
    assert.deepEqual(
      [...new Set(adopted.resources.map((r) => r.resource.kind))].sort(),
      resourceKinds.filter((kind) => kind !== 'extension').sort(),
    )
    assert.notEqual(adopted.environmentId, team.environmentId)
    assert.notEqual(adopted.employees[0].id, team.employees[0].id)

    const add = async (title, doc) =>
      json('POST', path, {
        requestId: randomUUID(),
        teamId: one.teamId,
        title,
        origin: 'business',
        source: { kind: 'manual', document: doc },
      })
    const invalid = await add('未完成的手稿', '{')
    assert.equal(
      (await api('POST', path + '/' + invalid.id + '/preview', { expectedRevision: 1 })).status,
      422,
    )
    const stop = { requestId: randomUUID(), expectedRevision: 1 },
      stopped = await json('POST', path + '/' + invalid.id + '/discard', stop)
    assert.deepEqual(await json('POST', path + '/' + invalid.id + '/discard', stop), stopped)
    assert.equal(
      (await api('PUT', path + '/' + invalid.id, { ...revised, requestId: randomUUID() })).status,
      409,
    )
    const next = JSON.parse(inventoryPackage().document),
      newDraft = await add('选入记录类型', JSON.stringify(next)),
      np = path + '/' + newDraft.id
    const kind = next.resources.find((r) => r.kind === 'record-type')
    const selected = [
        { source: kind.source, key: kind.key, version: kind.version, kind: kind.kind },
      ],
      input = { expectedRevision: 1, selected }
    const view = await json('POST', np + '/preview', input),
      yes = {
        ...input,
        requestId: randomUUID(),
        createAnother: false,
        previewDigest: view.previewDigest,
      }
    assert.equal((await api('POST', np + '/adopt', { ...yes, selected: undefined })).status, 409)
    assert.equal(view.resources.length, 1)
    const competing = await add('另一页加入同版', JSON.stringify(next)),
      cp = path + '/' + competing.id
    const cpv = await json('POST', cp + '/preview', input)
    await json('POST', cp + '/adopt', {
      ...yes,
      requestId: randomUUID(),
      previewDigest: cpv.previewDigest,
    })
    assert.equal((await api('POST', np + '/adopt', yes)).status, 409)
    const updated = await json('POST', np + '/preview', input)
    assert.equal(updated.reused.length, 1)
    await json('POST', np + '/adopt', { ...yes, previewDigest: updated.previewDigest })
    const after = await json('GET', '/api/teams/' + one.teamId)
    assert.equal(after.resources.length, team.resources.length + 1)
    assert.equal((await json('GET', path + '?team=' + one.teamId)).items.length, 3)

    // Only explicit saves leave a card; manual revisions and later adoption keep their own history.
    const cardPath =
      '/conversations/' +
      conversation.id +
      '/draft-cards?from=' +
      assistant.cursor +
      '&through=' +
      assistant.cursor
    const saved = { id: first.id, title: create.title, revision: 1, targetTeamId: null, source }
    assert.deepEqual(await json('GET', cardPath), {
      conversationId: conversation.id,
      items: [saved],
      next: null,
    })
    assert.equal((await api('GET', cardPath, undefined, '')).status, 401)
    assert.equal((await api('GET', cardPath + '&asEmployee=' + randomUUID())).status, 403)
    assert.equal((await target.api('GET', cardPath)).status, 404)
    assert.equal((await api('GET', cardPath + '&after=wrong')).status, 400)
    const sameName = await json('POST', path, { ...create, requestId: randomUUID() })
    await json('PUT', path + '/' + sameName.id, {
      requestId: randomUUID(),
      expectedRevision: 1,
      title: create.title,
      source,
    })
    assert.deepEqual(
      (await json('GET', cardPath)).items.map((r) => [r.id, r.revision]).sort(),
      [
        [first.id, 1],
        [sameName.id, 2],
      ].sort(),
    )
    const ids = new Set([first.id, sameName.id])
    while (ids.size < 65)
      ids.add((await json('POST', path, { ...create, requestId: randomUUID() })).id)
    const pageOne = await json('GET', cardPath)
    assert.equal(pageOne.items.length, 64)
    const pageTwo = await json('GET', cardPath + '&after=' + pageOne.next)
    assert.equal(pageTwo.next, null)
    assert.equal(pageTwo.items.length, 1)
    assert.deepEqual(new Set([...pageOne.items, ...pageTwo.items].map((r) => r.id)), ids)

    const nextRun = await json('POST', '/conversations/' + conversation.id + '/messages', {
      requestId: randomUUID(),
      text: '再核对一次同一份定义',
    })
    const nextReply = (
      await until(
        () => json('GET', '/conversations/' + conversation.id + '/messages'),
        (v) => v.messages.some((m) => m.id === nextRun.replyMessageId),
        'second confirmed reply',
      )
    ).messages.find((m) => m.id === nextRun.replyMessageId)
    const nextCards =
      '/conversations/' +
      conversation.id +
      '/draft-cards?from=' +
      nextReply.cursor +
      '&through=' +
      nextReply.cursor
    assert.equal((await json('GET', nextCards)).items.length, 0)
    await json('PUT', path + '/' + sameName.id, {
      requestId: randomUUID(),
      expectedRevision: 2,
      title: create.title,
      source: { ...source, messageId: nextReply.id },
    })
    const [nextCard] = (await json('GET', nextCards)).items
    const fromSecondReply = await json('GET', path + '/' + sameName.id)
    assert.equal(fromSecondReply.source.messageId, nextReply.id)
    assert.equal(fromSecondReply.originMessageId, assistant.id)
    assert.equal(nextCard.id, sameName.id)
    assert.equal(nextCard.revision, 3)
    const range = (await json('GET', cardPath)).items
    const originalCard =
      range.find((r) => r.id === sameName.id) ??
      (await json('GET', cardPath + '&after=' + pageOne.next)).items.find(
        (r) => r.id === sameName.id,
      )
    assert.equal(originalCard.revision, 2)
  },
)

test(
  'a private assistant can suggest portable resources, but its answer never adopts or overwrites an edited draft',
  { timeout: 90000 },
  async (t) => {
    const f = await protocolFixture(t),
      pkg = inventoryPackage().document,
      gate = Promise.withResolvers(),
      started = Promise.withResolvers()
    const handler = async () => {
      throw Error('expected the tool-free question path')
    }
    let count = 0
    handler.answerQuestion = async (turn) => {
      assert.ok(!('workspace' in turn) && !('nativeSessionId' in turn) && !('materials' in turn))
      assert.ok(turn.text.includes('teloa.team/v1'))
      assert.ok(!turn.text.includes('unrelated-private-text'))
      count++
      if (count === 2) {
        started.resolve()
        await gate.promise
      }
      return pkg
    }
    const node = new TeloaNode(f.journal, f.pairing, handler),
      ready = Promise.withResolvers(),
      connection = node.connect(f.endpoint, ready.resolve)
    f.closePeers(async () => {
      gate.resolve()
      await node.stop()
      await connection
    })
    await ready.promise
    const initial = await f.json('POST', '/api/resource-drafts', {
      requestId: randomUUID(),
      title: '设备档案',
      teamId: null,
      origin: 'home',
      source: { kind: 'manual', document: '' },
    })
    const path = '/api/resource-drafts/' + initial.id,
      instruction = {
        requestId: randomUUID(),
        expectedRevision: 1,
        instruction: '为设备档案设计团队定义',
      }
    const question = await f.json('POST', path + '/questions', instruction)
    const read = (id) => f.json('GET', path + '/questions/' + id)
    const proposed = await until(
      () => read(question.id),
      (x) => x.state === 'completed',
      'assistant proposal',
    )
    assert.equal(proposed.savedExcerpt, null)
    assert.equal((await f.json('POST', path + '/questions', instruction)).id, question.id)
    assert.equal(count, 1)
    assert.equal((await f.json('GET', path)).document, '')
    assert.equal((await f.json('GET', '/api/teams')).teams.length, 1)
    const capture = (q) => ({
      kind: 'draft-answer',
      questionId: q.id,
      start: 0,
      end: pkg.length,
      digest: sha256(pkg),
    })
    await f.json('PUT', path, {
      requestId: randomUUID(),
      expectedRevision: 1,
      title: '设备档案',
      source: capture(question),
    })
    const savedExcerpt = { revision: 2, start: 0, end: pkg.length, digest: sha256(pkg) }
    assert.deepEqual((await read(question.id)).savedExcerpt, savedExcerpt)
    const second = await f.json('POST', path + '/questions', {
      ...instruction,
      expectedRevision: 2,
      requestId: randomUUID(),
    })
    await started.promise
    await f.json('PUT', path, {
      requestId: randomUUID(),
      expectedRevision: 2,
      title: '人工修订',
      source: { kind: 'manual', document: pkg },
    })
    gate.resolve()
    await until(
      () => read(second.id),
      (x) => x.state === 'completed',
      'late suggestion visible only to owner',
    )
    assert.equal(
      (
        await f.api('PUT', path, {
          requestId: randomUUID(),
          expectedRevision: 3,
          title: '替换',
          source: capture(second),
        })
      ).status,
      404,
    )
    assert.equal((await f.json('GET', path)).title, '人工修订')
    assert.equal((await read(second.id)).savedExcerpt, null)
    assert.deepEqual((await read(question.id)).savedExcerpt, savedExcerpt)
    assert.equal(
      (await f.api('GET', path + '/questions/' + question.id, undefined, '')).status,
      401,
    )
    const history = await f.json('GET', path + '/questions')
    assert.deepEqual(
      history.items.map((q) => q.id),
      [second.id, question.id],
    )
    assert.deepEqual(
      (await f.json('GET', path + '/questions?before=' + history.items[0].position)).items.map(
        (q) => q.id,
      ),
      [question.id],
    )
    assert.equal((await f.api('GET', path + '/questions?before=old')).status, 400)
    assert.equal((await f.json('GET', '/api/teams')).teams.length, 1)
  },
)
