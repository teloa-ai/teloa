import assert from 'node:assert/strict'
import { existsSync, readFileSync, readdirSync } from 'node:fs'
import { relative, resolve } from 'node:path'

const states = {
  已接入: 'active',
  部分接入: 'partial',
  仅迁源码: 'source-only',
  待迁入: 'pending',
  宿主内部: 'host-only',
}

export function readHostRegistrations({
  directory,
  root,
  slots,
  oldClient,
  newClient,
  inputs,
  pages,
}) {
  const keyOf = (slot) => slot.path.slice(oldClient.length) + ':' + slot.line
  const expected = new Set(slots.map(keyOf))
  assert.equal(
    expected.size,
    slots.length,
    'Multiple baseline registrations at the same source line',
  )
  const byKey = new Map()
  for (const file of readdirSync(directory)
    .filter((name) => name.endsWith('.md'))
    .sort()) {
    for (const line of readFileSync(resolve(directory, file), 'utf8').split('\n')) {
      if (!/^\|\s*`/.test(line)) continue
      const [, declaration, rows, label, destination, note] = line
        .split('|')
        .map((part) => part.trim())
      const key = /^`([^`]+:\d+)`$/.exec(declaration)?.[1]
      assert.ok(expected.has(key), 'Unknown original registration: ' + declaration)
      assert.ok(!byKey.has(key), 'Duplicate original registration: ' + key)
      const pageIds = rows.split(/\s*,\s*/)
      assert.ok(pageIds.length && pageIds.every((id) => pages.has(id)), 'Unknown page for ' + key)
      assert.ok(Object.hasOwn(states, label), 'Unknown registration status for ' + key)
      const status = states[label]
      const target = /^`([^`]+)`$/.exec(destination)?.[1]
      if (status === 'pending' || status === 'host-only') {
        assert.equal(destination, '—', 'Unexpected migration target for ' + key)
      } else {
        assert.ok(target, 'Missing migration target for ' + key)
        const sourceRoot = resolve(root, newClient)
        const source = resolve(sourceRoot, target)
        assert.equal(
          relative(sourceRoot, source).replaceAll('\\', '/'),
          target,
          'Target outside workbench: ' + target,
        )
        assert.ok(
          !target.startsWith('../') && existsSync(source),
          'Missing or external target: ' + target,
        )
        assert.equal(
          inputs.has(newClient + target),
          status !== 'source-only',
          'Wrong bundle state for ' + key + ': ' + target,
        )
      }
      const evidence = [...note.matchAll(/\[[^\]]+\]\(([^)]+)\)/g)].map((match) => {
        const [file, anchor] = match[1].split('#')
        const path = resolve(directory, file)
        assert.ok(existsSync(path), 'Missing registration evidence for ' + key + ': ' + path)
        const linked = relative(root, path).replaceAll('\\', '/')
        assert.ok(!linked.startsWith('../'), 'Evidence outside repository for ' + key)
        return anchor ? linked + '#' + anchor : linked
      })
      assert.ok(evidence.length, 'Missing comparison or decision for ' + key)
      byKey.set(key, {
        pages: pageIds,
        status,
        ...(target && { target: newClient + target }),
        evidence,
      })
    }
  }
  assert.deepEqual([...byKey.keys()].sort(), [...expected].sort(), 'Original registration coverage')
  return slots.map((slot) => ({ ...slot, migration: byKey.get(keyOf(slot)) }))
}
