import assert from 'node:assert/strict'
import { readdirSync, readFileSync } from 'node:fs'
import { basename, relative, resolve } from 'node:path'

const pngSignature = Buffer.from('89504e470d0a1a0a', 'hex')

function readScreen(directory, root, link, original) {
  assert.match(link, /^\.\.\/skeleton-screens\/[\w-]+\.png$/)
  assert.equal(
    basename(link).startsWith('original-'),
    original,
    'Wrong screenshot edition: ' + link,
  )
  const path = resolve(directory, link)
  const bytes = readFileSync(path)
  assert.ok(bytes.subarray(0, 8).equals(pngSignature), link)
  assert.equal(bytes.toString('ascii', 12, 16), 'IHDR', link)
  const width = bytes.readUInt32BE(16)
  const height = bytes.readUInt32BE(20)
  assert.ok(width > 0 && height > 0, link)
  return { file: relative(root, path).replaceAll('\\', '/'), width, height }
}

function checkBothViews(screens, id) {
  assert.ok(screens.desktop && screens.narrow, 'Missing a desktop or narrow screenshot for ' + id)
  assert.notEqual(screens.desktop.file, screens.narrow.file, 'Same file for both views of ' + id)
}

export function readPageSamples(directory, root, { requireCurrent = false } = {}) {
  const result = new Map()
  for (const name of readdirSync(directory).filter((file) => file.endsWith('.md'))) {
    for (const line of readFileSync(resolve(directory, name), 'utf8').split('\n')) {
      const id = /^- \[([WCTBLMS]\d{2}) /.exec(line)?.[1]
      if (!id) continue
      assert.ok(!result.has(id), 'Duplicate sample row ' + id)
      const originalScreens = {}
      const currentScreens = {}
      for (const [, label, link] of line.matchAll(
        /\[(原桌面|原窄屏|新桌面|新窄屏)\]\(([^)]*)\)/g,
      )) {
        const original = label.startsWith('原')
        const screens = original ? originalScreens : currentScreens
        const view = label.endsWith('桌面') ? 'desktop' : 'narrow'
        assert.ok(!screens[view], 'Duplicate ' + label + ' for ' + id)
        screens[view] = readScreen(directory, root, link, original)
      }
      checkBothViews(originalScreens, id)
      // Earlier acceptance records only indexed the original UI.
      const row = { originalScreens }
      if (requireCurrent || Object.keys(currentScreens).length) {
        checkBothViews(currentScreens, id)
        row.currentScreens = currentScreens
      }
      result.set(id, row)
    }
  }
  return result
}
