import test from 'node:test'
import assert from 'node:assert/strict'
import { mkdtemp, readdir, readFile, rm, stat } from 'node:fs/promises'
import { tmpdir } from 'node:os'
import { join, resolve } from 'node:path'
import { fileURLToPath } from 'node:url'
import { authorizeSession, probeTeloaChannel } from '../scripts/核对宿主就绪.mjs'
import { startSolarisHostFromEnv } from '../packages/harness-solaris/lib/cli-host.js'

const root = fileURLToPath(new URL('../', import.meta.url))
const forbiddenPatterns = [
  ['@deepseek-ai', '/'].join(''),
  ['dsh-', 'context'].join(''),
]

async function collectFiles(dir, skipRelPrefixes = []) {
  const out = []
  async function walk(current, rel) {
    let entries
    try {
      entries = await readdir(current, { withFileTypes: true })
    } catch {
      return
    }
    for (const ent of entries) {
      const nextRel = rel ? `${rel}/${ent.name}` : ent.name
      if (
        ent.name === 'node_modules' ||
        ent.name === 'lib' ||
        ent.name === '.runtime' ||
        ent.name === '.git' ||
        skipRelPrefixes.some(prefix => nextRel === prefix || nextRel.startsWith(prefix + '/'))
      ) {
        continue
      }
      const full = join(current, ent.name)
      if (ent.isDirectory()) {
        await walk(full, nextRel)
      } else if (ent.isFile() && /\.(?:ts|tsx|js|mjs|cjs|json|yaml|yml|md)$/i.test(ent.name)) {
        out.push({ full, rel: nextRel })
      }
    }
  }
  await walk(dir, '')
  return out
}

test('仓库源码、清单、锁文件与 CI 零遗留历史 DSH 运行时依赖', async () => {
  const rootFiles = ['package.json', 'pnpm-workspace.yaml', 'pnpm-lock.yaml']
  const hits = []
  for (const rel of rootFiles) {
    const text = await readFile(resolve(root, rel), 'utf8')
    for (const needle of forbiddenPatterns) {
      if (text.includes(needle)) hits.push(`${rel} contains ${needle}`)
    }
  }
  for (const folder of ['packages', 'scripts', '.github']) {
    const files = await collectFiles(resolve(root, folder), ['cli/tests/fixtures'])
    for (const file of files) {
      const text = await readFile(file.full, 'utf8')
      for (const needle of forbiddenPatterns) {
        if (text.includes(needle)) hits.push(`${folder}/${file.rel} contains ${needle}`)
      }
    }
  }
  assert.deepEqual(hits, [], '发现遗留 DSH 引用:\n' + hits.join('\n'))
})

test('核心引擎固定为 solaris-agent@2.0.1 且 Node 引擎要求 >=24.0.0', async () => {
  const rootPkg = JSON.parse(await readFile(resolve(root, 'package.json'), 'utf8'))
  const harnessPkg = JSON.parse(await readFile(resolve(root, 'packages/harness-solaris/package.json'), 'utf8'))
  assert.equal(rootPkg.engines?.node, '>=24.0.0')
  assert.equal(harnessPkg.dependencies?.['solaris-agent'], '2.0.1')
  await assert.rejects(stat(resolve(root, 'packages/' + ['harness', 'dsh'].join('-'))), { code: 'ENOENT' })
  await assert.rejects(stat(resolve(root, 'packages/bundle')), { code: 'ENOENT' })
})

test('Solaris 原生宿主可在临时目录无头启动并响应前端外壳、静态产物、模型接口、会话创建与就绪自检', async t => {
  const base = await mkdtemp(join(tmpdir(), 'teloa-solaris-baseline-'))
  t.after(() => rm(base, { recursive: true, force: true }))
  const running = await startSolarisHostFromEnv({
    host: '127.0.0.1',
    port: 0,
    runtimeRoot: join(base, 'runtime'),
    workspaceRoot: join(base, 'workspace'),
    solarisHome: join(base, 'solaris'),
    printStartupUrl: false,
  })
  t.after(() => running.close())

  const cookie = await authorizeSession(running.startupUrl)
  assert.ok(cookie.includes('teloa_session='))
  await probeTeloaChannel(running.origin, cookie)

  const htmlRes = await fetch(running.origin + '/', { headers: { cookie } })
  assert.equal(htmlRes.status, 200)
  const html = await htmlRes.text()
  assert.match(html, /<title>Teloa<\/title>/)
  assert.match(html, /\/assets\/app\.js/)

  const appRes = await fetch(running.origin + '/assets/app.js', { headers: { cookie } })
  assert.equal(appRes.status, 200)
  const appJs = await appRes.text()
  assert.ok(appJs.length > 1000)
  assert.ok(!appJs.includes('window.__ModuleLoader__'))

  const catalogRes = await fetch(running.origin + '/api/solaris/catalog', { headers: { cookie } })
  assert.equal(catalogRes.status, 200)
  const catalogBody = await catalogRes.json()
  assert.ok(Array.isArray(catalogBody.models?.groups))

  const createRes = await fetch(running.origin + '/api/solaris/sessions', {
    method: 'POST',
    headers: { 'content-type': 'application/json', cookie },
    body: JSON.stringify({ title: 'Baseline smoke session' }),
  })
  assert.ok(createRes.status === 200 || createRes.status === 201, `unexpected status ${createRes.status}`)
  const created = await createRes.json()
  assert.equal(typeof created.sessionId, 'string')
  assert.ok(created.sessionId.length > 0)
})
