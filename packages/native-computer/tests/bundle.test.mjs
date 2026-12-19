import test from 'node:test'
import assert from 'node:assert/strict'
import { readFile } from 'node:fs/promises'
import { createComputerUseMcpSpec } from '../index.mjs'

test('@teloa/native-computer produces a zero-DSH Solaris MCP descriptor with HITL approval', async () => {
  const manifest = JSON.parse(await readFile(new URL('../package.json', import.meta.url), 'utf8'))
  assert.ok(!('dsh' in manifest))
  assert.equal(manifest.dependencies, undefined)

  const spec = createComputerUseMcpSpec()
  assert.equal(spec.id, 'computer')
  assert.equal(spec.transport, 'stdio')
  assert.equal(spec.approvalPolicy({}, { conversationMetadata: { permissionMode: 'auto' } }).status, 'require_approval')
  assert.equal(spec.approvalPolicy({}, { conversationMetadata: { permissionMode: 'readonly' } }).status, 'deny')
})
