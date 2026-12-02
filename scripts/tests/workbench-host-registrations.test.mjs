import assert from 'node:assert/strict'
import { mkdirSync, mkdtempSync, rmSync, writeFileSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import test from 'node:test'
import { readHostRegistrations } from '../architecture/workbench-host-registrations.mjs'

test('every original host registration needs a distinct migration status backed by its page, sources and evidence', (t) => {
  const root = mkdtempSync(join(tmpdir(), 'workbench-slots-'))
  t.after(() => rmSync(root, { recursive: true, force: true }))
  const directory = join(root, 'inventory')
  mkdirSync(directory)
  mkdirSync(join(root, 'client'))
  for (const name of ['Active.tsx', 'Retained.tsx']) writeFileSync(join(root, 'client', name), '')
  writeFileSync(join(root, 'example.md'), '# Example')
  const sharedSources = [
    '| 原文件 | 原宿主用途 |',
    '| --- | --- |',
    '| `client/index.ts` | 总装配入口 |',
    '| `index.ts:5` | 接线说明 |',
  ].join('\n')
  writeFileSync(join(directory, 'index.md'), '# 原工作台的宿主注册\n\n' + sharedSources)
  const slots = [5, 7, 9, 11].map((line) => ({ path: 'old/index.ts', line }))
  const rows = [
    '| `index.ts:5` | C01 | 已接入 | `Active.tsx` | — | [验收](../example.md#example) |',
    '| `index.ts:7` | S10 | 仅迁源码 | `Retained.tsx` | 待接入或复验、待产品确认 | [验收](../example.md) |',
    '| `index.ts:9` | S10, C01 | 宿主内部 | — | — | [说明](../example.md) |',
    '| `index.ts:11` | C01 | 其他版本 | — | — | [原发行行为](../example.md) |',
  ]
  const read = (text, inputs = ['client/Active.tsx']) => {
    writeFileSync(
      join(directory, 'slots.md'),
      [
        '| 基准文件及行 | 页面 | 迁移状态 | 独立工作台文件 | 后续安排 | 用户操作及证据 |',
        '| --- | --- | --- | --- | --- | --- |',
        text,
        '',
        sharedSources,
      ].join('\n'),
    )
    return readHostRegistrations({
      directory,
      root,
      oldClient: 'old/',
      newClient: 'client/',
      slots,
      inputs: new Set(inputs),
      pages: new Set(['C01', 'S10']),
    })
  }
  const text = rows.join('\n')
  assert.deepEqual(
    read(text).map((slot) => slot.migration.status),
    ['active', 'source-only', 'host-only', 'other-edition'],
  )
  assert.deepEqual(read(text)[0].migration.evidence, ['example.md#example'])
  assert.deepEqual(
    read(text).map((slot) => slot.migration.followUp),
    [[], ['implementation', 'decision'], [], []],
  )
  assert.throws(
    () => read(text.replace('其他版本 | —', '其他版本 | `Active.tsx`')),
    /Unexpected migration target/,
  )
  const open = '待接入或复验、待产品确认'
  assert.deepEqual(read(text.replace(open, '按已定条件开放'))[1].migration.followUp, [
    'conditional',
  ])
  assert.throws(() => read(text.replace(open, '—')), /Wrong follow-up/)
  assert.throws(() => read(text.replace(open, '待处理')), /Unknown follow-up/)
  assert.throws(() => read(text.replace(open, '待产品确认、待产品确认')), /Duplicate follow-up/)
  assert.throws(() => read(rows.slice(1).join('\n')), /coverage/)
  assert.throws(() => read(text + '\n' + rows[0]), /Duplicate original/)
  assert.throws(() => read(text.replace('index.ts:5', 'index.ts:22')), /Unknown original/)
  assert.throws(() => read(text.replace('C01', 'X99')), /Unknown page/)
  assert.throws(
    () => read(text, ['client/Active.tsx', 'client/Retained.tsx']),
    /Wrong bundle state/,
  )
  assert.throws(() => read(text.replace('Retained.tsx', '../example.md')), /external target/)
  assert.throws(
    () => read(text.replace('../example.md', '../missing.md')),
    /Missing registration evidence/,
  )
})
