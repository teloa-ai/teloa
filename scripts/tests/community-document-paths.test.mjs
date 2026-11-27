import assert from 'node:assert/strict'
import { execFileSync } from 'node:child_process'
import { readFile } from 'node:fs/promises'
import { posix } from 'node:path'
import { unescape as decodePath } from 'node:querystring'
import test from 'node:test'
import { fileURLToPath } from 'node:url'
import { parsers } from 'prettier/plugins/markdown'

const root = new URL('../../', import.meta.url)

function retiredPackageLinks(file, markdown) {
  const links = []
  const tree = parsers.markdown.parse(markdown, { proseWrap: 'preserve' })
  function visit(node) {
    if (['link', 'image', 'definition'].includes(node.type)) {
      const path = node.url.split(/[?#]/u, 1)[0]
      if (path && !/^(?:[a-z][a-z\d+.-]*:|\/\/)/iu.test(path)) {
        const decoded = decodePath(path)
        const target = decoded.startsWith('/')
          ? posix.normalize(decoded).slice(1)
          : posix.join(posix.dirname(file), decoded)
        if (/^packages\/(?!teloa(?:\/|$))/u.test(target)) {
          links.push(`${file}:${node.position.start.line} -> ${target}`)
        }
      }
    }
    for (const child of node.children ?? []) visit(child)
  }
  visit(tree)
  return links
}

test('links and image references must survive the removal of retired packages', () => {
  const source = [
    '[new](../packages/teloa/protocol/package.json)',
    '`[old](../packages/backend/src/index.ts)`',
    '[remote](https://example.test/packages/backend)',
    '![old image](<../packages/client/old image.png>)',
    '[old reference]: /packages/%62ackend/src/index.ts#history',
    '```md',
    '[example](../packages/client)',
    '```',
    '[local](./100%-complete.md)',
  ].join('\n\n')
  assert.deepEqual(retiredPackageLinks('docs/index.md', source), [
    'docs/index.md:7 -> packages/client/old image.png',
    'docs/index.md:9 -> packages/backend/src/index.ts',
  ])
})

test('active design and acceptance documents do not link into retired package directories', async () => {
  const files = execFileSync('git', ['ls-files', '-z', '--', 'docs', 'openspec/changes'], {
    cwd: fileURLToPath(root),
    encoding: 'utf8',
  })
    .split('\0')
    .filter((file) => file.endsWith('.md') && !file.startsWith('openspec/changes/archive/'))
  assert.ok(files.includes('docs/index.md'))
  const links = []
  for (const file of files) {
    const markdown = await readFile(new URL(file, root), 'utf8')
    links.push(...retiredPackageLinks(file, markdown))
  }
  assert.deepEqual(
    links,
    [],
    'Use a current path or cite the original Git revision:\n' + links.join('\n'),
  )
})
