import assert from 'node:assert/strict'
import { readdirSync, readFileSync } from 'node:fs'
import { relative, resolve } from 'node:path'

const pngSignature = Buffer.from('89504e470d0a1a0a', 'hex')

export function readOriginalSamples(directory, root) {
  const result = new Map()
  for (const name of readdirSync(directory).filter((file) => file.endsWith('.md'))) {
    for (const line of readFileSync(resolve(directory, name), 'utf8').split('\n')) {
      const id = /^- \[([WCTBLMS]\d{2}) /.exec(line)?.[1]
      if (!id) continue
      assert.ok(!result.has(id), 'Duplicate sample row ' + id)
      const screens = {}
      for (const [, label, link] of line.matchAll(
        /\[(原桌面|原窄屏)\]\((\.\.\/skeleton-screens\/original-[\w-]+\.png)\)/g,
      )) {
        const view = label === '原桌面' ? 'desktop' : 'narrow'
        assert.ok(!screens[view], 'Duplicate ' + label + ' for ' + id)
        const path = resolve(directory, link)
        const bytes = readFileSync(path)
        assert.ok(bytes.subarray(0, 8).equals(pngSignature), link)
        assert.equal(bytes.toString('ascii', 12, 16), 'IHDR', link)
        const width = bytes.readUInt32BE(16)
        const height = bytes.readUInt32BE(20)
        assert.ok(width > 0 && height > 0, link)
        screens[view] = { file: relative(root, path).replaceAll('\\', '/'), width, height }
      }
      assert.ok(screens.desktop && screens.narrow, 'Missing original screenshot for ' + id)
      assert.notEqual(
        screens.desktop.file,
        screens.narrow.file,
        'Same file for both views of ' + id,
      )
      result.set(id, screens)
    }
  }
  return result
}
