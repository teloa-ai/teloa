import test from 'node:test'
import assert from 'node:assert/strict'
import { readFile, readdir } from 'node:fs/promises'
import { relative, sep } from 'node:path'
import { fileURLToPath } from 'node:url'
import { parse } from 'yaml'
import { workspacePackages } from '../scripts/architecture/workspace.mjs'

const root = new URL('../', import.meta.url)
const manifest = JSON.parse(await readFile(new URL('package.json', root), 'utf8'))
const filesOf = (command) =>
  [...command.matchAll(/"(tests\/[^"\n]+\.test\.(?:js|mjs))"/g)].map((match) => match[1])

test('原工程对照测试使用无遗漏、无重复的明确文件清单', async () => {
  const repo = manifest.scripts['test:repo:legacy']
  assert.ok(repo.startsWith('node --test '))
  assert.doesNotMatch(repo, /\*/)
  const selected = [...filesOf(repo)]
  const expected = (await readdir(new URL('tests/', root)))
    .filter((file) => /\.test\.(?:js|mjs)$/.test(file))
    .map((file) => 'tests/' + file)
  assert.equal(new Set(selected).size, selected.length, '每份根测试只能归入一组')
  assert.deepEqual(selected.sort(), expected.sort(), '新增根测试必须显式选择正式工程或私有原型组')
})

test('原工程测试入口保留版本、组合安全、容器与数据准备守卫', () => {
  const repo = new Set(filesOf(manifest.scripts['test:repo:legacy']))
  for (const file of [
    'DSH版本声明',
    'DSH组合安全钉',
    'Dockerfile复制源',
    'container-config',
    'container-proxy',
    '正式数据准备边界',
  ]) {
    assert.ok(repo.has('tests/' + file + '.test.js'), file)
  }
})

test('CI 在新包检出中检查仓库，原工程对照在准备 DSH 后单独运行', async () => {
  const workflow = parse(await readFile(new URL('.github/workflows/ci.yml', root), 'utf8'))
  const job = workflow.jobs.tests
  const steps = job.steps.map((step) => step.run?.trim())
  const current = steps.indexOf('pnpm test:repo')
  const build = steps.indexOf('pnpm build:legacy')
  const prepare = steps.indexOf('pnpm setup:dsh')
  const legacy = steps.indexOf('pnpm test:repo:legacy')
  assert.ok(current >= 0 && build > current && prepare > build && legacy > prepare)
  assert.equal(job.steps[current].if, "matrix.suite == 'community' && matrix.shard == 1")
  assert.equal(job.steps[legacy].if, "matrix.suite == 'checks'")
  assert.ok(!steps.includes('pnpm test:prototype'))
})

test('正式契约与业务测试入口包含现有的模块测试', async () => {
  const backend = JSON.parse(await readFile(new URL('packages/backend/package.json', root), 'utf8'))
  assert.ok(
    manifest.scripts['test:contract']
      .split(/\s+/u)
      .includes('tests/community/node-protocol-versions.test.mjs'),
    '默认契约测试须验证真实 Node 的协议协商和回执接续',
  )
  for (const [directory, command, prefix] of [
    ['packages/teloa/sdk/tests/', manifest.scripts['test:contract'], 'packages/teloa/sdk/tests/'],
    [
      'packages/contract/tests/',
      manifest.scripts['test:contract:legacy'],
      'packages/contract/tests/',
    ],
    ['packages/backend/tests/', backend.scripts.test, 'tests/'],
    [
      'packages/client/ui-workbench/tests/',
      manifest.scripts['test:bindings'],
      'packages/client/ui-workbench/tests/',
    ],
  ]) {
    const patterns = command.split(/\s+/)
    for (const file of (await readdir(new URL(directory, root))).filter((file) =>
      file.endsWith('.test.mjs'),
    )) {
      assert.ok(
        patterns.includes(prefix + file) || patterns.includes(prefix + '*.test.mjs'),
        directory + file + ' 必须由正式入口执行',
      )
    }
  }
})

test('每个有测试的工作区包均有正式根命令且由公开 CI 执行', async () => {
  const workflow = parse(await readFile(new URL('.github/workflows/ci.yml', root), 'utf8'))
  const executed = new Set()
  for (const job of Object.values(workflow.jobs)) {
    for (const step of job.steps ?? []) {
      for (const match of (step.run ?? '').matchAll(
        /^\s*pnpm\s+(?:run\s+)?(test:[\w:-]+)(?=\s|$)/gmu,
      ))
        executed.add(match[1])
    }
  }
  const repository = fileURLToPath(root)
  const missing = []
  for (const { dir, manifest: item } of workspacePackages(repository)) {
    if (!item.scripts?.test) continue
    const directory = relative(repository, dir).split(sep).join('/')
    const covered = Object.entries(manifest.scripts).some(
      ([name, command]) =>
        executed.has(name) &&
        command.split('&&').some((step) => {
          const args = step.trim().split(/\s+/u)
          if (args[0] === 'node' && args.includes('--test'))
            return args.some((arg) => arg.startsWith(directory + '/tests/'))
          return (
            args[0] === 'pnpm' &&
            args.at(-1) === 'test' &&
            args.some((arg, i) => arg === '--filter' && args[i + 1] === item.name)
          )
        }),
    )
    if (!covered) missing.push(item.name)
  }
  assert.deepEqual(missing, [], '工作区包不能只有各自的 test 命令却没有正式 CI 入口')
})
