import test from 'node:test'
import assert from 'node:assert/strict'
import { readFile } from 'node:fs/promises'
import { createPlaywrightBrowserMcpSpec } from '../index.mjs'

test('@teloa/native-browser produces a zero-DSH Solaris MCP descriptor', async () => {
  const manifest = JSON.parse(await readFile(new URL('../package.json', import.meta.url), 'utf8'))
  assert.ok(!('dsh' in manifest))
  assert.equal(manifest.dependencies, undefined)

  const spec = createPlaywrightBrowserMcpSpec({ headless: true })
  assert.equal(spec.id, 'browser')
  assert.equal(spec.transport, 'stdio')
  assert.ok(spec.args.includes('--headless'))
  assert.equal(spec.approvalPolicy({}, { conversationMetadata: { permissionMode: 'readonly' } }).status, 'deny')
  assert.equal(spec.approvalPolicy({}, { conversationMetadata: { permissionMode: 'confirm' } }).status, 'require_approval')
})
