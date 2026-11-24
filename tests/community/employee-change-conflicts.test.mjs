import assert from 'node:assert/strict'
import { randomUUID } from 'node:crypto'
import { test } from 'node:test'
import { changeFixture } from './background/record-change-fixture.mjs'

test(
  'an edition pins every base, is refused across teams, and applies all or none even after a rejected or stale decision',
  { timeout: 110000 },
  async (t) => {
    const x = await changeFixture(t),
      { f, a, b } = x,
      errors = []
    const original = x.draft('notes', '周报台账修订', [
      [a, '甲调整'],
      [b, '乙调整'],
    ])
    const alternate = x.draft('declined', '另一份建议', [[b, '乙候选']])
    let change, declined, separate
    const { task, path } = await x.start((basis) => async (turn) => {
      try {
        const call = turn.recordChanges
        assert.equal(typeof call, 'function')
        assert.equal(turn.recordEntry, undefined)
        await assert.rejects(call(x.draft('foreign', '错团队', [[x.foreign, '其他改动']])))
        await assert.rejects(
          call(
            x.draft('mixed', '混合输入', [
              [a, '甲调整'],
              [x.foreign, '其他改动'],
            ]),
          ),
        )
        await assert.rejects(
          call(
            x.draft('dup', '重复对象', [
              [a, '甲调整'],
              [a, '不同改动'],
            ]),
          ),
        )
        const first = await call(original)
        const revised = { ...original, title: '最新周报台账修订', expectedRevision: 1 }
        const latest = await call(revised)
        assert.equal(latest.revision, 2)
        assert.equal(first.changeId, latest.changeId)
        assert.notEqual(first.digest, latest.digest)
        assert.deepEqual(await call(original), first)
        await assert.rejects(call({ ...revised, title: '同版异文' }))
        await assert.rejects(call(x.submit(first)))
        change = await call(x.submit(latest))
        assert.deepEqual(await call(x.submit(latest)), change)
        declined = await call(x.submit(await call(alternate)))
        separate = await call(
          x.submit(await call(x.draft('single', '单项更正', [[a, '唯一被采用的更正']]))),
        )
        const after = await call(x.draft('revoked', '撤权前的草稿', [[a, '其他建议']]))
        await f.json('DELETE', x.grants + '/' + x.firstGrant.id)
        await x.allow()
        await assert.rejects(call(x.submit(after)))
        await assert.rejects(call(x.draft('new-right', '重新授权', [[a, '不应产生的修改']])))
        return x.report(basis)
      } catch (err) {
        errors.push(err)
        throw err
      }
    })
    await x.waitReport(path, errors)
    const base = (id) => x.changes + '/' + id,
      action = (row, value) => f.json('POST', base(row.changeId) + '/decisions', value)
    assert.equal((await f.json('GET', x.changes + '?task=' + task)).items.length, 4)
    const review = x.decision(declined, 'reject')
    assert.equal((await action(declined, review)).state, 'rejected')
    assert.deepEqual(await action(declined, review), {
      changeId: declined.changeId,
      revision: declined.revision,
      digest: declined.digest,
      state: 'rejected',
    })
    assert.equal(
      (await f.api('POST', base(declined.changeId) + '/decisions', x.decision(declined, 'adopt')))
        .status,
      409,
    )
    assert.equal((await x.read(b.recordId)).current.version, 1)
    await x.write('本人对第二条做了另外的更正', b)
    const old = await f.json('GET', base(change.changeId) + '?revision=1')
    assert.equal(old.currentRevision, 2)
    assert.equal(old.revision, 1)
    assert.equal(old.title, '周报台账修订')
    assert.equal(old.state, 'draft')
    assert.equal(old.results, null)
    assert.equal((await f.api('GET', base(change.changeId) + '?revision=99')).status, 404)
    assert.equal((await f.api('GET', base(change.changeId) + '?revision=0')).status, 400)
    const expired = await f.json('GET', base(change.changeId))
    assert.equal(expired.state, 'expired')
    assert.equal(expired.edits.length, 2)
    assert.equal(expired.results, null)
    assert.equal((await action(change, x.decision(change, 'adopt'))).state, 'expired')
    assert.equal((await x.read(a.recordId)).current.version, 1)
    assert.equal((await x.read(b.recordId)).current.version, 2)
    assert.equal(
      (await f.json('GET', '/workbench/attention')).items.find(
        (i) => i.sourceId === change.changeId,
      ).category,
      'record-change-expired',
    )
    await f.json('POST', x.root + '/lifecycle', {
      requestId: randomUUID(),
      expectedRevision: 0,
      action: 'archive',
    })
    const same = x.decision(separate, 'adopt')
    const accepted = await Promise.all([action(separate, same), action(separate, same)])
    assert.deepEqual(accepted[0], accepted[1])
    assert.equal(accepted[0].state, 'adopted')
    assert.equal((await x.read(a.recordId)).current.version, 2)
    assert.equal((await x.read(a.recordId)).current.fields.title, '唯一被采用的更正')
    assert.equal(
      (
        await f.api('POST', base(separate.changeId) + '/decisions', {
          ...same,
          digest: '0'.repeat(64),
        })
      ).status,
      409,
    )
  },
)
