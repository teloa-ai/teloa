import assert from 'node:assert/strict'
import { mkdirSync, mkdtempSync, rmSync, writeFileSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import test from 'node:test'
import { readPageSamples } from '../architecture/workbench-page-samples.mjs'
import { sourceGraph } from '../architecture/workbench-source-graph.mjs'

test('the screenshot index reads both editions, preserves original-only records and rejects mislabeled pairs', (t) => {
  const folder = mkdtempSync(join(tmpdir(), 'teloa-workbench-screens-'))
  t.after(() => rmSync(folder, { recursive: true, force: true }))
  const index = join(folder, 'page-acceptance')
  const screens = join(folder, 'skeleton-screens')
  mkdirSync(index)
  mkdirSync(screens)
  const png = Buffer.from(
    'iVBORw0KGgoAAAANSUhEUgAAAAEAAAABCAQAAAC1HAwCAAAAC0lEQVR42mP8/x8AAwMCAO+kNQAAAABJRU5ErkJggg==',
    'base64',
  )
  for (const name of ['original-wide', 'original-phone', 'wide', 'phone'])
    writeFileSync(join(screens, name + '.png'), png)
  const picture = (label, name) => '[' + label + '](../skeleton-screens/' + name + '.png)'
  const row =
    '- [W01 sample](index.md) ' +
    picture('原桌面', 'original-wide') +
    ' ' +
    picture('原窄屏', 'original-phone')
  const record = join(index, 'work.md')
  writeFileSync(record, row)
  assert.equal(readPageSamples(index, folder).get('W01').currentScreens, undefined)
  assert.throws(() => readPageSamples(index, folder, { requireCurrent: true }), /W01/)
  const currentDesktop = row + ' ' + picture('新桌面', 'wide')
  writeFileSync(record, currentDesktop)
  assert.throws(() => readPageSamples(index, folder), /Missing a desktop or narrow/)
  writeFileSync(record, currentDesktop + ' ' + picture('新窄屏', 'phone'))
  const page = readPageSamples(index, folder, { requireCurrent: true }).get('W01')
  assert.equal(page.originalScreens.desktop.file, 'skeleton-screens/original-wide.png')
  assert.deepEqual(page.currentScreens.narrow, {
    file: 'skeleton-screens/phone.png',
    width: 1,
    height: 1,
  })
  writeFileSync(record, row + ' ' + picture('新桌面', 'original-wide'))
  assert.throws(() => readPageSamples(index, folder), /Wrong screenshot edition/)
})

test('the UI inventory distinguishes executable sources, types, conditional slots and unresolved runtime imports', () => {
  const files = new Map(
    Object.entries({
      'ui/index.tsx': `
      import type { Session } from 'original-host'
      import { type Slot } from 'slot-types'
      import { Card } from './Card.js'
      import './shell.css'
      if (privateTarget) {} else ctx.slots.inject('team', () => ctx.slots.register({name:'team.list', id:'page'}, Card))
      function addNotice(slots: FlowSlots) {
        slots.register({ name: 'conversation.chat.flow' }, () => null)
        otherRegistry.register({ name: 'unrelated' }, Card)
      }
      addNotice(ctx.slots)
      const editor = () => import('./Editor.mjs')
      const unknown = (name: string) => import(name)
    `,
      'ui/Card.tsx':
        'export const Card = () => <img src={new URL("./icon.svg", import.meta.url).href}/>',
      'ui/Editor.mts': "import 'editor-runtime'",
      'ui/shell.css': '@import "colors.css"; .surface{background:url(./texture.png)}',
      'ui/colors.css': '/* url(ignored.png) */',
      'ui/icon.svg': '',
      'ui/texture.png': '',
    }),
  )
  const result = sourceGraph({ files, text: (path) => files.get(path) }).follow(['ui/index.tsx'])
  assert.deepEqual(result.files, [...files.keys()].sort())
  assert.deepEqual(result.typeImports, ['original-host', 'slot-types'])
  assert.deepEqual(result.packages, ['editor-runtime'])
  assert.deepEqual(result.unresolved, ['ui/index.tsx → import(name)'])
  assert.equal(result.slots.length, 2)
  const [slot, notice] = result.slots
  assert.equal(slot.name, 'team.list')
  assert.equal(slot.componentSource, 'ui/Card.tsx')
  assert.deepEqual(slot.conditions, ['else privateTarget', "ctx.slots.inject('team')"])
  assert.equal(notice.name, 'conversation.chat.flow')
  assert.equal(notice.component, '(inline)')
})

test('a page identifies its local interface sources without following their runtime imports', () => {
  const files = new Map(
    Object.entries({
      'ui/Page.tsx': `import type { ProjectApi } from './project-api.js'
      export type { Owner } from './account.js'
      type Result = import('./results.js').Result
      type External = import('host-contract').View
      type Missing = import('./absent.js').Item
      export const Page = () => <main />`,
      'ui/project-api.ts': "import 'original-transport'",
      'ui/account.d.ts': 'export interface Owner {}',
      'ui/results.ts': "export type Result = 'ready'",
    }),
  )
  const page = sourceGraph({ files, text: (path) => files.get(path) }).follow(['ui/Page.tsx'])
  assert.deepEqual(page.files, ['ui/Page.tsx'])
  assert.deepEqual(page.typeSources, ['ui/account.d.ts', 'ui/project-api.ts', 'ui/results.ts'])
  assert.deepEqual(page.typeImports, ['host-contract'])
  assert.deepEqual(page.unresolvedTypeImports, ['ui/Page.tsx → ./absent.js'])
  assert.deepEqual(page.packages, [])
  assert.deepEqual(page.unresolved, [])
})

test('a slot follows the local renderer in its own scope and UI supplied by its options', () => {
  const files = new Map(
    Object.entries({
      'ui/index.tsx': `
      import { Card as Document } from './Card.js'
      import { Context } from './Context.js'
      import { Footer } from './Footer.js'
      import { Notice } from './Notice.js'
      import type { Labels } from './Labels.js'
      function documents() {
        function render(props: Labels) {
          return props.next ? render(props.next) : <Document {...props} />
        }
        const View = (props: Labels) => render(props)
        const header = () => <Context />
        ctx.slots.register({ name: 'documents', inject: () => ({ header: header(), Footer }) }, View)
      }
      function alerts() {
        const View = () => <Notice />
        ctx.slots.register({ name: 'alerts' }, View)
      }`,
      'ui/Card.tsx': "import './Card.css'",
      'ui/Card.css': '',
      'ui/Context.tsx': '',
      'ui/Footer.tsx': '',
      'ui/Notice.tsx': '',
    }),
  )
  const graph = sourceGraph({ files, text: (path) => files.get(path) })
  const [documents, alerts] = graph.follow(['ui/index.tsx']).slots
  assert.deepEqual(documents.registrationSources, [
    'ui/Card.tsx',
    'ui/Context.tsx',
    'ui/Footer.tsx',
  ])
  assert.deepEqual(alerts.registrationSources, ['ui/Notice.tsx'])
  assert.deepEqual(graph.follow(documents.registrationSources).files, [
    'ui/Card.css',
    'ui/Card.tsx',
    'ui/Context.tsx',
    'ui/Footer.tsx',
  ])
})
