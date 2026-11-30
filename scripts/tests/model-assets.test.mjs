import assert from 'node:assert/strict'
import { execFileSync } from 'node:child_process'
import test from 'node:test'

test('the Git index contains no model weights, external tensors or partial downloads', () => {
  const extensions = ['onnx', 'onnx_data', 'safetensors', 'partial']
  const indexed = execFileSync(
    'git',
    ['ls-files', '--cached', '-z', '--', ...extensions.map((ext) => ':(icase)*.' + ext)],
    { cwd: new URL('../../', import.meta.url), encoding: 'utf8' },
  )
  assert.deepEqual(indexed.split('\0').filter(Boolean), [])
})
