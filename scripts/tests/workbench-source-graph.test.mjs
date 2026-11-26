import assert from 'node:assert/strict'
import test from 'node:test'
import { sourceGraph } from '../architecture/workbench-source-graph.mjs'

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
