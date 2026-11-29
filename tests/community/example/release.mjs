import assert from 'node:assert/strict'
import { randomUUID } from 'node:crypto'
import { mkdir, writeFile } from 'node:fs/promises'
import { join } from 'node:path'
import { parseArgs } from 'node:util'
import { isolatedCompose, until } from '../compose-project.mjs'
import { launchLoopbackFirefox } from '../loopback-browser.mjs'
import { firstTeamFromBundle } from './first-use.mjs'
import { readRelease, verifyRelease } from '../release-versions.mjs'

const { values } = parseArgs({
  options: {
    platform: { type: 'string' },
    node: { type: 'string' },
    worker: { type: 'string' },
    evidence: { type: 'string' },
  },
})
const deploy = isolatedCompose({
  ...values,
  files: [join(import.meta.dirname, 'compose.yaml')],
  environment: { TELOA_TEST_BROWSER_INGRESS: join(import.meta.dirname, 'browser-ingress.mjs') },
})
let browser
const pg = (sql) =>
  deploy.compose([
    'exec',
    '-T',
    'database',
    'psql',
    '-XAt',
    '-U',
    'postgres',
    '-d',
    'teloa',
    '-v',
    'ON_ERROR_STOP=1',
    '-c',
    sql,
  ])
try {
  await deploy.compose(['up', '-d', '--no-build', '--pull', 'never'])
  for (const network of ['control', 'data'])
    assert.equal(
      await deploy.docker([
        'network',
        'inspect',
        deploy.project + '_' + network,
        '--format',
        '{{.Internal}}',
      ]),
      'true',
    )
  assert.equal(
    await pg(
      'SELECT (SELECT count(*) FROM team_package_cache),(SELECT count(*) FROM official_team_catalog),(SELECT count(*) FROM teams)',
    ),
    '0|0|0',
  )
  const clients = JSON.parse(
    await deploy.docker([
      'network',
      'inspect',
      deploy.project + '_browser',
      '--format',
      '{{json .Containers}}',
    ]),
  )
  assert.equal(Object.keys(clients).length, 1)
  assert.equal(Object.values(clients)[0].Name, deploy.project + '-offline-browser-1')
  const base = await deploy.address('offline-browser', 3080)
  await until(
    () =>
      fetch(base + '/api/session')
        .then((r) => r.ok)
        .catch(() => false),
    Boolean,
    'isolated platform',
  )
  const secret = await deploy.compose([
    'exec',
    '-T',
    'platform',
    'node',
    'lib/server.js',
    'setup-code',
  ])
  browser = await launchLoopbackFirefox()
  const context = await browser.newContext({
    locale: 'zh-CN',
    viewport: { width: 1280, height: 860 },
  })
  const unexpected = []
  await context.route('**/*', (route) => {
    if (new URL(route.request().url()).origin === base) return route.continue()
    unexpected.push(new URL(route.request().url()).origin)
    return route.abort()
  })
  const page = await context.newPage()
  const {
    cards,
    example: info,
    get,
  } = await firstTeamFromBundle({
    page,
    base,
    setupCode: secret,
    password: 'synthetic ' + randomUUID(),
    teamName: '离线验收团队',
  })
  await verifyRelease({
    args: ['--project', deploy.project],
    mode: 'compose',
    base,
    get,
    evidence: values.evidence,
  })
  await assert.rejects(
    readRelease(['--project', 'teloa-test-missing-' + randomUUID()]),
    /Expected one platform container/,
  )
  const revisions = await pg(
    "SELECT count(*),count(DISTINCT version),count(DISTINCT digest),min(digest) FROM team_preparations WHERE mode='new-team'",
  )
  assert.equal(revisions, '2|1|1|' + info.package.digest)
  const counts = await pg(
    'SELECT count(*) FILTER(WHERE t.is_example),count(*) FILTER(WHERE NOT t.is_example) FROM business_record_index r JOIN teams t ON t.id=r.team_id',
  )
  assert.equal(counts, '3|0')
  assert.equal(await pg('SELECT count(*) FROM team_resource_bindings'), '0')
  assert.deepEqual(unexpected, [])
  // This disposable installation is removed below. Check a real gap before discarding it.
  await pg('UPDATE teloa_migrations SET version=0 WHERE version=2')
  try {
    await assert.rejects(
      readRelease(['--project', deploy.project]),
      /business migration history has a gap/,
    )
  } finally {
    await pg('UPDATE teloa_migrations SET version=2 WHERE version=0')
  }
  const evidence = {
    networks: { control: 'internal', data: 'internal' },
    initialCatalogCache: 0,
    initialTeams: 0,
    package: info.package,
    exampleDigest: info.exampleDigest,
    exampleRecords: 3,
    formalRecords: 0,
    formalBindings: 0,
    exampleCards: cards,
    browserExternalRequests: unexpected.length,
  }
  if (values.evidence) {
    await mkdir(values.evidence, { recursive: true })
    await writeFile(
      join(values.evidence, 'offline-first-use.json'),
      JSON.stringify(evidence, null, 2) + '\n',
    )
  }
  process.stdout.write(JSON.stringify(evidence) + '\n')
} finally {
  try {
    await browser?.close()
  } finally {
    await deploy.compose(['down', '-v', '--remove-orphans'])
  }
}
