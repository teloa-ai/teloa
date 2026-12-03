import type { ReactNode } from 'react'
import { Files, FileText } from 'lucide-react'
import type { TerminalView } from '@teloa/protocol'
import { TerminalTitle } from '../../terminals/TerminalTitle.tsx'
import type { FileDockTab } from '../DockedFileTabs.tsx'
import type { FileTab } from '../WorkingFilePreview.tsx'
import css from '../FilePanels.module.css'

export function fileKey(tab: Pick<FileTab, 'environment' | 'path'>) {
  return tab.environment + ':' + tab.path
}
export interface WorkspaceFileTabs {
  treeOpened: boolean
  treeName: string
  selectTree: () => void
  renderTree: (visible: boolean) => ReactNode
  tabs: readonly FileTab[]
  selectFile: (key: string) => void
  closeFile: (key: string) => void
  renderFile: (file: FileTab) => ReactNode
}
export function workspaceFileTabs(source: WorkspaceFileTabs): FileDockTab[] {
  const { treeOpened, treeName, selectTree, renderTree } = source
  const result: FileDockTab[] = []
  if (treeOpened)
    result.push({
      id: 'tree',
      name: treeName,
      title: (
        <span data-file-tree-tab className={css.chip}>
          <Files size={15} />
          {treeName}
        </span>
      ),
      retain: true,
      select: selectTree,
      render: renderTree,
    })
  for (const file of source.tabs) {
    const key = fileKey(file)
    result.push({
      id: 'file:' + key,
      name: file.title,
      title: (
        <span title={file.name + ' · ' + file.path} className={css.chip}>
          <FileText size={14} />
          {file.title}
        </span>
      ),
      select: () => source.selectFile(key),
      close: () => source.closeFile(key),
      render: () => source.renderFile(file),
    })
  }
  return result
}

export interface WorkspaceTerminalTabs {
  terminals: readonly TerminalView[]
  defaultName: string
  selectTerminal: (item: TerminalView) => void
  editTerminal: (item: TerminalView, title?: string) => Promise<void>
  renderTerminal: (item: TerminalView) => ReactNode
}
export function workspaceTerminalTabs(source: WorkspaceTerminalTabs): FileDockTab[] {
  return source.terminals.map((item, index) => {
    const name = item.title ?? source.defaultName + ' ' + (index + 1)
    return {
      id: 'terminal:' + item.id,
      name,
      title: <TerminalTitle title={name} rename={(next) => void source.editTerminal(item, next)} />,
      select: () => source.selectTerminal(item),
      close: () => void source.editTerminal(item),
      render: () => source.renderTerminal(item),
    }
  })
}
