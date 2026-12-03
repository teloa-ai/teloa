import { $createTextNode, $getSelection, $isRangeSelection, type LexicalEditor } from 'lexical'
import { useLayoutEffect, useState } from 'react'
import { activeAtToken } from './file-reference-grammar.ts'
import { $createReferenceChipNode } from '../references/chip-node.tsx'
import type { ReferenceIconKind } from '../primitives/ReferenceIcon.tsx'

/** Read the prefix at the collapsed Lexical caret, including earlier atomic references. */
export function useActiveMention(editor: LexicalEditor) {
  const [state, setState] = useState<{ prefix: string; query: string; quoted: boolean }>()
  useLayoutEffect(
    () =>
      editor.registerUpdateListener(({ editorState }) =>
        editorState.read(() => {
          const selection = $getSelection()
          const node =
            selection &&
            $isRangeSelection(selection) &&
            selection.isCollapsed() &&
            selection.anchor.getNode()
          const line =
            node && selection && $isRangeSelection(selection) && selection.anchor.type === 'text'
              ? node.getTextContent().slice(0, selection.anchor.offset).split('\n').at(-1)
              : undefined
          const token = line === undefined ? undefined : activeAtToken(line, line.length)
          setState((previous) => (previous?.prefix === token?.prefix ? previous : token))
        }),
      ),
    [editor],
  )
  return state
}

export function replaceMention(
  editor: LexicalEditor,
  prefix: string,
  value: string,
  chip?: { label: string; appearance: ReferenceIconKind },
) {
  editor.update(
    () => {
      const selection = $getSelection()
      if (
        !$isRangeSelection(selection) ||
        !selection.isCollapsed() ||
        selection.anchor.type !== 'text'
      )
        return
      const end = selection.anchor.offset,
        node = selection.anchor.getNode()
      if (node.getTextContent().slice(end - prefix.length, end) !== prefix) return
      selection.anchor.set(node.getKey(), end - prefix.length, 'text')
      if (chip) {
        const space = $createTextNode(' ')
        selection.insertNodes([
          $createReferenceChipNode({
            source: 'reference',
            ref: value,
            clipboardText: value,
            ...chip,
          }),
          space,
        ])
        space.selectEnd()
      } else selection.insertText(value)
    },
    { discrete: true },
  )
}

export function restoreMentionParts(
  text: string,
  mentions: { start: number; text: string; title: string }[],
) {
  const nodes = []
  let start = 0
  for (const item of mentions) {
    if (start < item.start) nodes.push($createTextNode(text.slice(start, item.start)))
    nodes.push(
      $createReferenceChipNode({
        source: 'reference',
        ref: item.text,
        clipboardText: item.text,
        label: item.title,
        appearance: 'session',
      }),
    )
    start = item.start + item.text.length
  }
  if (start < text.length) nodes.push($createTextNode(text.slice(start)))
  return nodes
}
