import assert from 'node:assert/strict'
import { randomUUID } from 'node:crypto'
import { test } from 'node:test'
import { employeeDialogueFixture } from './employee-dialogue-fixture.mjs'
import { changeFixture } from './background/record-change-fixture.mjs'

const fixed = ({ documentId, version, digest }) => ({ documentId, version, digest })
const shareChange = (revision, change) => ({
  requestId: randomUUID(),
  expectedRevision: revision,
  change,
})
const original = (f, body) =>
  f.json('POST', '/api/materials', {
    requestId: randomUUID(),
    source: { kind: 'authored' },
    title: '项目校核说明',
    format: 'text',
    body,
  })

test(
  'project dialogue references are fixed, private to the project, and invalidated by the exact share and membership',
  { timeout: 130000 },
  async (t) => {
    const f = await employeeDialogueFixture(t),
      a = await f.staff('资料发起组'),
      doc = await original(f, '项目条款：只交付第一版。'),
      other = await original(f, '同名的私人文件。')
    await f.json('POST', '/api/materials/' + doc.documentId + '/versions', {
      requestId: randomUUID(),
      expectedVersion: 1,
      title: '项目校核说明',
      format: 'text',
      body: '第二版：个人草案。',
    })
    const touched = [],
      referenced = [],
      prompts = []
    const started = Promise.withResolvers(),
      resume = Promise.withResolvers()
    t.after(() => resume.resolve())
    const call = { kind: 'read', ...fixed(doc), offset: 0 }
    const b = await f.staff('独立校核组', {
      driver: async (turn) => {
        const refs = await turn.materials.call({ kind: 'references' })
        referenced.push(refs.items.map(fixed))
        prompts.push(turn.text)
        if (turn.text.endsWith('挂起原执行')) {
          started.resolve()
          await resume.promise
          await assert.rejects(turn.materials.call(call))
          return '旧成员执行已经停止读取'
        }
        const visible = await turn.materials.call({ kind: 'list' })
        assert.deepEqual(visible.items, [])
        assert.equal(
          (await turn.materials.call({ kind: 'search', query: '项目条款' })).items.length,
          0,
        )
        await assert.rejects(turn.materials.call({ ...call, ...fixed(other) }))
        if (!refs.items.length) {
          await assert.rejects(turn.materials.call(call))
          return '当前没有共享版本'
        }
        assert.equal(turn.materials.canEdit, false)
        const passage = await turn.materials.call(call)
        touched.push(passage.text)
        return '已核对项目条款。'
      },
    })
    const fields = {
      title: '需要跨团队校核',
      goal: '使用明确交付材料',
      employeeIds: [a.employee.id, b.employee.id],
      leaderId: a.employee.id,
    }
    const p = await f.json('POST', '/api/projects', { requestId: randomUUID(), fields })
    const root = '/api/projects/' + p.id,
      path = root + '/materials'
    const add = (n) => f.json('POST', path, shareChange(n, { kind: 'add', editions: [fixed(doc)] }))
    await add(0)
    const share = (await f.json('GET', path + '?asEmployee=' + a.employee.id)).items[0].id
    const memoryRoot = '/api/memories/project/' + p.id
    const note = await f.json('POST', memoryRoot, {
      requestId: randomUUID(),
      contributorId: a.employee.id,
      title: '校核约定',
      body: '按移交时版本校核',
      evidence: [[{ kind: 'material', ...fixed(doc) }]],
    })
    const projectNotes = async () =>
      (await f.json('GET', memoryRoot + '?asEmployee=' + b.employee.id)).items.map((i) => i.id)
    assert.deepEqual(await projectNotes(), [note.id])
    const project = await f.open(b, p.id),
      personal = await f.open(b)
    const first = await f.send(project.id, '先核对这个项目')
    const sourceRoot = '/conversations/' + project.id
    const history = sourceRoot + '/material-sources?from=1&through=9223372036854775807'
    const sources = await f.json('GET', history)
    assert.equal(sources.items.length, 1)
    const source = sources.items[0]
    const exact = sourceRoot + '/messages/' + first.reply.id + '/material-sources/' + source.id
    const excerpts = await f.json('GET', exact)
    assert.equal(excerpts.items[0].text, '项目条款：只交付第一版。')
    assert.deepEqual(touched, ['项目条款：只交付第一版。'])
    assert.ok(prompts.at(-1).includes('按移交时版本校核'))
    await f.send(personal.id, '核对个人对话范围')
    assert.deepEqual(referenced, [[fixed(doc)], []])
    await f.json('POST', path, shareChange(1, { kind: 'remove', shareId: share }))
    assert.deepEqual((await f.json('GET', history)).items, [])
    assert.equal((await f.api('GET', exact)).status, 404)
    assert.deepEqual(await projectNotes(), [])
    await f.send(project.id, '在撤回之后继续')
    assert.ok(!prompts.at(-1).includes('按移交时版本校核'))
    assert.ok(!prompts.at(-1).includes('已核对项目条款。'))
    await add(2)
    assert.equal((await f.api('GET', exact)).status, 404)
    await f.send(project.id, '读取重新分享的版本')
    assert.equal((await f.json('GET', history)).items.length, 1)
    const reading = f.send(project.id, '挂起原执行')
    try {
      await started.promise
      await f.json(
        'POST',
        root + '/changes',
        shareChange(3, { kind: 'settings', fields: { ...fields, employeeIds: [a.employee.id] } }),
      )
      assert.deepEqual((await f.json('GET', history)).items, [])
      await f.json('POST', root + '/changes', shareChange(4, { kind: 'settings', fields }))
    } finally {
      resume.resolve()
    }
    await reading
    assert.deepEqual((await f.json('GET', history)).items, [])
    await f.send(project.id, '重新入组后的新执行')
    assert.equal((await f.json('GET', history)).items.length, 1)
    assert.equal(touched.length, 3)
  },
)

test(
  'a project employee task can read a shared edition without admitting it to the team or giving edit authority',
  { timeout: 120000 },
  async (t) => {
    const x = await changeFixture(t),
      f = x.f,
      doc = await original(f, '任务只采用这一份项目依据。')
    const entered = Promise.withResolvers(),
      proceed = Promise.withResolvers(),
      errors = []
    t.after(() => proceed.resolve())
    let refs, passage
    const { path } = await x.start(
      (basis) => async (turn) => {
        entered.resolve()
        try {
          assert.ok(turn.text.includes('简报只交给本项目的承办员工。'))
          const context = JSON.parse(turn.text.split('\nWork context: ')[1])
          assert.equal(context.projectRules[0].body, '办理时附上文档版本。')
          assert.equal(context.projectRules[0].version, 1)
          await proceed.promise
          refs = await turn.materials.call({ kind: 'references' })
          assert.deepEqual(refs.items.map(fixed), [fixed(doc)])
          const teamList = await turn.materials.call({ kind: 'list' })
          assert.deepEqual(teamList.items, [])
          assert.equal(turn.materials.canEdit, false)
          passage = await turn.materials.call({ kind: 'read', ...fixed(doc), offset: 0 })
          return x.report(basis)
        } catch (error) {
          errors.push(error)
          throw error
        }
      },
      undefined,
      async (project) => {
        await f.json('POST', '/api/projects/' + project.id + '/background', {
          requestId: randomUUID(),
          expectedVersion: 0,
          body: '简报只交给本项目的承办员工。',
        })
        await f.json('POST', '/api/projects/' + project.id + '/rules', {
          requestId: randomUUID(),
          action: 'create',
          topic: '交付规范',
          body: '办理时附上文档版本。',
        })
      },
    )
    try {
      await entered.promise
      const { brief } = await f.json('GET', path)
      await f.json(
        'POST',
        '/api/projects/' + brief.projectId + '/materials',
        shareChange(0, { kind: 'add', editions: [fixed(doc)] }),
      )
    } finally {
      proceed.resolve()
    }
    await x.waitReport(path, errors)
    assert.equal(passage.text, '任务只采用这一份项目依据。')
    assert.equal(
      (await f.json('GET', path + '/materials?asEmployee=' + x.employee.id)).items.length,
      0,
    )
    assert.deepEqual(
      (await f.json('GET', x.root + '/materials?asEmployee=' + x.employee.id)).items,
      [],
    )
  },
)
