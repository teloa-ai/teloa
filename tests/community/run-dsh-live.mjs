import assert from 'node:assert/strict'
import { spawnSync } from 'node:child_process'
import { randomUUID } from 'node:crypto'
import { createRequire } from 'node:module'
import { fileURLToPath, pathToFileURL } from 'node:url'

async function exerciseDriver() {
  const require = createRequire('/opt/teloa/node/package.json')
  const { createDshDriver } = await import(
    pathToFileURL(require.resolve('@teloa/node-dsh-adapter')).href
  )
  const chunks = []
  for await (const chunk of process.stdin) chunks.push(chunk)
  const key = Buffer.concat(chunks).toString()
  assert.ok(key.length, 'model credential required')
  const run = createDshDriver({
    home: '/tmp/dsh-home',
    workspace: '/work',
    modelKey: async () => key,
    allowedTools: [],
  })
  const conversationId = randomUUID()
  const marker = 'TELOA-' + randomUUID().slice(0, 8)
  const prompts = [
    'The synthetic marker for this session is ' +
      marker +
      '. Reply with exactly this marker. Use no tools.',
    'Repeat only the synthetic marker from my previous message. Use no tools.',
  ]
  let nativeSessionId
  for (const [index, text] of prompts.entries()) {
    let observed,
      preview = '',
      fragments = 0
    const final = await run({
      conversationId,
      executionId: randomUUID(),
      text,
      nativeSessionId,
      signal: AbortSignal.timeout(90_000),
      onSession(id) {
        observed = id
      },
      onText(delta, reset) {
        if (reset) preview = ''
        else if (delta) {
          preview += delta
          fragments++
        }
      },
    })
    assert.ok(observed)
    if (index)
      assert.equal(observed, nativeSessionId, 'second turn must adopt the same native session')
    assert.ok(fragments > 0, 'provider must emit provisional text')
    assert.ok(preview.includes(marker), 'stream must include the synthetic marker')
    assert.ok(final.includes(marker), 'committed response must include the synthetic marker')
    nativeSessionId = observed
    console.log(
      JSON.stringify({
        conversationId,
        turn: index + 1,
        fragments,
        resumed: index > 0,
        matched: true,
      }),
    )
  }
}

if (process.argv[2] === '--inside-verification-node') {
  await exerciseDriver()
} else {
  const key = process.env.DEEPSEEK_API_KEY
  assert.ok(key, 'Set DEEPSEEK_API_KEY for the opt-in real model verification')
  const image = process.argv[2] ?? 'teloa-node:verification'
  const name = 'teloa-model-test-' + randomUUID()
  const args = [
    'run',
    '--name',
    name,
    '--rm',
    '-i',
    '--user',
    'node',
    '--read-only',
    '--cap-drop',
    'ALL',
    '--security-opt',
    'no-new-privileges',
    '--tmpfs',
    '/work:uid=1000,gid=1000,mode=0700',
    '--tmpfs',
    '/tmp:exec,mode=1777',
    '--mount',
    'type=bind,readonly,src=' + fileURLToPath(import.meta.url) + ',dst=/opt/verify.mjs',
    '--entrypoint',
    'node',
    image,
    '/opt/verify.mjs',
    '--inside-verification-node',
  ]
  try {
    const result = spawnSync('docker', args, {
      input: key,
      stdio: ['pipe', 'inherit', 'inherit'],
      timeout: 210_000,
    })
    if (result.error) throw result.error
    assert.equal(result.status, 0, 'real DSH verification failed')
  } finally {
    spawnSync('docker', ['rm', '-f', name], { stdio: 'ignore', timeout: 10_000 })
  }
}
