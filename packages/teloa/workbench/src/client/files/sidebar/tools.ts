import { lazy } from 'react'
import { Box, Folder, Globe, PanelsTopLeft, SquareTerminal } from 'lucide-react'
import { TerminalGuide, preferredTerminalShell } from '../../terminals/TerminalGuide.tsx'
import { SidebarToolRegistry, type SidebarTool } from './registry.ts'

import { conversationDetailTabs } from './conversation-detail-tabs.tsx'
import { workspaceFileTabs, workspaceTerminalTabs } from './workspace-tabs.tsx'

export const workbenchSidebarTools = new SidebarToolRegistry()
const builtins: SidebarTool[] = [
  {
    id: 'files',
    title: 'sidebarTools.files',
    icon: Folder,
    tabs: (source) => workspaceFileTabs(source.files),
    guide: {
      description: 'sidebarTools.filesDescription',
      shortcut: 'workspace.files',
      open: (host) => host.openTree(),
    },
  },
  {
    id: 'terminal',
    title: 'pty.new',
    icon: SquareTerminal,
    tabs: (source) => workspaceTerminalTabs(source.terminals),
    guide: {
      toolbar: true,
      description: 'sidebarTools.terminalDescription',
      shortcut: 'terminal.new',
      showShortcutHint: false,
      Entry: TerminalGuide,
      disabled: (host) => !host.terminalReady,
      open: (host, shell) => host.openTerminal(shell ?? preferredTerminalShell(host.environment)),
    },
  },
  {
    id: 'browser',
    title: 'sidebarTools.browser',
    icon: Globe,
    multiple: true,
    keepMounted: true,
    guide: { description: 'sidebarTools.browserDescription', shortcut: 'browser.new' },
    Page: lazy(() => import('./browser/BrowserBody.tsx')),
  },
  {
    id: 'diagnostics',
    title: 'sidebarTools.inspector',
    icon: Box,
    guide: { description: 'sidebarTools.inspectorDescription' },
    Page: lazy(() => import('../../diagnostics/SidebarDiagnostics.tsx')),
  },
  {
    id: 'conversation-details',
    title: 'overview.title',
    icon: PanelsTopLeft,
    tabs: (source) => conversationDetailTabs(source.work),
  },
]
for (const tool of builtins) workbenchSidebarTools.register(tool)
